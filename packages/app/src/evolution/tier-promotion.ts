import { join } from 'node:path';
import { capture, liveSha256, openWatch, type WatchRecord, writeAtomic } from './snapshot';

/**
 * Tier dispatch for a Pareto-winning candidate (feature I623 R5/R6).
 *
 * Tier 1 rewrites a live local override and opens a Canary Watch; Tier 2 leaves the live tree
 * untouched and delivers the candidate as a reviewable artifact. Neither path pushes or publishes
 * anything: a PR is an outward action, so it happens only under the operator's durable
 * `evolution.rsi.tier2Pr` opt-in, and a task is the default delivery.
 *
 * The live-change guard is deliberately strict — a dirty target, or bytes that moved since the
 * trial began, refuses the promotion (`live-target-changed`) instead of overwriting an operator's
 * concurrent edit.
 */

/** Why a Tier 1 promotion refused. */
export type Tier1Refusal = 'live-target-changed';

/** Input for {@link promoteTier1}. */
export interface PromoteTier1Input {
    projectRoot: string;
    proposalId: string;
    trialId: string;
    targetPath: string;
    /** Bytes the winning candidate produced. */
    candidateBytes: string;
    /** sha256 of the target as it was when the trial started; null when it did not exist. */
    trialStartSha256: string | null;
    baselineMetrics: Record<string, number | null>;
    /** Canary window bounds, resolved from `evolution.rsi` by the caller. */
    windowRuns: number;
    windowHours: number;
    /** Injected clock (ISO) so the watch window is deterministic in tests. */
    nowIso: string;
    /** Injected dirty check over the project tree; a dirty target refuses the promotion. */
    isDirty?: (relativePath: string) => boolean;
}

/** Result of a Tier 1 promotion attempt. */
export type PromoteTier1Result =
    | { ok: true; watch: WatchRecord; snapshotSha256: string | null }
    | { ok: false; refusal: Tier1Refusal; detail: string };

/** True when the live target's current bytes match `expectedSha256` (or both are absent). */
function liveMatches(projectRoot: string, targetPath: string, expectedSha256: string | null): boolean {
    return liveSha256(join(projectRoot, targetPath)) === expectedSha256;
}

/**
 * Promote a Tier-1 winner: snapshot the prior state, write the candidate atomically, open a watch.
 *
 * Order matters — the guard runs before the snapshot, so a refused promotion leaves no partial
 * state behind, and the snapshot is taken before the write, so a crash mid-write is still
 * recoverable from `.spur/evolution/snapshots/<trialId>/`.
 */
export function promoteTier1(input: PromoteTier1Input): PromoteTier1Result {
    const dirty = input.isDirty?.(input.targetPath) ?? false;
    if (dirty) {
        return { ok: false, refusal: 'live-target-changed', detail: `${input.targetPath} is dirty in the live tree` };
    }
    if (!liveMatches(input.projectRoot, input.targetPath, input.trialStartSha256)) {
        return {
            ok: false,
            refusal: 'live-target-changed',
            detail: `${input.targetPath} changed since the trial started (sha256 differs)`,
        };
    }
    const snapshot = capture({
        projectRoot: input.projectRoot,
        trialId: input.trialId,
        proposalId: input.proposalId,
        targetPath: input.targetPath,
    });
    writeAtomic(input.projectRoot, input.targetPath, input.candidateBytes);
    const promotedAt = input.nowIso;
    const windowExpiresAt = new Date(Date.parse(promotedAt) + input.windowHours * 3_600_000).toISOString();
    const watch: WatchRecord = {
        proposalId: input.proposalId,
        trialId: input.trialId,
        targetPath: input.targetPath,
        baselineMetrics: input.baselineMetrics,
        windowRuns: input.windowRuns,
        windowExpiresAt,
        promotedAt,
    };
    openWatch(input.projectRoot, input.trialId, watch);
    return { ok: true, watch, snapshotSha256: snapshot.sha256 };
}

/** Input for {@link promoteTier2}. */
export interface PromoteTier2Input {
    projectRoot: string;
    proposalId: string;
    trialId: string;
    proposalHypothesis: string;
    targetPath: string;
    /** The lane branch that already carries the candidate commit. */
    laneBranch: string;
    /** Repo-relative path of the written eval receipt, cited by the created task. */
    receiptPath: string;
    /** Operator opt-in; only then is a push + PR attempted. */
    tier2Pr: boolean;
    /** Injected task creator (the CLI verb in production) — the default delivery channel. */
    createTask: (input: { title: string; body: string }) => Promise<{ wbs: string }>;
    /** Injected PR opener; only called when `tier2Pr` is true. */
    openPullRequest?: (input: { branch: string; title: string; body: string }) => Promise<{ url: string }>;
}

/** Result of a Tier 2 delivery. */
export interface PromoteTier2Result {
    ok: true;
    taskWbs: string;
    prUrl: string | null;
    /** Set when a requested PR failed and the task became the delivery channel. */
    prError: string | null;
    /** True when the lane must be retained (always, for a reviewable artifact). */
    retainLane: true;
}

/**
 * Deliver a Tier-2 winner without touching the live tree: one task carrying the receipt and lane
 * branch, an optional PR only under the durable opt-in, and the lane retained for review.
 */
export async function promoteTier2(input: PromoteTier2Input): Promise<PromoteTier2Result> {
    const body = [
        `Finding: ${input.proposalId}`,
        '',
        `Hypothesis: ${input.proposalHypothesis}`,
        `Target: ${input.targetPath}`,
        `Lane branch: ${input.laneBranch}`,
        `Eval receipt: ${input.receiptPath}`,
        '',
        'The candidate is committed on the lane branch and passed the Pareto pre-promotion gate.',
        'Review the diff, then land it yourself or discard the lane; this task is the delivery channel.',
    ].join('\n');
    const task = await input.createTask({
        title: `RSI candidate: ${input.proposalId} (${input.targetPath})`,
        body,
    });
    let prUrl: string | null = null;
    let prError: string | null = null;
    if (input.tier2Pr) {
        if (input.openPullRequest === undefined) {
            prError = 'tier2Pr is enabled but no PR opener was supplied';
        } else {
            try {
                const pr = await input.openPullRequest({
                    branch: input.laneBranch,
                    title: `RSI candidate: ${input.proposalId}`,
                    body,
                });
                prUrl = pr.url;
            } catch (error) {
                // A failed publish never loses the candidate: the task already carries it.
                prError = error instanceof Error ? error.message : String(error);
            }
        }
    }
    return { ok: true, taskWbs: task.wbs, prUrl, prError, retainLane: true };
}
