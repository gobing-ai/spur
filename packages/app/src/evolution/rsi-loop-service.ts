import { join } from 'node:path';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { ResourceLeaseDao } from '@gobing-ai/spur-domain';
import type { RatchetCaps, RatchetProposal, RatchetTrialResult } from './ratchet-runner';
import { writeJsonFile } from './snapshot';

/**
 * The RSI loop's cycle (feature I623 R2/R5/R6, AC3/AC4).
 *
 * The loop is ordinary code, not state-machine transitions: a cap chain and a cooldown filter
 * expressed as edges would blow the ADR-115 composition budgets and could not be unit-tested. The
 * workflow (`rsi-loop.yaml`) stays orchestration — lease, settle, cycle, release — and this service
 * owns the selection rules, the cap projection and the accounting.
 *
 * Single-flight is a durable `resource_leases` row, not an in-process map: a manual
 * `spur workflow run` and the serve scheduler are separate processes, and only the database spans
 * them. The lease TTL is the wall cap plus a grace, so a crashed holder's slot is reclaimed.
 */

/** Lease resource name for the loop (one run at a time, project-wide). */
export const RSI_LOOP_RESOURCE = 'rsi-loop';

/** Grace added to the wall-clock cap when sizing the lease TTL. */
export const RSI_LEASE_GRACE_MS = 300_000;

/** Why a cycle stopped. */
export type RsiStopReason = 'queue-empty' | 'max-trials' | 'max-cost' | 'max-wall-clock';

/** One trial as the summary records it. */
export interface RsiTrialSummary {
    proposalId: string;
    outcome: RatchetTrialResult['outcome'];
    rootCause?: string;
    costUsd: number;
    wallClockMs: number;
}

/** The cycle's result, persisted to `.spur/evolution/cycles/<runId>.json`. */
export interface RsiCycleSummary {
    runId: string;
    startedAt: string;
    finishedAt: string;
    caps: RatchetCaps;
    trials: RsiTrialSummary[];
    spentUsd: number;
    elapsedMs: number;
    stopReason: RsiStopReason;
    /** Proposals still queued when the cycle stopped — never silently dropped. */
    remaining: string[];
    /**
     * Queued proposals the autonomy table excluded as Tier 3 when the cycle snapshotted the queue
     * (1505 R4). Named rather than dropped: the operator sees the work the policy is holding back.
     */
    excludedTier3: string[];
}

/** Collaborators for {@link RsiLoopService.runCycle}; all injected. */
export interface RsiLoopDeps {
    projectRoot: string;
    /** Queued candidates, already filtered to tier 1–2 (the caller recomputes the tier). */
    candidates: () => Promise<RatchetProposal[]>;
    /** Tier-3 proposals from the SAME queue snapshot as {@link candidates} (1505 R4). */
    excludedTier3?: () => Promise<string[]>;
    /** True while a cooldown or a repeat negative still blocks this proposal. */
    isSuppressed: (proposal: RatchetProposal) => Promise<boolean>;
    /** One trial (1494's runner). */
    runTrial: (proposal: RatchetProposal) => Promise<RatchetTrialResult>;
    now: () => Date;
}

/**
 * The loop service: one bounded cycle over the queued proposals.
 *
 * Cap checks run **before** each trial using a projection: the first trial is charged
 * `maxCostUsdPerCycle / maxTrialsPerCycle`, later ones the last measured trial. A cap hit ends the
 * cycle with its stop reason and leaves the unrun proposals queued — a partial night is visible
 * rather than a surprise.
 */
export class RsiLoopService {
    constructor(private readonly deps: RsiLoopDeps) {}

    async runCycle(input: { runId: string; caps: RatchetCaps }): Promise<RsiCycleSummary> {
        const startedAt = this.deps.now();
        const trials: RsiTrialSummary[] = [];
        let spentUsd = 0;
        let lastCostUsd = input.caps.maxCostUsdPerCycle / Math.max(input.caps.maxTrialsPerCycle, 1);
        let lastWallMs = 0;
        const queued = await this.deps.candidates();
        const excludedTier3 = this.deps.excludedTier3 !== undefined ? await this.deps.excludedTier3() : [];
        const skipped: string[] = [];
        let stopReason: RsiStopReason = 'queue-empty';

        for (const proposal of queued) {
            if (trials.length >= input.caps.maxTrialsPerCycle) {
                stopReason = 'max-trials';
                break;
            }
            const elapsedMs = this.deps.now().getTime() - startedAt.getTime();
            if (elapsedMs + lastWallMs > input.caps.maxWallClockMsPerCycle) {
                stopReason = 'max-wall-clock';
                break;
            }
            if (spentUsd + lastCostUsd > input.caps.maxCostUsdPerCycle) {
                stopReason = 'max-cost';
                break;
            }
            if (await this.deps.isSuppressed(proposal)) {
                skipped.push(proposal.id);
                continue;
            }
            const result = await this.deps.runTrial(proposal);
            spentUsd += result.costUsd;
            lastCostUsd = result.costUsd;
            lastWallMs = result.wallClockMs;
            trials.push({
                proposalId: proposal.id,
                outcome: result.outcome,
                ...(result.rootCause !== undefined ? { rootCause: result.rootCause } : {}),
                costUsd: result.costUsd,
                wallClockMs: result.wallClockMs,
            });
        }

        // A cycle that consumes its whole trial allowance reports the cap, not `queue-empty`: the
        // allowance, not the queue, is what ended the night.
        if (stopReason === 'queue-empty' && trials.length >= input.caps.maxTrialsPerCycle) {
            stopReason = 'max-trials';
        }

        const remaining = queued
            .map((proposal) => proposal.id)
            .filter((id) => !trials.some((trial) => trial.proposalId === id) && !skipped.includes(id));
        const summary: RsiCycleSummary = {
            runId: input.runId,
            startedAt: startedAt.toISOString(),
            finishedAt: this.deps.now().toISOString(),
            caps: input.caps,
            trials,
            spentUsd,
            elapsedMs: this.deps.now().getTime() - startedAt.getTime(),
            stopReason,
            remaining,
            excludedTier3,
        };
        // A cycle record is evidence, not control flow: a failed write must not fail the loop.
        try {
            writeJsonFile(join(this.deps.projectRoot, '.spur', 'evolution', 'cycles', `${input.runId}.json`), summary);
        } catch {
            // the summary still returns to the caller
        }
        return summary;
    }
}

/** Take the loop's single-flight lease, or report who holds it. */
export async function acquireRsiLoopLease(
    db: DbAdapter,
    input: { runId: string; wallClockMs: number },
): Promise<{ admitted: true } | { admitted: false; holders: string[] }> {
    const result = await new ResourceLeaseDao(db).tryAcquire({
        resource: RSI_LOOP_RESOURCE,
        max: 1,
        holder: input.runId,
        ttlMs: input.wallClockMs + RSI_LEASE_GRACE_MS,
    });
    return result.admitted ? { admitted: true } : { admitted: false, holders: result.holders };
}

/** Release the loop's lease (idempotent; called on every terminal path). */
export async function releaseRsiLoopLease(db: DbAdapter, runId: string): Promise<boolean> {
    return new ResourceLeaseDao(db).release(RSI_LOOP_RESOURCE, runId);
}
