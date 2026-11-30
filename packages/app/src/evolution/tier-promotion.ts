import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { ParetoComparison } from '../workflow/promotion-evaluation';
import type { CrossProjectSignal } from './cross-project-aggregator';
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

const MAX_RECEIPT_BYTES = 60_000;

/** Check whether `repoRoot/package.json` identifies the `@gobing-ai/spur` source repo (1499 R4). */
export async function isSpurSourceRepo(repoRoot: string): Promise<boolean> {
    const fs = createNodeFileSystem();
    const pkgPath = join(repoRoot, 'package.json');
    if (!(await fs.exists(pkgPath))) return false;
    try {
        const parsed = JSON.parse(await fs.readFile(pkgPath)) as { name?: unknown };
        return parsed.name === '@gobing-ai/spur';
    } catch {
        return false;
    }
}

/** Input for {@link renderCrossProjectReceipt}. */
export interface CrossProjectReceiptInput {
    signal: CrossProjectSignal;
    sidecarPath: string;
    receiptPath: string;
    simPassed: boolean;
    tuningComparison: ParetoComparison;
    holdoutComparison: ParetoComparison;
}

/** Render the Markdown body (<= 60 kB) attached to a cross-project Tier-2 task or PR (1499 R5). */
export function renderCrossProjectReceipt(input: CrossProjectReceiptInput): string {
    const excerpts = input.signal.excerpts.slice(0, 3);
    const excerptBlock =
        excerpts.length > 0 ? excerpts.map((e, i) => `${i + 1}. ${e}`).join('\n') : '_No excerpts recorded._';

    const formatRow = (split: string, cmp: ParetoComparison): string =>
        `| ${split} | ${cmp.verdict} | ${cmp.improved.join(', ') || 'none'} | ${cmp.regressed.join(', ') || 'none'} |`;

    const md = [
        `# Cross-Project RSI Candidate: \`${input.signal.signatureKey}\``,
        '',
        `- **Signature Key:** \`${input.signal.signatureKey}\``,
        `- **Category:** \`${input.signal.category}\``,
        `- **Artifact:** \`${input.signal.artifactId}\``,
        `- **Target Path:** \`${input.signal.upstreamPath ?? 'unknown'}\``,
        `- **Distinct Projects:** ${input.signal.projectCount} (${input.signal.occurrences} occurrences)`,
        `- **First Seen:** ${input.signal.firstSeen}`,
        `- **Last Seen:** ${input.signal.lastSeen}`,
        `- **SIM No-Repeat Check:** ${input.simPassed ? 'PASS' : 'FAIL'}`,
        `- **Eval Receipt:** \`${input.receiptPath}\``,
        `- **Signal Sidecar:** \`${input.sidecarPath}\``,
        '',
        '## Redacted Excerpts',
        '',
        excerptBlock,
        '',
        '## Pareto Evaluation',
        '',
        '| Split | Verdict | Improved | Regressed |',
        '| --- | --- | --- | --- |',
        formatRow('tuning', input.tuningComparison),
        formatRow('holdout', input.holdoutComparison),
        '',
        'Operator review required; auto-merge is disabled.',
    ].join('\n');

    return Buffer.byteLength(md, 'utf8') <= MAX_RECEIPT_BYTES ? md : `${md.slice(0, MAX_RECEIPT_BYTES - 1)}…`;
}

/** Refusal root causes for {@link publishCrossProjectTier2}. */
export type CrossProjectPublishRefusal =
    | 'not-source-repo'
    | 'cross-project-evidence-missing'
    | 'single-project-only'
    | 'holdout-failed'
    | 'sim-repeat-negative';

/** Input for {@link publishCrossProjectTier2} (1499 R4). */
export interface PublishCrossProjectTier2Input {
    projectRoot: string;
    proposalId: string;
    trialId: string;
    hypothesis: string;
    targetPath: string;
    laneBranch: string;
    receiptPath: string;
    sidecarPath: string;
    tier2Pr: boolean;
    tuningComparison: ParetoComparison;
    holdoutComparison: ParetoComparison;
    checkSimNoRepeat: () => Promise<boolean>;
    recordRejected: (rootCause: CrossProjectPublishRefusal, detail: string) => Promise<void>;
    disposeLane: () => Promise<void>;
    createTask: (input: { title: string; body: string }) => Promise<{ wbs: string }>;
    openPullRequest?: (input: { branch: string; title: string; body: string }) => Promise<{ url: string }>;
}

