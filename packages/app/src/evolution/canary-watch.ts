import { join } from 'node:path';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { measureCanaryCohort } from './canary-cohort';
import { listWatches, readJsonFile, restore, type WatchRecord, writeJsonFile } from './snapshot';

/**
 * Canary Watch settlement (feature I623 R4/R6, AC5/AC6).
 *
 * After a Tier-1 promotion the live override is on probation: a regression inside the watch window
 * is rolled back automatically, a clean window locks the promotion. Settlement is a *pull* — one
 * callable method invoked from the rsi-loop's `canary-settle` step and at the end of the serve
 * `history.refresh` handler — because neither `history.refresh` nor `workflow.completed` exists as
 * an event to subscribe to (the first is a queue job type, the second has no catalog entry).
 *
 * Every rule is written so a missing measurement cannot masquerade as a regression: a null
 * `verifiedRate` on either side is not a regression, and a window that expires with no cohort runs
 * settles `promoted` with `inconclusive: true` rather than rolling back on no evidence.
 */

/** The cohort measurements a watch compares against its baseline. */
export interface CanaryCohort {
    /** Terminal non-dry runs that started inside the window. */
    runs: number;
    /** Share of linked tasks that verified, or null when the cohort has no link. */
    verifiedRate: number | null;
    /** Share of cohort runs that fired the workflow tripwire. */
    tripwireRate: number | null;
}

/** How a watch settled. */
export type CanarySettlement = 'promoted' | 'reverted';

/** One settled watch, as recorded in `settled.json`. */
export interface CanarySettlementRecord {
    proposalId: string;
    trialId: string;
    targetPath: string;
    settlement: CanarySettlement;
    /** The metric that tripped the rollback (`verifiedRate` or `tripwireRate`), absent on a lock. */
    regressedMetric?: string;
    /** True when the window expired with no cohort runs — no evidence either way. */
    inconclusive: boolean;
    cohort: CanaryCohort;
    settledAt: string;
}

/** What the settle pass did, per watch. */
export interface CanarySettleOutcome {
    record: CanarySettlementRecord;
    /** True when a revert restored the snapshot. */
    restored: boolean;
}

/** Collaborators; all injected so settlement is testable without a DB, a bus or a clock. */
export interface CanaryWatchDeps {
    projectRoot: string;
    /** The settlement clock (ISO); the caller owns "now" so a test can expire a window. */
    nowIso: string;
    /** Measure the cohort since a promotion. */
    measureCohort: (input: { targetPath: string; sinceIso: string }) => Promise<CanaryCohort>;
    /** Reconstruct missing baseline keys from the same-duration window immediately before promotion. */
    measureBaselineCohort?: (input: {
        targetPath: string;
        sinceIso: string;
        untilIso: string;
    }) => Promise<CanaryCohort>;
    /** Record the trial outcome (`reverted` needs a root cause; `promoted` does not). */
    recordTrial: (input: {
        proposalId: string;
        outcome: 'promoted' | 'reverted';
        measuredDelta: Record<string, unknown>;
        rootCause?: string;
        cooldownHours?: number;
    }) => Promise<void>;
    /** Emit `evolution.rollback` / `evolution.promoted` on the run bus. */
    emit: (event: 'evolution.promoted' | 'evolution.rollback', payload: Record<string, unknown>) => Promise<void>;
    /** Cooldown applied to a rolled-back candidate; defaults to the `evolution.rsi` value. */
    cooldownHours: number;
    /** Reads the baseline metric on the watch; overridable for a project that stores it elsewhere. */
    baselineVerifiedRate?: (watch: WatchRecord) => number | null;
    /** Reads the baseline tripwire rate on the watch. */
    baselineTripwireRate?: (watch: WatchRecord) => number | null;
}

/** Tripwire rule (design §3): at least 2× the baseline, or ≥2 fired runs when the baseline is 0. */
export function tripwireRegressed(cohort: CanaryCohort, baselineRate: number | null): boolean {
    if (cohort.tripwireRate === null || cohort.runs === 0) return false;
    if (baselineRate === null) return false;
    if (baselineRate === 0) return cohort.tripwireRate * cohort.runs >= 2;
    return cohort.tripwireRate >= 2 * baselineRate;
}

