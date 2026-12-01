import { join } from 'node:path';
import { normalizeHypothesis } from '../services/evolution-service';
import { compareParetoMetrics, type ParetoMetricSet } from '../workflow/promotion-evaluation';
import { type AutonomyTier, classifyAutonomyTier } from './autonomy-policy';
import type { CrossProjectSignal } from './cross-project-aggregator';
import type { OptimizeSkillResult } from './gepa-skill-optimizer';
import { EVOLUTION_STATE_DIR, liveSha256, readJsonFile, readTargetBytes, writeJsonFile } from './snapshot';
import { createAllowlistedGhPrOpener, promoteTier1, promoteTier2, publishCrossProjectTier2 } from './tier-promotion';

/**
 * The worktree ratchet (feature I623 R1/R2/R4/R7/R8).
 *
 * One trial runs a single proposal through isolation → mutation → replay → Pareto comparison →
 * dispatch, and every exit path either promotes or records a negative trial with a root cause. The
 * live working tree is never mutated by a trial: the mutation happens in a lane, and only a Tier-1
 * winner writes the live target (through the snapshot guard in `tier-promotion.ts`).
 *
 * Every collaborator is injected — lane service, agent runner, replay, eval runner, evolution
 * service, task creator — so a test drives the whole order with fakes and no git, no model and no
 * network. Production wiring supplies the real ones (1496's loop); this module owns the order.
 */

/** The proposal fields a trial reads. Model-authored and untrusted: the tier is recomputed. */
export interface RatchetProposal {
    id: string;
    findingKey: string;
    targetSurface: string;
    targetPath: string;
    hypothesis: string;
    /** Signal sidecar for cross-project proposals; absent for ordinary local mutations. */
    evidenceRef?: string;
    expectedDelta?: Record<string, unknown>;
}

/** Caps resolved from `evolution.rsi` (1493). */
export interface RatchetCaps {
    maxCostUsdPerCycle: number;
    maxTrialsPerCycle: number;
    /** Wall-clock ceiling for one night's cycle (1496 sizes the lease TTL from it). */
    maxWallClockMsPerCycle: number;
    cooldownHours: number;
    canaryWindowRuns: number;
    canaryWindowHours: number;
    tier2Pr: boolean;
}

/** One eval report reduced to the metrics the comparator reads. */
export interface RatchetEvalReport {
    metrics: ParetoMetricSet;
    /** Raw report, stored in the receipt for audit. */
    raw?: unknown;
}

/** A lane the trial mutates in. */
export interface RatchetLane {
    path: string;
    branch: string;
}

/** What a trial produced. */
export type RatchetOutcome = 'promoted' | 'pr-opened' | 'rejected' | 'error';

/** Result of {@link runRatchetTrial}. */
export interface RatchetTrialResult {
    outcome: RatchetOutcome;
    /** Machine-readable reason for a non-promotion (`tier-3-protected`, `scope-violation`, …). */
    rootCause?: string;
    costUsd: number;
    wallClockMs: number;
    laneBranch?: string;
    receiptPath: string;
}

/**
 * Measured spend for one trial (1505 R5). `basis` states what is actually known:
 * `measured` when both legs reported a price, `partial` when exactly one did, and
 * `unavailable` when neither did — never a fabricated zero.
 */
export interface RatchetMeasuredCost {
    basis: 'measured' | 'partial' | 'unavailable';
    evalUsd: number | null;
    mutateUsd: number | null;
}