/** Output of {@link publishCrossProjectTier2}. */
export type PublishCrossProjectTier2Result =
    | ({ ok: true } & PromoteTier2Result)
    | { ok: false; rootCause: CrossProjectPublishRefusal; detail: string };

/** Command runner signature for {@link createAllowlistedGhPrOpener}. */
export type GhPrCmdRunner = (
    command: string,
    args: readonly string[],
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

/**
 * Create a Tier-2 PR opener whose `gh` argv allowlists `pr create` only — never `merge`, never
 * `--auto` (1499 R7). Pushes the lane branch under `refs/heads/rsi/gepa-<sig12>`.
 */
export function createAllowlistedGhPrOpener(
    signatureKey: string,
    runCmd: GhPrCmdRunner,
): (input: { branch: string; title: string; body: string }) => Promise<{ url: string }> {
    const remoteBranch = `rsi/gepa-${signatureKey.slice(0, 12)}`;
    return async ({ branch, title, body }) => {
        const push = await runCmd('git', ['push', 'origin', `${branch}:refs/heads/${remoteBranch}`]);
        if (push.exitCode !== 0) {
            throw new Error(`git push failed: ${push.stderr || push.stdout}`.trim());
        }
        const ghArgs = ['pr', 'create', '--title', title, '--body', body, '--head', remoteBranch];
        const pr = await runCmd('gh', ghArgs);
        if (pr.exitCode !== 0) {
            throw new Error(`gh pr create failed: ${pr.stderr || pr.stdout}`.trim());
        }
        return { url: pr.stdout.trim() };
    };
}

/**
 * Re-verify source-repo, signal sidecar (`projectCount >= 2`), holdout Pareto PASS, and SIM
 * no-repeat at publish time before dispatching Tier-2 delivery (1499 R4).
 */
export async function publishCrossProjectTier2(
    input: PublishCrossProjectTier2Input,
): Promise<PublishCrossProjectTier2Result> {
    const refuse = async (
        rootCause: CrossProjectPublishRefusal,
        detail: string,
    ): Promise<PublishCrossProjectTier2Result> => {
        await input.recordRejected(rootCause, detail);
        await input.disposeLane();
        return { ok: false, rootCause, detail };
    };

    if (!(await isSpurSourceRepo(input.projectRoot))) {
        return refuse('not-source-repo', 'current checkout is not @gobing-ai/spur');
    }

    const fs = createNodeFileSystem();
    const fullSidecarPath = join(input.projectRoot, input.sidecarPath);
    if (!(await fs.exists(fullSidecarPath))) {
        return refuse('cross-project-evidence-missing', `missing signal sidecar at ${input.sidecarPath}`);
    }

    let signal: CrossProjectSignal;
    try {
        signal = JSON.parse(await fs.readFile(fullSidecarPath)) as CrossProjectSignal;
    } catch {
        return refuse('cross-project-evidence-missing', `unparseable signal sidecar at ${input.sidecarPath}`);
    }

    if (!signal.crossProject || signal.projectCount < 2) {
        return refuse(
            'single-project-only',
            `signal ${signal.signatureKey} has projectCount=${signal.projectCount} (< 2)`,
        );
    }

    if (input.holdoutComparison.regressed.length > 0 || input.holdoutComparison.verdict !== 'better') {
        return refuse('holdout-failed', `holdout verdict=${input.holdoutComparison.verdict}`);
    }

    const simOk = await input.checkSimNoRepeat();
    if (!simOk) {
        return refuse('sim-repeat-negative', 'SIM flagged hypothesis as a prior negative repeat');
    }

    const body = renderCrossProjectReceipt({
        signal,
        sidecarPath: input.sidecarPath,
        receiptPath: input.receiptPath,
        simPassed: true,
        tuningComparison: input.tuningComparison,
        holdoutComparison: input.holdoutComparison,
    });

    const task = await input.createTask({
        title: `RSI cross-project candidate: ${signal.artifactId} (${input.targetPath})`,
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
                    title: `rsi(gepa): ${signal.artifactId} (${signal.projectCount} projects)`,
                    body,
                });
                prUrl = pr.url;
            } catch (error) {
                prError = error instanceof Error ? error.message : String(error);
            }
        }
    }

    return { ok: true, taskWbs: task.wbs, prUrl, prError, retainLane: true };
}
