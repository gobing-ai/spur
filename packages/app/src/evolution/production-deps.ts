import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { EVOLUTION_RSI_DEFAULTS, getEnvVars, type SpurConfig } from '@gobing-ai/spur-config';
import {
    type DbAdapter,
    EvolutionProposalDao,
    type EvolutionProposalRow,
    EvolutionTrialDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import {
    createNodeFileSystem,
    NodeProcessExecutor,
    NodeSyncProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import { configuredSecretValues } from '../observability/agent-execution';
import type { AgentService } from '../services/agent-service';
import { evaluateCapabilities } from '../services/capability-attestation';
import { SYSTEM_EVENT_CATALOG } from '../services/event-names';
import { EvolutionService, normalizeHypothesis } from '../services/evolution-service';
import { ProjectRegistry } from '../services/project-registry';
import { buildSystemEventEnvelope, systemEventProjectContext } from '../services/system-event-envelope';
import { WorktreeLaneService } from '../services/worktree-lane-service';
import type { EvolutionActionsDeps } from '../workflow/actions/evolution';
import { type EvalReport, type EvalSplit, evalPipeline } from '../workflow/pipeline-eval';
import { classifyAutonomyTier } from './autonomy-policy';
import { createCanarySettlement } from './canary-watch';
import { aggregateCrossProjectSignals, toUpstreamProposals } from './cross-project-aggregator';
import { optimizeSkill } from './gepa-skill-optimizer';
import type { RatchetCaps, RatchetDeps, RatchetEvalReport, RatchetLane, RatchetProposal } from './ratchet-runner';
import { runRatchetTrial } from './ratchet-runner';
import { RsiLoopService } from './rsi-loop-service';
import { readJsonFile, readTargetBytes, writeAtomic, writeJsonFile } from './snapshot';

/** Production services the composition root already owns; model/eval boundaries remain injectable. */
export interface EvolutionProductionOptions {
    projectRoot: string;
    getDb: () => Promise<DbAdapter>;
    agentService: AgentService;
    spurConfig?: SpurConfig | null;
    processExecutor?: ProcessExecutor;
    /** Test seam for tuning/holdout reports; production uses `evalPipeline` in the supplied lane. */
    evalSplit?: (
        lane: RatchetLane,
        split: EvalSplit,
        env?: Record<string, string>,
    ) => Promise<RatchetEvalReport | null>;
    /** Lower-level eval-runner seam; used only when `evalSplit` is absent. */
    evalRunner?: typeof evalPipeline;
    /** Event transport; absent writes the same catalog envelope to the system-event ledger. */
    emit?: (event: 'evolution.promoted' | 'evolution.rollback', payload: Record<string, unknown>) => Promise<void>;
    now?: () => Date;
}

interface CommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

function median(values: readonly number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[middle] ?? null;
    const lower = sorted[middle - 1];
    const upper = sorted[middle];
    return lower === undefined || upper === undefined ? null : (lower + upper) / 2;
}

/** Reduce an eval report to the shared Pareto axes; unmeasured agent actions stay null. Fail closed when every fixture failed. */
function toRatchetEvalReport(report: EvalReport, split: EvalSplit): RatchetEvalReport | null {
    const records = report.records.filter((record) => record.split === split || record.split === null);
    if (records.length > 0 && records.every((record) => record.exitCode !== 0)) {
        return null;
    }
    return {
        metrics: {
            // Fixture exit-pass rate is not the task-level verified-without-correction metric.
            verifiedWithoutCorrectionRate: null,
            p50WallClockMs: median(records.map((record) => record.wallClockMs)),
            p50TokenCostUsd: median(records.flatMap((record) => (record.tokenCost === null ? [] : [record.tokenCost]))),
            agentRunCount: null,
        },
        raw: report,
    };
}

function expectedDelta(row: EvolutionProposalRow): Record<string, unknown> {
    try {
        const parsed = JSON.parse(row.expected_delta_json) as unknown;
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

function toProposal(row: EvolutionProposalRow): RatchetProposal {
    return {
        id: row.id,
        findingKey: row.finding_key,
        targetSurface: row.target_surface,
        targetPath: row.target_path,
        hypothesis: row.hypothesis,
        ...(row.evidence_ref !== null ? { evidenceRef: row.evidence_ref } : {}),
        expectedDelta: expectedDelta(row),
    };
}

function commandFailure(command: string, args: readonly string[], result: CommandResult): Error {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode}`;
    return new Error(`${command} ${args.join(' ')} failed: ${detail}`);
}

function assertCommand(command: string, args: readonly string[], result: CommandResult): void {
    if (result.exitCode !== 0) throw commandFailure(command, args, result);
}

function relatedTest(targetPath: string): { workspace: string; existsPath: string; testFile: string } | null {
    const parts = targetPath.split('/');
    const srcIndex = parts.indexOf('src');
    if (srcIndex < 1 || !targetPath.endsWith('.ts')) return null;
    const workspace = parts.slice(0, srcIndex).join('/');
    const sourceRelative = parts.slice(srcIndex + 1).join('/');
    const testFile = join('tests', sourceRelative.replace(/\.ts$/, '.test.ts'));
    return { workspace, existsPath: join(workspace, testFile), testFile };
}

/**
 * Wire the existing production services into the four `evolution.*` builtins.
 *
 * This is composition only: queue order and tier filtering reuse 1491/1493, trials reuse 1494,
 * settlement reuses 1495, and evaluation reuses `evalPipeline`. No public command or background
 * process is added. Unsupported skill proposals stay on 1494's fail-closed path; I624 owns GEPA.
 */
export function createEvolutionActionsDeps(options: EvolutionProductionOptions): EvolutionActionsDeps {
    const now = options.now ?? (() => new Date());
    const processExecutor = options.processExecutor ?? new NodeProcessExecutor();
    const syncExecutor = new NodeSyncProcessExecutor();
    const lanes = new WorktreeLaneService({ projectPath: options.projectRoot, getDb: options.getDb });
    const fs = createNodeFileSystem(options.projectRoot);

    const run = async (command: string, args: readonly string[], cwd: string): Promise<CommandResult> => {
        const result = await processExecutor.run({ command, args: [...args], cwd, rejectOnError: false });
        return {
            exitCode: result.exitCode ?? 1,
            stdout: result.stdout ?? '',
            stderr: result.stderr ?? '',
        };
    };
    const runSync = (command: string, args: readonly string[], cwd: string): CommandResult => {
        const result = syncExecutor.runSync({ command, args: [...args], cwd });
        return {
            exitCode: result.exitCode ?? 1,
            stdout: result.stdout ?? '',
            stderr: result.stderr ?? '',
        };
    };
    const evolutionFor = (db: DbAdapter): EvolutionService =>
        new EvolutionService({ proposals: new EvolutionProposalDao(db), trials: new EvolutionTrialDao(db) });
    const caps = (): RatchetCaps => {
        const rsi = options.spurConfig?.evolution?.rsi ?? EVOLUTION_RSI_DEFAULTS;
        return {
            maxTrialsPerCycle: rsi.maxTrialsPerCycle,
            maxCostUsdPerCycle: rsi.maxCostUsdPerCycle,
            maxWallClockMsPerCycle: rsi.maxWallClockMsPerCycle,
            cooldownHours: rsi.cooldownHours,
            canaryWindowRuns: rsi.canaryWindowRuns,
            canaryWindowHours: rsi.canaryWindowHours,
            tier2Pr: rsi.tier2Pr,
        };
    };
    const emit =
        options.emit ??
        (async (event: 'evolution.promoted' | 'evolution.rollback', payload: Record<string, unknown>) => {
            const entry = SYSTEM_EVENT_CATALOG.find((candidate) => candidate.name === event);
            if (entry === undefined) return;
            const envelope = buildSystemEventEnvelope(
                entry,
                { ...payload, severity: 'info' },
                systemEventProjectContext(options.projectRoot),
                configuredSecretValues(getEnvVars()),
                null,
            );
            await new SystemEventDao(await options.getDb()).insert({
                id: randomUUID(),
                event_name: event,
                occurred_at: now().toISOString(),
                payload_json: JSON.stringify(envelope),
                run_id: null,
            });
        });
    const evalSplit =
        options.evalSplit ??
        (async (
            lane: RatchetLane,
            split: EvalSplit,
            env?: Record<string, string>,
        ): Promise<RatchetEvalReport | null> => {
            try {
                const runEval = options.evalRunner ?? evalPipeline;
                const outcome = await runEval(['--split', split], {
                    projectRoot: lane.path,
                    ...(env !== undefined ? { env } : {}),
                });
                return toRatchetEvalReport(outcome.report, split);
            } catch {
                return null;
            }
        });

    type BaselinePair = { tuning: RatchetEvalReport | null; holdout: RatchetEvalReport | null };
    const getBaseline = async (cache: Map<string, BaselinePair>): Promise<BaselinePair> => {
        const headSha = runSync('git', ['rev-parse', 'HEAD'], options.projectRoot).stdout.trim() || 'HEAD';
        const cached = cache.get(headSha);
        if (cached !== undefined) return cached;
        if (
            options.evalRunner === undefined &&
            options.evalSplit === undefined &&
            options.spurConfig !== undefined &&
            options.spurConfig !== null &&
            typeof options.agentService.resolve === 'function'
        ) {
            const resolved = await options.agentService.resolve({ agent: 'coder' });
            const executorName = resolved.ok ? (resolved.executor ?? resolved.agent) : undefined;
            const executor =
                executorName !== undefined
                    ? options.spurConfig.agent?.executors?.find((entry) => entry.name === executorName)
                    : undefined;
            const evaluation = evaluateCapabilities(
                { fsRead: 'available', fsWrite: 'available', processSpawn: 'available' },
                executor,
            );
            if (!resolved.ok || !evaluation.ok) {
                const empty = { tuning: null, holdout: null };
                cache.set(headSha, empty);
                return empty;
            }
        }
        const liveLane = { path: options.projectRoot, branch: 'HEAD' };
        const tuning = await evalSplit(liveLane, 'tuning');
        const holdout = tuning === null ? null : await evalSplit(liveLane, 'holdout');
        const computed = { tuning, holdout };
        cache.set(headSha, computed);
        return computed;
    };

    const runTrial = async (
        proposal: RatchetProposal,
        baselineCache: Map<string, BaselinePair>,
    ): ReturnType<typeof runRatchetTrial> => {
        const db = await options.getDb();
        const evolution = evolutionFor(db);
        const currentCaps = caps();
        const wbs = `rsi-${proposal.id}`;
        const priorAttempts = (await new EvolutionTrialDao(db).listForProposal(proposal.id)).length;
        const tier = classifyAutonomyTier({ repoRoot: options.projectRoot, targetPath: proposal.targetPath }).tier;
        const eligible = tier === 1 || tier === 2;
        const baseline = eligible ? await getBaseline(baselineCache) : { tuning: null, holdout: null };

        // 1505 R5: measured spend evidence for THIS trial. Only the candidate-side splits run in the
        // lane are counted; the HEAD baseline is measured once per cycle outside the trial. A leg
        // with no priced records stays null, so a partial total can never read as a measurement.
        const spend = { evalUsd: 0, evalPriced: true, evalSeen: false, mutateUsd: null as number | null };
        const trackedEvalSplit = async (
            lane: RatchetLane,
            split: EvalSplit,
            env?: Record<string, string>,
        ): Promise<RatchetEvalReport | null> => {
            const report = await evalSplit(lane, split, env);
            const records = ((report?.raw as EvalReport | undefined)?.records ?? []).filter(
                (record) => record.split === split || record.split === null,
            );
            spend.evalSeen = true;
            if (records.length === 0) spend.evalPriced = false;
            for (const record of records) {
                if (record.tokenCost === null) spend.evalPriced = false;
                else spend.evalUsd += record.tokenCost;
            }
            return report;
        };

        const deps: RatchetDeps = {
            repoRoot: options.projectRoot,
            caps: currentCaps,
            lane: {
                open: async (attempt) => {
                    const lane = await lanes.open(wbs, attempt);
                    return { path: lane.path, branch: lane.branch };
                },
                retain: async (attempt, reason) => lanes.retain(wbs, attempt, reason),
                dispose: async (attempt, reason) => lanes.dispose(wbs, attempt, reason),
            },
            priorAttempts,
            lookupMemory: async (candidate) => {
                const memory = await evolution.lookupMemory({
                    findingKey: candidate.findingKey,
                    targetPath: candidate.targetPath,
                    now: now(),
                });
                return {
                    cooldownActive: memory.cooldownActive,
                    cooldownUntil: memory.cooldownUntil,
                    negativeHypotheses: memory.negativeTrials.map((trial) => trial.hypothesis),
                };
            },
            stageGitignoredTarget: async (lane, targetPath) => {
                const bytes = readTargetBytes(join(options.projectRoot, targetPath));
                if (bytes !== null) writeAtomic(lane.path, targetPath, bytes);
            },
            mutate: async (lane, candidate) => {
                const prompt = [
                    `Target: ${candidate.targetPath}`,
                    `Hypothesis: ${candidate.hypothesis}`,
                    'Make the smallest change that satisfies the hypothesis.',
                    'Touch only the declared target file, then stop.',
                ].join('\n');
                const result = await options.agentService.runTraced(prompt, { agent: 'coder', cwd: lane.path });
                // 1505 R5: only a provider-reported cost is measured spend; the absent case stays null.
                if (result.usage?.availability === 'measured' && typeof result.usage.costUsd === 'number') {
                    spend.mutateUsd = (spend.mutateUsd ?? 0) + result.usage.costUsd;
                }
                if (result.exitCode !== 0) {
                    throw new Error(`mutation agent exited ${result.exitCode}: ${result.message ?? 'agent failed'}`);
                }
            },
            changedPaths: async (lane) => {
                const tracked = await run('git', ['diff', '--name-only', 'HEAD'], lane.path);
                assertCommand('git', ['diff', '--name-only', 'HEAD'], tracked);
                const untracked = await run('git', ['ls-files', '--others', '--exclude-standard'], lane.path);
                assertCommand('git', ['ls-files', '--others', '--exclude-standard'], untracked);
                return [
                    ...new Set(
                        `${tracked.stdout}\n${untracked.stdout}`
                            .split(/\r?\n/)
                            .map((path) => path.trim())
                            .filter((path) => path !== ''),
                    ),
                ].sort();
            },
            commitLane: async (lane, message) => {
                const add = await run('git', ['add', '-A'], lane.path);
                assertCommand('git', ['add', '-A'], add);
                // Ephemeral trial lanes live outside the main checkout where repo-scoped hook tools
                // (e.g. proto-managed cog in .prototools) may be untrusted; keep hooks at PR/merge.
                const commit = await run('git', ['-c', 'core.hooksPath=/dev/null', 'commit', '-m', message], lane.path);
                assertCommand('git', ['commit', '-m', message], commit);
                const head = await run('git', ['rev-parse', 'HEAD'], lane.path);
                assertCommand('git', ['rev-parse', 'HEAD'], head);
                return head.stdout.trim();
            },
            replay: async (lane, candidate) => {
                if (candidate.targetSurface === 'workflow') {
                    const args = ['--no-logo', 'workflow', 'validate', candidate.targetPath, '--json'];
                    const result = await run('spur', args, lane.path);
                    if (result.exitCode !== 0) return { ok: false, rootCause: 'workflow-invalid' };
                }
                if (candidate.targetSurface === 'rule') {
                    const args = ['--no-logo', 'rule', 'validate', candidate.targetPath, '--json'];
                    const result = await run('spur', args, lane.path);
                    if (result.exitCode !== 0) return { ok: false, rootCause: 'rule-invalid' };
                }
                if (candidate.targetPath.startsWith('plugins/sp/')) {
                    const result = await run('bun', ['run', 'plugin-smoke'], lane.path);
                    if (result.exitCode !== 0) return { ok: false, rootCause: 'plugin-smoke-failed' };
                }
                const related = relatedTest(candidate.targetPath);
                if (related !== null && (await fs.exists(join(lane.path, related.existsPath)))) {
                    const result = await run('bun', ['test', related.testFile], join(lane.path, related.workspace));
                    if (result.exitCode !== 0) return { ok: false, rootCause: 'targeted-tests-failed' };
                }
                return { ok: true };
            },
            evalSplit: trackedEvalSplit,
            baseline,
            recordTrial: async (input) => {
                await evolution.recordTrial(input);
            },
            deliverTask: async ({ title, body }) => {
                const bodyPath = `.spur/evolution/receipts/task-${randomUUID()}.md`;
                writeAtomic(options.projectRoot, bodyPath, body);
                const createArgs = ['--no-logo', 'task', 'create', title, '--skip-ready', '--json'];
                const created = await run('spur', createArgs, options.projectRoot);
                assertCommand('spur', createArgs, created);
                const parsed = JSON.parse(created.stdout) as {
                    wbs?: string;
                    task?: { wbs?: string };
                    data?: { wbs?: string };
                };
                const taskWbs = parsed.wbs ?? parsed.task?.wbs ?? parsed.data?.wbs;
                if (taskWbs === undefined) throw new Error('task create returned no wbs');
                const updateArgs = [
                    '--no-logo',
                    'task',
                    'update',
                    taskWbs,
                    '--section',
                    'Background',
                    '--from-file',
                    bodyPath,
                    '--json',
                ];
                const updated = await run('spur', updateArgs, options.projectRoot);
                assertCommand('spur', updateArgs, updated);
                return { wbs: taskWbs };
            },
            openPullRequest: async ({ branch, title, body }) => {
                // Outward publish is reached only when evolution.rsi.tier2Pr is explicitly true.
                const pushArgs = ['push', 'origin', `${branch}:refs/heads/${branch}`];
                const pushed = await run('git', pushArgs, options.projectRoot);
                assertCommand('git', pushArgs, pushed);
                const prArgs = ['pr', 'create', '--title', title, '--body', body, '--head', branch];
                const opened = await run('gh', prArgs, options.projectRoot);
                assertCommand('gh', prArgs, opened);
                const url = opened.stdout.trim();
                if (url === '') throw new Error('gh pr create returned no URL');
                return { url };
            },
            isDirty: (relativePath) => {
                const result = runSync('git', ['status', '--porcelain', '--', relativePath], options.projectRoot);
                return result.exitCode !== 0 || result.stdout.trim() !== '';
            },
            runCmd: async (cwd, command, args) => run(command, args, cwd),
            // Partial agent-only accounting would undercount eval work; use 1494's conservative share.
            measureCostUsd: () => null,
            measureCostEvidence: () => {
                const evalUsd = spend.evalSeen && spend.evalPriced ? spend.evalUsd : null;
                const basis =
                    evalUsd !== null && spend.mutateUsd !== null
                        ? 'measured'
                        : evalUsd !== null || spend.mutateUsd !== null
                          ? 'partial'
                          : 'unavailable';
                return { basis, evalUsd, mutateUsd: spend.mutateUsd };
            },
            now,
        };
        if (proposal.targetSurface === 'skill') {
            deps.optimizeSkill = async (lane, candidate) => {
                const row = await new EvolutionProposalDao(db).findById(candidate.id);
                const sidecar =
                    row?.evidence_ref === null || row?.evidence_ref === undefined
                        ? null
                        : readJsonFile<{ excerpts?: unknown }>(join(options.projectRoot, row.evidence_ref));
                const excerpts = Array.isArray(sidecar?.excerpts)
                    ? sidecar.excerpts.filter((value): value is string => typeof value === 'string').slice(0, 3)
                    : [];
                const memory = await evolution.lookupMemory({
                    findingKey: candidate.findingKey,
                    targetPath: candidate.targetPath,
                    now: now(),
                    limit: 50,
                });
                const resolved = await options.agentService.resolve({ agent: 'coder' });
                const registryNames = (() => {
                    try {
                        return new ProjectRegistry().peek().projects.map((entry) => entry.name);
                    } catch {
                        return [];
                    }
                })();
                const baseCommit = runSync('git', ['rev-parse', 'HEAD'], options.projectRoot).stdout.trim() || 'HEAD';
                return optimizeSkill({
                    proposal: candidate,
                    lane,
                    signal: { excerpts },
                    memory: {
                        negativeHypotheses: memory.negativeTrials.map((trial) => trial.hypothesis),
                        // 1509 R4: prior successes for the same skill, newest first, prompt-bounded there.
                        positiveTrials: memory.positiveTrials.map((trial) => ({
                            hypothesis: trial.hypothesis,
                            measuredDeltaJson: trial.measured_delta_json,
                            targetPath: trial.target_path,
                        })),
                    },
                    executor: {
                        agent: resolved.ok ? resolved.agent : 'unknown',
                        canLoadPluginDir: resolved.ok && resolved.agent === 'claude',
                    },
                    baseline,
                    baseCommit,
                    registryNames,
                    homeDir: homedir(),
                    runAgent: async ({ cwd, prompt, candidate: candidateNumber }) => {
                        const result = await options.agentService.runTraced(
                            `${prompt}\nCandidate: ${candidateNumber}`,
                            { agent: 'coder', cwd },
                        );
                        return { exitCode: result.exitCode };
                    },
                    runEval: async (req) => evalSplit(req.lane, req.split, req.env),
                    runCmd: async (cwd, command, args) => run(command, args, cwd),
                });
            };
        }
        return runRatchetTrial(proposal, deps);
    };

    return {
        getDb: options.getDb,
        caps,
        loopService: () => {
            const baselineCache = new Map<string, BaselinePair>();
            // 1505 R4: one queued-proposal snapshot per cycle, partitioned into Tier 1-2 candidates
            // and Tier-3 exclusions, so the cycle record can name what the autonomy table held back.
            let queueSnapshot: Promise<{ candidates: RatchetProposal[]; excludedTier3: string[] }> | null = null;
            const snapshotQueue = async (): Promise<{
                candidates: RatchetProposal[];
                excludedTier3: string[];
            }> => {
                queueSnapshot ??= (async () => {
                    const rows = await evolutionFor(await options.getDb()).listProposals({
                        statuses: ['queued'],
                        limit: 100,
                    });
                    const candidates: Array<{ proposal: RatchetProposal; createdAt: string; id: string }> = [];
                    const excludedTier3: string[] = [];
                    for (const row of rows) {
                        const tier = classifyAutonomyTier({
                            repoRoot: options.projectRoot,
                            targetPath: row.target_path,
                        }).tier;
                        if (tier === 3) excludedTier3.push(row.id);
                        else if (tier !== 0) {
                            candidates.push({ proposal: toProposal(row), createdAt: row.created_at, id: row.id });
                        }
                    }
                    candidates.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
                    return { candidates: candidates.map((entry) => entry.proposal), excludedTier3 };
                })();
                return queueSnapshot;
            };
            return new RsiLoopService({
                projectRoot: options.projectRoot,
                candidates: async () => (await snapshotQueue()).candidates,
                excludedTier3: async () => (await snapshotQueue()).excludedTier3,
                isSuppressed: async (proposal) => {
                    const memory = await evolutionFor(await options.getDb()).lookupMemory({
                        findingKey: proposal.findingKey,
                        targetPath: proposal.targetPath,
                        now: now(),
                    });
                    const hypothesis = normalizeHypothesis(proposal.hypothesis);
                    return (
                        memory.cooldownActive ||
                        memory.negativeTrials.some(
                            (trial) =>
                                trial.outcome === 'rejected' && normalizeHypothesis(trial.hypothesis) === hypothesis,
                        )
                    );
                },
                runTrial: (proposal) => runTrial(proposal, baselineCache),
                now,
            });
        },
        settleCanaries: async () => {
            const db = await options.getDb();
            const evolution = evolutionFor(db);
            return createCanarySettlement({
                db,
                projectRoot: options.projectRoot,
                nowIso: now().toISOString(),
                cooldownHours: caps().cooldownHours,
                recordTrial: async (input) => {
                    await evolution.recordTrial(input);
                },
                emit,
            })();
        },
        crossProjectEnabled: () => options.spurConfig?.evolution?.rsi.crossProject ?? false,
        ingestCrossProject: async () => {
            const result = await aggregateCrossProjectSignals({ sourceRepoRoot: options.projectRoot });
            for (const signal of result.signals) {
                writeJsonFile(
                    join(options.projectRoot, '.spur', 'evolution', 'signals', `${signal.signatureKey}.json`),
                    signal,
                );
            }
            const proposals = toUpstreamProposals(result.signals);
            if (proposals.length === 0) return { ingested: 0 };
            const ingested = await evolutionFor(await options.getDb()).ingestProposals(proposals);
            return { ingested: ingested.inserted.length + ingested.updated.length };
        },
        repoRoot: options.projectRoot,
    };
}