/** A degraded verifiedRate is a regression only when both sides are measured (R6). */
export function verifiedRateRegressed(cohort: CanaryCohort, baselineRate: number | null): boolean {
    if (cohort.verifiedRate === null || baselineRate === null) return false;
    return cohort.verifiedRate < baselineRate;
}

/** True when the window is complete: enough runs, or expired. */
export function windowComplete(watch: WatchRecord, cohort: CanaryCohort, nowIso: string): boolean {
    if (cohort.runs >= watch.windowRuns) return true;
    return Date.parse(nowIso) >= Date.parse(watch.windowExpiresAt);
}

/** Path of the idempotency marker that closes a watch. */
export function settledMarkerPath(projectRoot: string, trialId: string): string {
    return join(projectRoot, '.spur', 'evolution', 'snapshots', trialId, 'settled.json');
}

/** Read a settlement marker, or null when the watch is still open. */
export function readSettlement(projectRoot: string, trialId: string): CanarySettlementRecord | null {
    return readJsonFile<CanarySettlementRecord>(settledMarkerPath(projectRoot, trialId));
}

/** A settle pass wired to a project database: the one-call entry point a server or loop uses. */
export interface CanarySettlementDeps {
    db: DbAdapter;
    projectRoot: string;
    nowIso: string;
    cooldownHours: number;
    /** Records the trial (the CLI wires `EvolutionService.recordTrial`). */
    recordTrial: CanaryWatchDeps['recordTrial'];
    /** Emits the catalog event (the CLI wires the run bus; a server can insert the row directly). */
    emit: CanaryWatchDeps['emit'];
    /** Baselines are read from the watch record unless a caller overrides them. */
    baselineVerifiedRate?: CanaryWatchDeps['baselineVerifiedRate'];
    baselineTripwireRate?: CanaryWatchDeps['baselineTripwireRate'];
}

/**
 * Build the settle pass over a project database: the cohort comes from the run/event planes, so a
 * caller with a DB (the rsi-loop, or a serve tick) settles with one call and no extra plumbing.
 */
export function createCanarySettlement(input: CanarySettlementDeps): () => Promise<CanarySettleOutcome[]> {
    return () =>
        settleCanaries({
            projectRoot: input.projectRoot,
            nowIso: input.nowIso,
            cooldownHours: input.cooldownHours,
            recordTrial: input.recordTrial,
            emit: input.emit,
            measureCohort: ({ sinceIso }) =>
                measureCanaryCohort({ db: input.db, projectRoot: input.projectRoot, sinceIso }),
            measureBaselineCohort: ({ sinceIso, untilIso }) =>
                measureCanaryCohort({ db: input.db, projectRoot: input.projectRoot, sinceIso, untilIso }),
            ...(input.baselineVerifiedRate !== undefined ? { baselineVerifiedRate: input.baselineVerifiedRate } : {}),
            ...(input.baselineTripwireRate !== undefined ? { baselineTripwireRate: input.baselineTripwireRate } : {}),
        });
}

/**
 * Settle every open watch. Idempotent: a settled watch is skipped on the next pass, so calling this
 * from two places (the loop and the refresh handler) never double-reverts or double-emits.
 *
 * A rollback restores the pre-promotion snapshot first and only then records and emits: the live
 * tree must be back to its known-good bytes even if the ledger write fails afterwards.
 */