/** Everything the runner calls out to. */
export interface RatchetDeps {
    repoRoot: string;
    caps: RatchetCaps;
    /** Lane lifecycle — production wraps `WorktreeLaneService`. */
    lane: {
        open: (attempt: number) => Promise<RatchetLane>;
        retain: (attempt: number, reason: string) => Promise<void>;
        dispose: (attempt: number, reason: string) => Promise<void>;
    };
    /** Prior trials for this proposal, so the attempt number continues rather than colliding. */
    priorAttempts: number;
    /** SIM pre-check; a live cooldown rejects without opening a lane. */
    lookupMemory: (
        proposal: RatchetProposal,
    ) => Promise<{ cooldownActive: boolean; cooldownUntil: string | null; negativeHypotheses?: readonly string[] }>;
    /** Copy a gitignored target's live bytes into the lane before the mutation. */
    stageGitignoredTarget?: (lane: RatchetLane, targetPath: string) => Promise<void>;
    /** The mutation (agent run). Writes into the lane only. */
    mutate: (lane: RatchetLane, proposal: RatchetProposal) => Promise<void>;
    /** Paths the lane now reports as changed, repo-relative. */
    changedPaths: (lane: RatchetLane) => Promise<string[]>;
    /** Commit the candidate in the lane (R8) and return the commit sha. */
    commitLane: (lane: RatchetLane, message: string) => Promise<string>;
    /** Zero-token deterministic replay; `ok: false` carries the blocking reason. */
    replay: (
        lane: RatchetLane,
        proposal: RatchetProposal,
    ) => Promise<{ ok: boolean; rootCause?: string; detail?: string }>;
    /** Run `spur workflow eval --split <split>` against a lane whose HEAD carries the candidate. */
    evalSplit: (
        lane: RatchetLane,
        split: 'tuning' | 'holdout',
        env?: Record<string, string>,
    ) => Promise<RatchetEvalReport | null>;
    /** Baseline reports measured at HEAD for the same splits. */
    baseline: { tuning: RatchetEvalReport | null; holdout: RatchetEvalReport | null };
    /** Record the trial in the evolution ledger (I622). */
    recordTrial: (input: {
        proposalId: string;
        outcome: 'promoted' | 'pr-opened' | 'rejected' | 'error';
        /** Tier-1 probation keeps the proposal active until Canary settlement. */
        proposalStatus?: 'evaluating';
        measuredDelta: Record<string, unknown>;
        rootCause?: string;
        cooldownHours?: number;
    }) => Promise<void>;
    /** Tier-2 delivery: create the review task (and optionally a PR). */
    deliverTask: (input: { title: string; body: string }) => Promise<{ wbs: string }>;
    openPullRequest?: (input: { branch: string; title: string; body: string }) => Promise<{ url: string }>;
    /** Dirty check over the live tree for the Tier-1 guard. */
    isDirty?: (relativePath: string) => boolean;
    /** Command runner used by the allowlisted cross-project PR opener. */
    runCmd?: (
        cwd: string,
        command: string,
        args: readonly string[],
    ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
    /** Measured trial cost in USD; null/absent counts as one cycle's share (R7). */
    measureCostUsd?: () => number | null;
    /**
     * Per-trial measured spend evidence (1505 R5). The receipt records it so the operator can see
     * real spend; `costUsd` stays governed by 1494 R7 and is only taken from evidence when both
     * legs are priced (`basis === 'measured'`).
     */
    measureCostEvidence?: () => RatchetMeasuredCost;
    /** Reflective GEPA skill optimizer for `targetSurface === 'skill'` (1498 R6). */
    optimizeSkill?: (lane: RatchetLane, proposal: RatchetProposal) => Promise<OptimizeSkillResult>;
    now: () => Date;
}

/** Repo-relative receipt path for a trial (R7). */
export function receiptPathFor(trialId: string): string {
    return `${EVOLUTION_STATE_DIR}/receipts/${trialId}.json`;
}

/** One trial id: proposal id plus the attempt, so a retry never overwrites the prior receipt. */
export function trialIdFor(proposalId: string, attempt: number): string {
    return `${proposalId}-${attempt}`;
}

/** Write the trial receipt (R7): both eval reports, the comparator breakdown, cost, lane branch. */
function writeReceipt(projectRoot: string, trialId: string, body: Record<string, unknown>): string {
    const relative = receiptPathFor(trialId);
    writeJsonFile(join(projectRoot, relative), { trialId, ...body });
    return relative;
}

/** The cost a trial that reports nothing is charged: one cycle's share, never zero (R7). */
export function fallbackCostUsd(caps: RatchetCaps): number {
    return caps.maxCostUsdPerCycle / caps.maxTrialsPerCycle;
}

/**
 * The charge a trial lands on the cycle cap (1494 R7 as amended by 1505 R5): a fully measured
 * spend is used as-is; anything less keeps the injected measurement or one cycle's share, because a
 * partial total must never undercount what the cycle actually spent.
 */
function chargedCostUsd(deps: RatchetDeps, evidence: RatchetMeasuredCost): number {
    if (evidence.basis === 'measured' && evidence.evalUsd !== null && evidence.mutateUsd !== null) {
        return evidence.evalUsd + evidence.mutateUsd;
    }
    return deps.measureCostUsd?.() ?? fallbackCostUsd(deps.caps);
}

/**
 * Run one trial. Order is the contract (R4 as amended by R8/R9):
 * tier → SIM → lane → stage → mutate → scope → **commit** → replay → tuning → holdout → Pareto →
 * dispatch, with the lane disposed in `finally` unless a Tier-2 delivery retained it.
 */
export async function runRatchetTrial(proposal: RatchetProposal, deps: RatchetDeps): Promise<RatchetTrialResult> {
    const startedAt = deps.now().getTime();
    const startedIso = deps.now().toISOString();
    const attempt = deps.priorAttempts + 1;
    const trialId = trialIdFor(proposal.id, attempt);
    let lane: RatchetLane | null = null;
    let retained = false;
    let spendStarted = false;

    /** 1505 R5: measured spend evidence plus the charge the cap sees, read once per write site. */
    const costFields = (): { measuredCost: RatchetMeasuredCost; costUsd: number } => {
        const measuredCost: RatchetMeasuredCost = deps.measureCostEvidence?.() ?? {
            basis: 'unavailable',
            evalUsd: null,
            mutateUsd: null,
        };
        return { measuredCost, costUsd: spendStarted ? chargedCostUsd(deps, measuredCost) : 0 };
    };

    /** Finish a non-promotion path: charge, record the trial and write the receipt. */
    const reject = async (
        outcome: 'rejected' | 'error',
        rootCause: string,
        extra: Record<string, unknown> = {},
    ): Promise<RatchetTrialResult> => {
        const { measuredCost, costUsd } = costFields();
        const wallClockMs = deps.now().getTime() - startedAt;
        await deps.recordTrial({
            proposalId: proposal.id,
            outcome,
            measuredDelta: { rootCause, ...extra },
            rootCause,
            ...(outcome === 'rejected' ? { cooldownHours: deps.caps.cooldownHours } : {}),
        });
        const receiptPath = writeReceipt(deps.repoRoot, trialId, {
            proposalId: proposal.id,
            attempt,
            startedAt: startedIso,
            outcome,
            rootCause,
            costUsd,
            measuredCost,
            wallClockMs,
            laneBranch: lane?.branch ?? null,
            ...extra,
        });
        return {
            outcome,
            rootCause,
            costUsd,
            wallClockMs,
            ...(lane !== null ? { laneBranch: lane.branch } : {}),
            receiptPath,
        };
    };

    try {
        // 1. Recomputed tier — the payload's own claim is never trusted. Tier 0 has no handler in
        // v1 and Tier 3 is protected, so neither opens a lane.
        const classification = classifyAutonomyTier({ repoRoot: deps.repoRoot, targetPath: proposal.targetPath });
        const tier: AutonomyTier = classification.tier;
        if (tier === 3) return await reject('rejected', 'tier-3-protected', { matched: classification.matched });
        if (tier === 0) return await reject('rejected', 'tier-0-unhandled', { matched: classification.matched });
        // 1b. A skill target without an injected GEPA optimizer fails closed as unsupported.
        if (proposal.targetSurface === 'skill' && deps.optimizeSkill === undefined) {
            return await reject('rejected', 'skill-eval-unsupported');
        }

        // 2. SIM pre-check: a live cooldown rejects without spending a lane or a token.
        const memory = await deps.lookupMemory(proposal);
        if (memory.cooldownActive) {
            return await reject('rejected', 'sim-cooldown', { cooldownUntil: memory.cooldownUntil });
        }

        // 2b. Fail closed before opening a lane or spending mutation tokens if the HEAD baseline
        // eval is already missing/broken (e.g., capability-denied coder).
        const baselineTuning = deps.baseline.tuning;
        const baselineHoldout = deps.baseline.holdout;
        if (baselineTuning === null || baselineHoldout === null) {
            return await reject('error', 'baseline-eval-missing');
        }

        // Capture before any lane/eval work: comparing at dispatch time would compare the live file
        // with itself and miss a clean concurrent edit.
        const trialStartSha256 = tier === 1 ? liveSha256(join(deps.repoRoot, proposal.targetPath)) : null;

        // 3. Lane.
        lane = await deps.lane.open(attempt);
        if (deps.stageGitignoredTarget !== undefined) {
            await deps.stageGitignoredTarget(lane, proposal.targetPath);
        }

        // 3b. Skill targets dispatch to the 1498 GEPA reflective optimizer inside the lane.
        if (proposal.targetSurface === 'skill' && deps.optimizeSkill !== undefined) {
            spendStarted = true;
            const gepa = await deps.optimizeSkill(lane, proposal);
            if (!gepa.winner) {
                const last = gepa.rejected[gepa.rejected.length - 1];
                const rootCause = last?.rootCause ?? 'tuning-dominated';
                const outcome =
                    rootCause === 'skill-eval-unsupported' || rootCause === 'pre-gate-unavailable'
                        ? 'error'
                        : 'rejected';
                return await reject(outcome, rootCause, { rejected: gepa.rejected });
            }
            const receiptPath = writeReceipt(deps.repoRoot, trialId, {
                proposalId: proposal.id,
                attempt,
                startedAt: startedIso,
                outcome: 'pending-dispatch',
                ...costFields(),
                wallClockMs: deps.now().getTime() - startedAt,
                laneBranch: lane.branch,
                commit: gepa.winner.commit,
                comparison: gepa.winner.comparison,
                holdoutComparison: gepa.winner.holdoutComparison,
                reports: {
                    tuning: gepa.winner.tuningReport.raw ?? null,
                    holdout: gepa.winner.holdoutReport.raw ?? null,
                },
            });
            if (proposal.evidenceRef !== undefined) {
                const sidecar = readJsonFile<CrossProjectSignal>(join(deps.repoRoot, proposal.evidenceRef));
                if (sidecar === null) return await reject('rejected', 'cross-project-evidence-missing');
                if (!sidecar.crossProject) return await reject('rejected', 'single-project-only');
                const openPr =
                    deps.runCmd !== undefined
                        ? createAllowlistedGhPrOpener(sidecar.signatureKey, async (command, args) => {
                              if (deps.runCmd === undefined) throw new Error('runCmd is required');
                              return deps.runCmd(deps.repoRoot, command, args);
                          })
                        : deps.openPullRequest;
                const delivery = await publishCrossProjectTier2({
                    projectRoot: deps.repoRoot,
                    proposalId: proposal.id,
                    trialId,
                    hypothesis: proposal.hypothesis,
                    targetPath: proposal.targetPath,
                    laneBranch: lane.branch,
                    receiptPath,
                    sidecarPath: proposal.evidenceRef,
                    tier2Pr: deps.caps.tier2Pr,
                    tuningComparison: gepa.winner.comparison,
                    holdoutComparison: gepa.winner.holdoutComparison,
                    checkSimNoRepeat: async () => {
                        const memory = await deps.lookupMemory(proposal);
                        const hypothesis = normalizeHypothesis(proposal.hypothesis);
                        // Stored hypotheses are trim-only, so normalize both sides like the SIM gate does.
                        return !memory.negativeHypotheses?.some((prior) => normalizeHypothesis(prior) === hypothesis);
                    },
                    recordRejected: async () => {},
                    disposeLane: async () => {},
                    createTask: deps.deliverTask,
                    ...(openPr !== undefined ? { openPullRequest: openPr } : {}),
                });
                if (!delivery.ok) return await reject('rejected', delivery.rootCause, { detail: delivery.detail });
                await deps.lane.retain(attempt, 'tier-2-delivery');
                retained = true;
                await deps.recordTrial({
                    proposalId: proposal.id,
                    outcome: 'pr-opened',
                    measuredDelta: {
                        taskWbs: delivery.taskWbs,
                        prUrl: delivery.prUrl,
                        prError: delivery.prError,
                        laneBranch: lane.branch,
                        commit: gepa.winner.commit,
                    },
                });
                return {
                    outcome: 'pr-opened',
                    costUsd: costFields().costUsd,
                    wallClockMs: deps.now().getTime() - startedAt,
                    laneBranch: lane.branch,
                    receiptPath,
                };
            }
            const delivery = await promoteTier2({
                projectRoot: deps.repoRoot,
                proposalId: proposal.id,
                trialId,
                proposalHypothesis: proposal.hypothesis,
                targetPath: proposal.targetPath,
                laneBranch: lane.branch,
                receiptPath,
                tier2Pr: deps.caps.tier2Pr,
                createTask: deps.deliverTask,
                ...(deps.openPullRequest !== undefined ? { openPullRequest: deps.openPullRequest } : {}),
            });
            await deps.lane.retain(attempt, 'tier-2-delivery');
            retained = true;
            await deps.recordTrial({
                proposalId: proposal.id,
                outcome: 'pr-opened',
                measuredDelta: {
                    taskWbs: delivery.taskWbs,
                    prUrl: delivery.prUrl,
                    prError: delivery.prError,
                    laneBranch: lane.branch,
                    commit: gepa.winner.commit,
                },
            });
            return {
                outcome: 'pr-opened',
                costUsd: costFields().costUsd,
                wallClockMs: deps.now().getTime() - startedAt,
                laneBranch: lane.branch,
                receiptPath,
            };
        }

        // 4. Mutate, then hold the scope line: only the declared target may change.
        spendStarted = true;
        await deps.mutate(lane, proposal);
        const changed = await deps.changedPaths(lane);
        const outOfScope = changed.filter((path) => path !== proposal.targetPath);
        if (outOfScope.length > 0) {
            return await reject('rejected', 'scope-violation', { outOfScope });
        }
        if (changed.length === 0) return await reject('rejected', 'no-change');

        // 5. Commit BEFORE replay and eval (R8): the eval harness cuts its worktree at HEAD, so an
        // uncommitted lane edit would be invisible to it.
        const commit = await deps.commitLane(lane, `chore(rsi): ${proposal.id} attempt ${attempt}`);
        if (commit === '') return await reject('error', 'commit-failed');

        // 6. Deterministic, zero-token replay.
        const replay = await deps.replay(lane, proposal);
        if (!replay.ok) {
            return await reject('rejected', replay.rootCause ?? 'replay-failed', {
                ...(replay.detail !== undefined ? { detail: replay.detail } : {}),
            });
        }

        // 7. Tuning eval and comparison. A regression stops here; holdout is never bought for a
        // candidate that already failed tuning.
        const tuning = await deps.evalSplit(lane, 'tuning');
        if (tuning === null) return await reject('rejected', 'tuning-eval-missing');
        const comparison = compareParetoMetrics(baselineTuning.metrics, tuning.metrics);
        if (comparison.verdict === 'worse') {
            return await reject('rejected', 'pareto-not-better', {
                tuning: { verdict: comparison.verdict, regressed: comparison.regressed },
                reports: { tuning: tuning.raw ?? null, holdout: null },
            });
        }

        const holdout = await deps.evalSplit(lane, 'holdout');
        if (holdout === null) return await reject('rejected', 'holdout-eval-missing');
        const holdoutComparison = compareParetoMetrics(baselineHoldout.metrics, holdout.metrics);

        // 8. Pareto comparison against both HEAD baseline reports.
        const regressed = [...new Set([...comparison.regressed, ...holdoutComparison.regressed])];
        if (regressed.length > 0 || (comparison.verdict !== 'better' && holdoutComparison.verdict !== 'better')) {
            return await reject('rejected', 'pareto-not-better', {
                tuning: { verdict: comparison.verdict, regressed: comparison.regressed },
                holdout: { verdict: holdoutComparison.verdict, regressed: holdoutComparison.regressed },
                reports: { tuning: tuning.raw ?? null, holdout: holdout.raw ?? null },
            });
        }

        // 9. Dispatch by tier.
        const receiptPath = writeReceipt(deps.repoRoot, trialId, {
            proposalId: proposal.id,
            attempt,
            startedAt: startedIso,
            outcome: 'pending-dispatch',
            ...costFields(),
            wallClockMs: deps.now().getTime() - startedAt,
            laneBranch: lane.branch,
            commit,
            comparison,
            holdoutComparison,
            reports: { tuning: tuning.raw ?? null, holdout: holdout.raw ?? null },
        });

        if (tier === 1) {
            const candidates = readTargetBytes(join(lane.path, proposal.targetPath));
            if (candidates === null) return await reject('rejected', 'no-change');
            const promotion = promoteTier1({
                projectRoot: deps.repoRoot,
                proposalId: proposal.id,
                trialId,
                targetPath: proposal.targetPath,
                candidateBytes: candidates,
                trialStartSha256,
                baselineMetrics: { ...baselineTuning.metrics } as Record<string, number | null>,
                windowRuns: deps.caps.canaryWindowRuns,
                windowHours: deps.caps.canaryWindowHours,
                nowIso: deps.now().toISOString(),
                ...(deps.isDirty !== undefined ? { isDirty: deps.isDirty } : {}),
            });
            if (!promotion.ok) return await reject('error', promotion.refusal, { detail: promotion.detail });
            await deps.recordTrial({
                proposalId: proposal.id,
                outcome: 'promoted',
                proposalStatus: 'evaluating',
                measuredDelta: { comparison, holdoutComparison, laneBranch: lane.branch },
            });
            return {
                outcome: 'promoted',
                costUsd: costFields().costUsd,
                wallClockMs: deps.now().getTime() - startedAt,
                laneBranch: lane.branch,
                receiptPath,
            };
        }

        // Tier 2: retain the lane and deliver the candidate for review.
        const delivery = await promoteTier2({
            projectRoot: deps.repoRoot,
            proposalId: proposal.id,
            trialId,
            proposalHypothesis: proposal.hypothesis,
            targetPath: proposal.targetPath,
            laneBranch: lane.branch,
            receiptPath,
            tier2Pr: deps.caps.tier2Pr,
            createTask: deps.deliverTask,
            ...(deps.openPullRequest !== undefined ? { openPullRequest: deps.openPullRequest } : {}),
        });
        await deps.lane.retain(attempt, 'tier-2-delivery');
        retained = true;
        await deps.recordTrial({
            proposalId: proposal.id,
            outcome: 'pr-opened',
            measuredDelta: {
                taskWbs: delivery.taskWbs,
                prUrl: delivery.prUrl,
                prError: delivery.prError,
                laneBranch: lane.branch,
            },
        });
        return {
            outcome: 'pr-opened',
            costUsd: costFields().costUsd,
            wallClockMs: deps.now().getTime() - startedAt,
            laneBranch: lane.branch,
            receiptPath,
        };
    } catch (error) {
        // A thrown collaborator is a trial `error`, never a crash of the caller's cycle.
        return await reject('error', 'trial-threw', { detail: error instanceof Error ? error.message : String(error) });
    } finally {
        if (lane !== null && !retained) await deps.lane.dispose(attempt, 'trial-complete');
    }
}
