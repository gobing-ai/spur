import { homedir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { compareParetoMetrics, type ParetoComparison, type ParetoMetricSet } from '../workflow/promotion-evaluation';
import type { RatchetEvalReport, RatchetLane, RatchetProposal } from './ratchet-runner';

/** Root causes for rejected or failed GEPA skill optimization candidates (1498 R4). */
export type GepaRejectRootCause =
    | 'overfit-guard'
    | 'pre-gate-failed'
    | 'pre-gate-unavailable'
    | 'skill-eval-unsupported'
    | 'tuning-dominated'
    | 'holdout-failed';

/** Executor capability surface for loading an unmerged plugin directory under test (1498 R5). */
export interface SkillEvalExecutorCapability {
    agent: string;
    canLoadPluginDir: boolean;
}

const PLUGIN_DIR_FLAG_BY_AGENT: Record<string, string> = {
    claude: '--plugin-dir',
};

/**
 * Resolve CLI arguments for `SPUR_EVAL_PLUGIN_DIR` against an executor's declared capability (1498 R5).
 * Fails closed with `skill-eval-unsupported` when `SPUR_EVAL_PLUGIN_DIR` is set and the executor
 * lacks `canLoadPluginDir`.
 */
export function resolveSkillEvalPluginArgs(
    executor: SkillEvalExecutorCapability,
    env: Record<string, string | undefined> = getEnvVars(),
): { ok: true; args: string[]; pluginDir?: string } | { ok: false; rootCause: 'skill-eval-unsupported' } {
    const pluginDir = env.SPUR_EVAL_PLUGIN_DIR?.trim();
    if (!pluginDir) {
        return { ok: true, args: [] };
    }
    if (!executor.canLoadPluginDir) {
        return { ok: false, rootCause: 'skill-eval-unsupported' };
    }
    const flag = PLUGIN_DIR_FLAG_BY_AGENT[executor.agent] ?? '--plugin-dir';
    return { ok: true, args: [flag, pluginDir], pluginDir };
}

/** Redacted signal evidence passed into the GEPA reflective prompt. */
export interface GepaSignalEvidence {
    signatureKey?: string;
    excerpts: readonly string[];
}

/** One prior promoted hypothesis recalled from SIM (task 1509 R4). */
export interface GepaPositiveMemory {
    hypothesis: string;
    /** Recorded `measured_delta_json` when the trial carried one. */
    measuredDeltaJson?: string;
    targetPath?: string;
}

/** Prior SIM memory for the target skill: what failed (1498 R1) and what already won (1509 R4). */
export interface GepaSkillMemory {
    negativeHypotheses: readonly string[];
    /** Newest promoted/PR-opened hypotheses; bounded at render time. */
    positiveTrials?: readonly GepaPositiveMemory[];
}

/** Former name of {@link GepaSkillMemory}, kept so existing callers compile. */
export type GepaNegativeMemory = GepaSkillMemory;

/** Command execution result used by injected lane runners. */
export interface GepaCmdResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** Eval invocation input carrying the `SPUR_EVAL_PLUGIN_DIR` override (1498 R5/AC4). */
export interface GepaEvalRequest {
    lane: RatchetLane;
    split: 'tuning' | 'holdout';
    env: Record<string, string>;
}

/** Winner returned by {@link optimizeSkill}. */
export interface GepaSkillWinner {
    candidate: number;
    commit: string;
    tuningReport: RatchetEvalReport;
    holdoutReport: RatchetEvalReport;
    comparison: ParetoComparison;
    holdoutComparison: ParetoComparison;
}

/** One rejected candidate record. */
export interface GepaSkillRejection {
    candidate: number;
    rootCause: GepaRejectRootCause;
    detail?: string;
}

/** Output of {@link optimizeSkill}. */
export interface OptimizeSkillResult {
    winner?: GepaSkillWinner;
    rejected: GepaSkillRejection[];
}

/** Inputs and injectable runners for {@link optimizeSkill} (1498 R4). */
export interface OptimizeSkillInput {
    proposal: RatchetProposal;
    lane: RatchetLane;
    signal: GepaSignalEvidence;
    memory: GepaSkillMemory;
    executor: SkillEvalExecutorCapability;
    baseline: {
        tuning: RatchetEvalReport | null;
        holdout: RatchetEvalReport | null;
    };
    baseCommit?: string;
    caps?: { maxCandidates?: number; maxNetAddedLines?: number };
    registryNames?: readonly string[];
    homeDir?: string;
    runAgent: (input: { cwd: string; prompt: string; candidate: number }) => Promise<{ exitCode: number }>;
    runEval: (req: GepaEvalRequest) => Promise<RatchetEvalReport | null>;
    runCmd: (cwd: string, command: string, args: readonly string[]) => Promise<GepaCmdResult>;
}

const DEFAULT_MAX_CANDIDATES = 2;
const DEFAULT_MAX_NET_LINES = 40;
/** Prompt-bloat cap on recalled successes: a few patterns, never the whole ledger. */
const MAX_POSITIVE_MEMORY = 5;
const ABS_PATH_RE = /(?:^|[\s'"`(])(?:\/(?:Users|home|tmp|var|opt|etc|srv)\/[^\s'"]+)/;

/** Build the reflective GEPA prompt from hypothesis, redacted excerpts, and SIM memory. */
export function buildGepaSkillPrompt(
    proposal: RatchetProposal,
    signal: GepaSignalEvidence,
    memory: GepaSkillMemory,
): string {
    const excerptBlock =
        signal.excerpts.length > 0
            ? signal.excerpts.map((e, i) => `${i + 1}. ${e}`).join('\n')
            : '(no excerpts available)';
    const negativeBlock =
        memory.negativeHypotheses.length > 0
            ? memory.negativeHypotheses.map((h, i) => `${i + 1}. ${h}`).join('\n')
            : '(none)';
    const positives = (memory.positiveTrials ?? []).slice(0, MAX_POSITIVE_MEMORY);
    const positiveBlock =
        positives.length > 0 ? positives.map((entry, i) => `${i + 1}. ${renderPositive(entry)}`).join('\n') : '(none)';

    return [
        `Target skill: ${proposal.targetPath}`,
        `Hypothesis: ${proposal.hypothesis}`,
        '',
        'Redacted failure excerpts:',
        excerptBlock,
        '',
        'Prior rejected hypotheses (do NOT repeat these edits):',
        negativeBlock,
        '',
        'Prior promoted patterns for this target (measured wins — prefer resembling these):',
        positiveBlock,
        '',
        'Constraints:',
        '- Make a minimal, task-agnostic edit to the target skill only.',
        '- Net added lines must be <= 40.',
        '- Never include repository names, home paths, or absolute paths.',
    ].join('\n');
}

/** One recalled success as a single prompt line: hypothesis first, evidence appended when present. */
function renderPositive(entry: GepaPositiveMemory): string {
    const parts = [entry.hypothesis];
    if (entry.measuredDeltaJson !== undefined && entry.measuredDeltaJson.trim() !== '') {
        parts.push(`(measured delta: ${entry.measuredDeltaJson.trim()})`);
    }
    if (entry.targetPath !== undefined && entry.targetPath.trim() !== '') {
        parts.push(`[${entry.targetPath}]`);
    }
    return parts.join(' ');
}

/** Inspect unified diff text for overfit-guard violations (registry names, paths, >40 net lines). */
export function checkOverfitGuard(
    diffText: string,
    options: { registryNames?: readonly string[]; homeDir?: string; maxNetAddedLines?: number } = {},
): { ok: true } | { ok: false; detail: string } {
    const maxNet = options.maxNetAddedLines ?? DEFAULT_MAX_NET_LINES;
    const home = options.homeDir ?? homedir();
    const names = (options.registryNames ?? []).filter((n) => n.trim().length > 0);

    let added = 0;
    let removed = 0;

    for (const line of diffText.split(/\r?\n/)) {
        if (line.startsWith('+++') || line.startsWith('---')) continue;
        if (line.startsWith('+')) {
            added += 1;
            const body = line.slice(1);
            if (home && body.includes(home)) {
                return { ok: false, detail: 'added line contains home directory path' };
            }
            if (ABS_PATH_RE.test(body)) {
                return { ok: false, detail: 'added line contains absolute path' };
            }
            for (const name of names) {
                if (body.includes(name)) {
                    return { ok: false, detail: `added line contains registry project name "${name}"` };
                }
            }
        } else if (line.startsWith('-')) {
            removed += 1;
        }
    }

    const netAdded = added - removed;
    if (netAdded > maxNet) {
        return { ok: false, detail: `net added lines ${netAdded} exceeds cap ${maxNet}` };
    }
    return { ok: true };
}

function isSuperskillMissing(res: GepaCmdResult): boolean {
    const combined = `${res.stdout}\n${res.stderr}`;
    return /superskill.*(?:not found|ENOENT|command not found)|pre-gate-unavailable/i.test(combined);
}

function isParetoWinner(
    baseline: ParetoMetricSet,
    candidate: ParetoMetricSet,
): {
    ok: boolean;
    comparison: ParetoComparison;
} {
    const comparison = compareParetoMetrics(baseline, candidate);
    const ok = comparison.regressed.length === 0 && comparison.verdict === 'better';
    return { ok, comparison };
}

/**
 * Reflective GEPA-style skill optimizer (1498 R4):
 * prompt → k<=2 sequential candidates → overfit-guard → structural pre-gate → commit →
 * tuning eval (with `SPUR_EVAL_PLUGIN_DIR`) → holdout eval on the Pareto-best candidate.
 */
export async function optimizeSkill(input: OptimizeSkillInput): Promise<OptimizeSkillResult> {
    const maxCandidates = Math.min(input.caps?.maxCandidates ?? DEFAULT_MAX_CANDIDATES, DEFAULT_MAX_CANDIDATES);
    const baseCommit = input.baseCommit ?? 'HEAD';
    const prompt = buildGepaSkillPrompt(input.proposal, input.signal, input.memory);
    const rejected: GepaSkillRejection[] = [];

    let bestTuning: {
        candidate: number;
        commit: string;
        report: RatchetEvalReport;
        comparison: ParetoComparison;
    } | null = null;

    for (let candidate = 1; candidate <= maxCandidates; candidate += 1) {
        if (candidate > 1) {
            await input.runCmd(input.lane.path, 'git', ['reset', '--hard', baseCommit]);
            await input.runCmd(input.lane.path, 'git', ['clean', '-fd']);
        }

        const agentRes = await input.runAgent({ cwd: input.lane.path, prompt, candidate });
        if (agentRes.exitCode !== 0) {
            rejected.push({ candidate, rootCause: 'pre-gate-failed', detail: `agent exited ${agentRes.exitCode}` });
            continue;
        }

        // 1. Overfit guard (zero tokens).
        const diffRes = await input.runCmd(input.lane.path, 'git', ['diff', '--unified=0']);
        const guard = checkOverfitGuard(diffRes.stdout, {
            registryNames: input.registryNames,
            homeDir: input.homeDir,
            maxNetAddedLines: input.caps?.maxNetAddedLines,
        });
        if (!guard.ok) {
            rejected.push({ candidate, rootCause: 'overfit-guard', detail: guard.detail });
            continue;
        }

        // 2. Structural pre-gate (zero tokens): skill-structure.test.ts + plugin-smoke.
        const structRes = await input.runCmd(input.lane.path, 'bun', [
            'test',
            'plugins/sp/tests/skill-structure.test.ts',
        ]);
        if (structRes.exitCode !== 0) {
            rejected.push({ candidate, rootCause: 'pre-gate-failed', detail: 'skill-structure.test.ts failed' });
            continue;
        }

        const smokeRes = await input.runCmd(input.lane.path, 'bun', ['run', 'plugin-smoke']);
        if (smokeRes.exitCode !== 0) {
            if (isSuperskillMissing(smokeRes)) {
                rejected.push({
                    candidate,
                    rootCause: 'pre-gate-unavailable',
                    detail: 'superskill not available on PATH for plugin-smoke',
                });
                break;
            }
            rejected.push({ candidate, rootCause: 'pre-gate-failed', detail: 'plugin-smoke failed' });
            continue;
        }

        // 3. Commit before eval (eval worktrees cut at HEAD).
        await input.runCmd(input.lane.path, 'git', ['add', '-A']);
        const commitRes = await input.runCmd(input.lane.path, 'git', [
            'commit',
            '-m',
            `rsi: gepa candidate ${candidate} for ${input.proposal.id}`,
        ]);
        if (commitRes.exitCode !== 0) {
            rejected.push({ candidate, rootCause: 'pre-gate-failed', detail: 'git commit failed' });
            continue;
        }
        const shaRes = await input.runCmd(input.lane.path, 'git', ['rev-parse', 'HEAD']);
        const commit = shaRes.stdout.trim();

        // 4. Skill-under-test override check (fail closed when executor cannot load plugin dir).
        const evalPluginDir = join(input.lane.path, 'plugins', 'sp');
        const pluginOverride = resolveSkillEvalPluginArgs(input.executor, {
            SPUR_EVAL_PLUGIN_DIR: evalPluginDir,
        });
        if (!pluginOverride.ok) {
            rejected.push({
                candidate,
                rootCause: 'skill-eval-unsupported',
                detail: `executor ${input.executor.agent} lacks canLoadPluginDir`,
            });
            break;
        }

        // 5. Tuning eval.
        const tuningReport = await input.runEval({
            lane: input.lane,
            split: 'tuning',
            env: { SPUR_EVAL_PLUGIN_DIR: evalPluginDir },
        });
        if (!tuningReport || !input.baseline.tuning) {
            rejected.push({ candidate, rootCause: 'tuning-dominated', detail: 'tuning eval report missing' });
            continue;
        }

        const tuningCheck = isParetoWinner(input.baseline.tuning.metrics, tuningReport.metrics);
        if (!tuningCheck.ok) {
            rejected.push({
                candidate,
                rootCause: 'tuning-dominated',
                detail: `tuning verdict=${tuningCheck.comparison.verdict}`,
            });
            continue;
        }

        if (
            bestTuning === null ||
            compareParetoMetrics(bestTuning.report.metrics, tuningReport.metrics).verdict === 'better'
        ) {
            bestTuning = { candidate, commit, report: tuningReport, comparison: tuningCheck.comparison };
        }
    }

    if (bestTuning === null) {
        return { rejected };
    }

    // 6. Holdout eval runs ONLY for the Pareto-best tuning candidate.
    const evalPluginDir = join(input.lane.path, 'plugins', 'sp');
    const holdoutReport = await input.runEval({
        lane: input.lane,
        split: 'holdout',
        env: { SPUR_EVAL_PLUGIN_DIR: evalPluginDir },
    });
    if (!holdoutReport || !input.baseline.holdout) {
        rejected.push({
            candidate: bestTuning.candidate,
            rootCause: 'holdout-failed',
            detail: 'holdout eval report missing',
        });
        return { rejected };
    }

    const holdoutCheck = isParetoWinner(input.baseline.holdout.metrics, holdoutReport.metrics);
    if (!holdoutCheck.ok) {
        rejected.push({
            candidate: bestTuning.candidate,
            rootCause: 'holdout-failed',
            detail: `holdout verdict=${holdoutCheck.comparison.verdict}`,
        });
        return { rejected };
    }

    return {
        winner: {
            candidate: bestTuning.candidate,
            commit: bestTuning.commit,
            tuningReport: bestTuning.report,
            holdoutReport,
            comparison: bestTuning.comparison,
            holdoutComparison: holdoutCheck.comparison,
        },
        rejected,
    };
}