export async function settleCanaries(deps: CanaryWatchDeps): Promise<CanarySettleOutcome[]> {
    const outcomes: CanarySettleOutcome[] = [];
    for (const watch of listWatches(deps.projectRoot)) {
        if (readSettlement(deps.projectRoot, watch.trialId) !== null) continue;
        const cohort = await deps.measureCohort({ targetPath: watch.targetPath, sinceIso: watch.promotedAt });
        let baselineVerified = deps.baselineVerifiedRate?.(watch) ?? readBaselineNumber(watch, 'verifiedRate');
        let baselineTripwire = deps.baselineTripwireRate?.(watch) ?? readBaselineNumber(watch, 'tripwireRate');
        if ((baselineVerified === null || baselineTripwire === null) && deps.measureBaselineCohort !== undefined) {
            // Early 1494 watches carry Pareto-only keys. Recover the intended Canary baseline from
            // the equal-duration window immediately before promotion instead of disabling rollback.
            const promotedAtMs = Date.parse(watch.promotedAt);
            const windowMs = Math.max(0, Date.parse(watch.windowExpiresAt) - promotedAtMs);
            const baseline = await deps.measureBaselineCohort({
                targetPath: watch.targetPath,
                sinceIso: new Date(promotedAtMs - windowMs).toISOString(),
                untilIso: watch.promotedAt,
            });
            baselineVerified ??= baseline.verifiedRate;
            baselineTripwire ??= baseline.tripwireRate;
        }

        const regressed: string[] = [];
        if (verifiedRateRegressed(cohort, baselineVerified)) regressed.push('verifiedRate');
        if (tripwireRegressed(cohort, baselineTripwire)) regressed.push('tripwireRate');

        if (regressed.length > 0) {
            // Evidence first: the live target must be known-good before anything else is reported.
            const restored = restore(deps.projectRoot, watch.trialId);
            const record = settleRecord(deps, watch, cohort, {
                settlement: 'reverted',
                regressedMetric: regressed[0] as string,
                inconclusive: false,
            });
            await deps.recordTrial({
                proposalId: watch.proposalId,
                outcome: 'reverted',
                measuredDelta: { cohort, baselineVerified, baselineTripwire, restored: restored.restored },
                rootCause: `canary-regression:${regressed[0]}`,
                cooldownHours: deps.cooldownHours,
            });
            writeSettlement(deps.projectRoot, watch.trialId, record);
            await deps.emit('evolution.rollback', {
                proposalId: watch.proposalId,
                trialId: watch.trialId,
                targetPath: watch.targetPath,
                metrics: { cohort, baselineVerified, baselineTripwire },
            });
            outcomes.push({ record, restored: restored.restored });
            continue;
        }

        if (!windowComplete(watch, cohort, deps.nowIso)) continue;
        // Expiry with no runs is no evidence: lock the promotion and say so.
        const inconclusive = cohort.runs === 0;
        const record = settleRecord(deps, watch, cohort, { settlement: 'promoted', inconclusive });
        await deps.recordTrial({
            proposalId: watch.proposalId,
            outcome: 'promoted',
            measuredDelta: { cohort, baselineVerified, baselineTripwire, inconclusive },
        });
        writeSettlement(deps.projectRoot, watch.trialId, record);
        await deps.emit('evolution.promoted', {
            proposalId: watch.proposalId,
            trialId: watch.trialId,
            targetPath: watch.targetPath,
            metrics: { cohort, baselineVerified, baselineTripwire, inconclusive },
        });
        outcomes.push({ record, restored: false });
    }
    return outcomes;
}

/** Read a numeric baseline metric stored on the watch record. */
function readBaselineNumber(watch: WatchRecord, key: string): number | null {
    const value = watch.baselineMetrics[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Build the settlement record for a watch. */
function settleRecord(
    deps: CanaryWatchDeps,
    watch: WatchRecord,
    cohort: CanaryCohort,
    outcome: Pick<CanarySettlementRecord, 'settlement' | 'inconclusive'> & { regressedMetric?: string },
): CanarySettlementRecord {
    return {
        proposalId: watch.proposalId,
        trialId: watch.trialId,
        targetPath: watch.targetPath,
        cohort,
        settledAt: deps.nowIso,
        ...outcome,
    };
}

/** Write the idempotency marker that closes a watch. */
function writeSettlement(projectRoot: string, trialId: string, record: CanarySettlementRecord): void {
    writeJsonFile(settledMarkerPath(projectRoot, trialId), record);
}
