import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { removeEnvVar, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import {
    applyCliMigrations,
    createMigratedDb,
    EvolutionProposalDao,
    EvolutionTrialDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import {
    NodeProcessExecutor,
    NodeSyncProcessExecutor,
    type ProcessExecutor,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import { stringify as stringifyYaml } from 'yaml';
import { createEvolutionActionsDeps } from '../../src/evolution/production-deps';
import { capture, listWatches, openWatch, writeAtomic } from '../../src/evolution/snapshot';
import type { AgentService } from '../../src/services/agent-service';
import { EvolutionService } from '../../src/services/evolution-service';
import type { EvolutionActionsDeps } from '../../src/workflow/actions/evolution';
import { EvolutionCrossProjectIngestActionRunner } from '../../src/workflow/actions/evolution';
import type { EvalOutcome, EvalReport } from '../../src/workflow/pipeline-eval';

const TARGET = '.spur/context/learnings.md';
const NOW = new Date('2026-11-29T00:00:00.000Z');
const rp = (...parts: readonly string[]): string => parts.join('/');

function git(cwd: string, ...args: string[]): void {
    const result = new NodeSyncProcessExecutor().runSync({ command: 'git', args, cwd });
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function repo(files: Record<string, string>): { root: string; laneRoot: string } {
    const root = mkdtempSync(join(tmpdir(), 'rsi-production-branches-'));
    for (const [path, bytes] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), bytes);
    }
    git(root, 'init', '-q');
    git(root, 'config', 'user.name', 'RSI Test');
    git(root, 'config', 'user.email', 'rsi@example.invalid');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'init');
    return { root, laneRoot: join(dirname(root), `${basename(root)}.spur-lanes`) };
}

async function migrated(): Promise<{ db: DbAdapter; evolution: EvolutionService }> {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    return {
        db,
        evolution: new EvolutionService({ proposals: new EvolutionProposalDao(db), trials: new EvolutionTrialDao(db) }),
    };
}

function proposal(id: string, targetPath: string, targetSurface = 'code') {
    return {
        source: 'history-anatomy' as const,
        findingKey: `finding:${id}`,
        targetSurface,
        targetPath,
        autonomyTier: 2 as const,
        hypothesis: `improve ${id}`,
        expectedDelta: { p50WallClockMs: -0.2 },
    };
}

async function ingest(evolution: EvolutionService, inputs: readonly ReturnType<typeof proposal>[]): Promise<string[]> {
    const ids: string[] = [];
    for (const [index, input] of inputs.entries()) {
        const result = await evolution.ingestProposals([input], { now: new Date(NOW.getTime() + index * 1000) });
        const id = result.inserted[0]?.id;
        if (id === undefined) throw new Error('ingest returned no proposal id');
        ids.push(id);
    }
    return ids;
}

function agent(bytes = 'candidate\n'): AgentService {
    return {
        runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
            const target = String(_prompt?.split('\n')[0]?.replace('Target: ', '') ?? TARGET);
            writeAtomic(String(flags.cwd), target, bytes);
            return { exitCode: 0, stdout: '' };
        },
    } as unknown as AgentService;
}

function evalSplit(lane: { path: string }, split: 'tuning' | 'holdout') {
    return Promise.resolve({
        metrics: {
            verifiedWithoutCorrectionRate: 0.8,
            p50WallClockMs: lane.path.includes('.spur-lanes') ? 800 : 1000,
            p50TokenCostUsd: 1,
            agentRunCount: 3,
        },
        raw: { lane: lane.path, split },
    });
}

function runCycle(deps: EvolutionActionsDeps, runId: string) {
    if (deps.loopService === undefined || deps.caps === undefined) throw new Error('evolution is unconfigured');
    return deps.loopService().runCycle({ runId, caps: deps.caps() });
}

function executor(
    real: NodeProcessExecutor,
    respond?: (command: string | undefined, args: readonly string[]) => Partial<ProcessResult> | undefined,
): ProcessExecutor {
    const wrapped = Object.create(real) as ProcessExecutor;
    wrapped.run = async (input: Parameters<ProcessExecutor['run']>[0]) => {
        const custom = respond?.(input.command, input.args ?? []);
        if (custom !== undefined) {
            return Object.assign(
                { command: '', args: [], durationMs: 0, exitCode: null, stdout: '', stderr: '' },
                custom,
            );
        }
        return real.run(input);
    };
    return wrapped;
}

function evalOutcome(report: EvalReport): EvalOutcome {
    return { report, reportPath: '/tmp/report.json', lines: [], keptWorktrees: [] };
}

function report(): EvalReport {
    const record = (split: 'tuning' | 'holdout' | null, wallClockMs: number, tokenCost: number | null) => ({
        wbs: '1',
        pipeline: 'task-pipeline',
        verdict: 'PASS',
        split,
        gateOutcomes: [],
        artifactsWritten: [],
        tokenCost,
        wallClockMs,
        exitCode: 0,
    });
    return {
        label: 'test',
        generatedAt: NOW.toISOString(),
        runCount: 1,
        singleRun: true,
        pipelines: ['task-pipeline'],
        records: [record('tuning', 1000, 1), record('holdout', 800, null), record(null, 600, 0.5)],
        variance: null,
        tuningPassRate: 1,
        holdoutPassRate: 1,
        promotionBarProposal: 'retired',
        modelQueries: {},
        breakdown: {},
    } as EvalReport;
}

async function seedRuleFailure(root: string, runId: string): Promise<void> {
    const db = await createMigratedDb({ url: join(root, '.spur', 'spur.db') });
    try {
        await db.run(
            `INSERT INTO rule_runs (id, preset, source_kind, status, rule_count, finding_count, fix_count, applied_fix_count, fix_mode, dry_run, started_at, created_at, updated_at, metadata_json)
             VALUES (?, 'strict', 'cli', 'failed', 1, 0, 0, 0, 'off', 0, ?, ?, ?, '{}')`,
            runId,
            '2026-11-28T12:00:00.000Z',
            '2026-11-28T12:00:00.000Z',
            '2026-11-28T12:00:00.000Z',
        );
        await db.run(
            `INSERT INTO rule_eval_runs (id, run_id, rule_id, severity, evaluator, status, finding_count, fix_count, error, started_at, completed_at, created_at, updated_at)
             VALUES (?, ?, 'no-direct-process-spawn', 'error', 'forbidden-import', 'failed', 0, 0, 'fixture failure', ?, ?, ?, ?)`,
            `eval-${runId}`,
            runId,
            '2026-11-28T12:00:00.000Z',
            '2026-11-28T12:00:00.000Z',
            '2026-11-28T12:00:00.000Z',
            '2026-11-28T12:00:00.000Z',
        );
    } finally {
        await db.close();
    }
}

async function seedSkillProposal(root: string, id: string): Promise<void> {
    const db = await createMigratedDb({ url: join(root, '.spur', 'spur.db') });
    try {
        await new EvolutionProposalDao(db).insert({
            id: `evp-${id}`,
            source: 'history-anatomy',
            finding_key: 'cross-skill',
            target_surface: 'skill',
            target_path: 'plugins/sp/skills/code-implementation/SKILL.md',
            autonomy_tier: 2,
            hypothesis: 'make a minimal task-agnostic improvement',
            expected_delta_json: '{}',
            status: 'queued',
            created_at: '2026-11-28T12:00:00.000Z',
            updated_at: '2026-11-28T12:00:00.000Z',
        });
    } finally {
        await db.close();
    }
}

describe('RSI production dependency branches', () => {
    test('default eval mapping succeeds and eval failure becomes baseline-eval-missing', async () => {
        const { root, laneRoot } = repo({ [TARGET]: 'original\n' });
        const { db, evolution } = await migrated();
        try {
            const [id] = await ingest(evolution, [proposal('eval-map', TARGET)]);
            const calls: { split: string | undefined; root: string }[] = [];
            let failBaseline = false;
            const evalRunner = async (args: string[], options: { projectRoot: string }): Promise<EvalOutcome> => {
                const split = args[1];
                calls.push({ split, root: options.projectRoot });
                if (failBaseline && options.projectRoot === root) throw new Error('baseline eval unavailable');
                return evalOutcome(report());
            };
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: agent(),
                evalRunner,
            });
            const summary = await runCycle(deps, 'eval-map');
            expect(summary.trials[0]).toMatchObject({ outcome: 'rejected', rootCause: 'pareto-not-better' });
            expect(calls.map((call) => call.split)).toEqual(['tuning', 'holdout', 'tuning', 'holdout']);
            expect(calls.every((call) => call.root === root || call.root.includes('.spur-lanes'))).toBe(true);
            expect(id).toBeTruthy();

            failBaseline = true;
            await ingest(evolution, [proposal('eval-error', TARGET)]);
            const failed = await runCycle(deps, 'eval-error');
            expect(failed.trials[0]).toMatchObject({ outcome: 'error', rootCause: 'baseline-eval-missing' });
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('replay failures keep their workflow, rule, plugin and targeted-test classifications', async () => {
        const workflowYaml = stringifyYaml({
            name: 'x',
            kind: 'state-machine',
            initialState: 'start',
            terminalStates: ['done'],
            states: [{ id: 'start' }, { id: 'done' }],
            transitions: [{ from: 'start', to: 'done' }],
        });
        const { root, laneRoot } = repo({
            [rp('config', 'workflows', 'x.yaml')]: workflowYaml,
            [rp('config', 'rules', 'x.yaml')]: 'id: x\n',
            'plugins/sp/skills/x/SKILL.md': '# x\n',
            'packages/app/src/foo.ts': 'export const x = 1;\n',
            'packages/app/tests/foo.test.ts': "import { test } from 'bun:test';\ntest('x', () => {});\n",
        });
        const { db, evolution } = await migrated();
        const real = new NodeProcessExecutor();
        try {
            await ingest(evolution, [
                proposal('workflow', rp('config', 'workflows', 'x.yaml'), 'workflow'),
                proposal('rule', rp('config', 'rules', 'x.yaml'), 'rule'),
                proposal('plugin', 'plugins/sp/skills/x/SKILL.md'),
                proposal('targeted', 'packages/app/src/foo.ts'),
            ]);
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: agent(),
                evalSplit,
                processExecutor: executor(real, (command) => {
                    if (command === 'spur' || command === 'bun') return { exitCode: 1, stdout: '', stderr: 'forced' };
                    return undefined;
                }),
                spurConfig: spurConfigSchema.parse({ evolution: { rsi: { maxTrialsPerCycle: 4 } } }),
            });
            const summary = await runCycle(deps, 'replay-failures');
            expect(summary.trials.map((trial) => trial.rootCause)).toEqual([
                'workflow-invalid',
                'rule-invalid',
                'plugin-smoke-failed',
                'targeted-tests-failed',
            ]);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('Tier-2 task and PR delivery covers success, empty URL and missing WBS', async () => {
        const workflowYaml = stringifyYaml({
            name: 'x',
            kind: 'state-machine',
            initialState: 'start',
            terminalStates: ['done'],
            states: [{ id: 'start' }, { id: 'done' }],
            transitions: [{ from: 'start', to: 'done' }],
        });
        const { root, laneRoot } = repo({ [rp('config', 'workflows', 'x.yaml')]: workflowYaml });
        const { db, evolution } = await migrated();
        const real = new NodeProcessExecutor();
        try {
            const ids = await ingest(evolution, [
                proposal('pr-success', rp('config', 'workflows', 'x.yaml'), 'workflow'),
                proposal('pr-empty', rp('config', 'workflows', 'x.yaml'), 'workflow'),
                proposal('task-missing', rp('config', 'workflows', 'x.yaml'), 'workflow'),
            ]);
            let taskCreates = 0;
            let ghCreates = 0;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: agent(),
                evalSplit,
                processExecutor: executor(real, (command, args) => {
                    if (command === 'spur' && args.includes('create') && args.includes('task')) {
                        taskCreates += 1;
                        if (taskCreates === 3) return { exitCode: 0, stdout: '{}\n', stderr: '' };
                        return { exitCode: 0, stdout: '{"wbs":"0001"}\n', stderr: '' };
                    }
                    if (command === 'spur' && args.includes('validate'))
                        return { exitCode: 0, stdout: '{}', stderr: '' };
                    if (command === 'spur') return { exitCode: 0, stdout: '{}', stderr: '' };
                    if (command === 'gh') {
                        ghCreates += 1;
                        return ghCreates === 1
                            ? { exitCode: 0, stdout: 'https://example.invalid/pr/1\n', stderr: '' }
                            : { exitCode: 0, stdout: '\n', stderr: '' };
                    }
                    if (command === 'git' && args[0] === 'push') return { exitCode: 0, stdout: '', stderr: '' };
                    return undefined;
                }),
                spurConfig: spurConfigSchema.parse({ evolution: { rsi: { tier2Pr: true, crossProject: true } } }),
            });
            const summary = await runCycle(deps, 'tier2-delivery');
            expect(summary.trials.map((trial) => trial.outcome)).toEqual(['pr-opened', 'pr-opened', 'error']);
            const [success, empty, missing] = await Promise.all(
                ids.map(async (id) => (await new EvolutionTrialDao(db).listForProposal(id))[0]),
            );
            if (success === undefined || empty === undefined || missing === undefined) {
                throw new Error('expected one trial row per proposal');
            }
            expect(JSON.parse(success?.measured_delta_json ?? '{}')).toMatchObject({
                prUrl: 'https://example.invalid/pr/1',
            });
            expect(JSON.parse(empty?.measured_delta_json ?? '{}').prError).toContain('returned no URL');
            expect(missing?.negative_root_cause).toBe('trial-threw');
            expect(deps.crossProjectEnabled?.()).toBe(true);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('cross-project ingest publishes through the real gate with an allowlisted PR', async () => {
        const target = 'plugins/sp/skills/code-implementation/SKILL.md';
        const { root, laneRoot } = repo({
            'package.json': '{"name":"@gobing-ai/spur"}\n',
            [rp('config', 'rules', 'strict', 'runtime-boundaries.yaml')]:
                'rules:\n  - id: no-direct-process-spawn\n    severity: error\n',
            [target]: '# Original skill\n',
        });
        const alpha = mkdtempSync(join(tmpdir(), 'spur-cross-alpha-'));
        mkdirSync(join(alpha, '.spur'), { recursive: true });
        const beta = mkdtempSync(join(tmpdir(), 'spur-cross-beta-'));
        mkdirSync(join(beta, '.spur'), { recursive: true });
        await Promise.all([seedSkillProposal(alpha, 'alpha'), seedSkillProposal(beta, 'beta')]);
        const registryFile = join(root, '.spur', 'projects.json');
        mkdirSync(join(root, '.spur'), { recursive: true });
        writeFileSync(
            registryFile,
            JSON.stringify({
                schema_version: 1,
                projects: [
                    { name: 'alpha', path: alpha, host: 'localhost', port: 0 },
                    { name: 'beta', path: beta, host: 'localhost', port: 0 },
                ],
            }),
        );
        setEnvVar('SPUR_PROJECTS_FILE', registryFile);
        const { db } = await migrated();
        const real = new NodeProcessExecutor();
        const deliveredBodies: string[] = [];
        const commands: string[] = [];
        try {
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: {
                    resolve: async () => ({ ok: true, agent: 'claude' }),
                    runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                        writeAtomic(String(flags.cwd), target, '# Minimal improvement\n');
                        return { exitCode: 0, stdout: '' };
                    },
                } as unknown as AgentService,
                evalSplit,
                processExecutor: executor(real, (command, args) => {
                    commands.push([command, ...args].join(' '));
                    if (command === 'bun' && args[0] === 'test') return { exitCode: 0, stdout: '', stderr: '' };
                    if (command === 'bun' && args[0] === 'run' && args[1] === 'plugin-smoke') {
                        return { exitCode: 0, stdout: '', stderr: '' };
                    }
                    if (command === 'spur' && args.includes('update') && args.includes('--from-file')) {
                        const bodyPath = args[args.indexOf('--from-file') + 1];
                        if (bodyPath !== undefined) deliveredBodies.push(readFileSync(join(root, bodyPath), 'utf-8'));
                        return { exitCode: 0, stdout: '{}', stderr: '' };
                    }
                    if (command === 'spur' && args.includes('create') && args.includes('task')) {
                        return { exitCode: 0, stdout: '{"wbs":"0001"}\n', stderr: '' };
                    }
                    if (command === 'spur') return { exitCode: 0, stdout: '{}', stderr: '' };
                    if (command === 'gh')
                        return { exitCode: 0, stdout: 'https://example.invalid/pr/cross\n', stderr: '' };
                    if (command === 'git' && args[0] === 'push') return { exitCode: 0, stdout: '', stderr: '' };
                    return undefined;
                }),
                spurConfig: spurConfigSchema.parse({ evolution: { rsi: { crossProject: true, tier2Pr: true } } }),
            });
            expect(await deps.ingestCrossProject?.()).toEqual({ ingested: 1 });
            const summary = await runCycle(deps, 'cross-project-winner');
            expect(summary.trials[0]?.outcome).toBe('pr-opened');
            expect(summary.trials[0]?.outcome).toBe('pr-opened');
            expect(summary.trials[0]?.outcome).toBe('pr-opened');
            expect(deliveredBodies).toHaveLength(1);
            expect(deliveredBodies[0]).toContain('Cross-Project RSI Candidate');
            expect(deliveredBodies[0]).toContain('Pareto Evaluation');
            expect(deliveredBodies[0]).not.toContain(alpha);
            expect(deliveredBodies[0]).not.toContain(beta);
            const forbidden = commands.filter((line) =>
                line.split(/\s+/).some((token) => token === 'merge' || token === '--auto'),
            );
            expect(forbidden).toEqual([]);
            expect(commands.some((line) => line.startsWith('git push') && line.includes('refs/heads/rsi/gepa-'))).toBe(
                true,
            );
        } finally {
            removeEnvVar('SPUR_PROJECTS_FILE');
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('single-project signals do not reach the upstream PR factory', async () => {
        const target = 'plugins/sp/skills/code-implementation/SKILL.md';
        const { root, laneRoot } = repo({
            'package.json': '{"name":"@gobing-ai/spur"}\n',
            [rp('config', 'rules', 'strict', 'runtime-boundaries.yaml')]: 'rules: []\n',
            [target]: '# Original skill\n',
        });
        const alpha = mkdtempSync(join(tmpdir(), 'spur-single-alpha-'));
        mkdirSync(join(alpha, '.spur'), { recursive: true });
        await seedRuleFailure(alpha, 'run-single');
        const registryFile = join(root, '.spur', 'projects.json');
        mkdirSync(join(root, '.spur'), { recursive: true });
        writeFileSync(
            registryFile,
            JSON.stringify({
                schema_version: 1,
                projects: [{ name: 'alpha', path: alpha, host: 'localhost', port: 0 }],
            }),
        );
        setEnvVar('SPUR_PROJECTS_FILE', registryFile);
        const { db } = await migrated();
        try {
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
                evalSplit,
                spurConfig: spurConfigSchema.parse({ evolution: { rsi: { crossProject: true, tier2Pr: true } } }),
            });
            expect(await deps.ingestCrossProject?.()).toEqual({ ingested: 0 });
            expect(
                await new EvolutionCrossProjectIngestActionRunner({ crossProjectEnabled: () => false }).execute(),
            ).toMatchObject({
                ok: true,
                data: { ingested: 0, skipped: 'cross-project-disabled' },
            });
            const summary = await runCycle(deps, 'single-project');
            expect(summary.trials).toEqual([]);
        } finally {
            removeEnvVar('SPUR_PROJECTS_FILE');
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('skill targets use GEPA with the lane plugin override and fail closed when unsupported', async () => {
        const target = 'plugins/sp/skills/code-implementation/SKILL.md';
        const { root, laneRoot } = repo({ [target]: '# Original skill\n' });
        const { db, evolution } = await migrated();
        const real = new NodeProcessExecutor();
        const evalRequests: { split: string; env?: Record<string, string> }[] = [];
        let agentName = 'claude';
        try {
            await ingest(evolution, [proposal('skill-gepa', target, 'skill')]);
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: {
                    resolve: async () => ({ ok: true, agent: agentName }),
                    runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                        writeAtomic(String(flags.cwd), target, '# Minimal improvement\n');
                        return { exitCode: 0, stdout: '' };
                    },
                } as unknown as AgentService,
                evalSplit: async (lane, split, env) => {
                    evalRequests.push({ split, env });
                    return evalSplit(lane, split);
                },
                processExecutor: executor(real, (command, args) => {
                    if (command === 'bun' && args[0] === 'test') return { exitCode: 0, stdout: '', stderr: '' };
                    if (command === 'bun' && args[0] === 'run' && args[1] === 'plugin-smoke') {
                        return { exitCode: 0, stdout: '', stderr: '' };
                    }
                    if (command === 'spur' && args.includes('create') && args.includes('task')) {
                        return { exitCode: 0, stdout: '{"wbs":"0001"}\n', stderr: '' };
                    }
                    if (command === 'spur') return { exitCode: 0, stdout: '{}', stderr: '' };
                    return undefined;
                }),
            });
            const summary = await runCycle(deps, 'skill-gepa');
            expect(summary.trials[0]?.outcome).toBe('pr-opened');
            const candidateRequests = evalRequests.filter((req) => req.env !== undefined);
            expect(candidateRequests).toHaveLength(3);
            expect(candidateRequests.map((req) => req.split)).toEqual(['tuning', 'tuning', 'holdout']);
            expect(candidateRequests.map((req) => req.env?.SPUR_EVAL_PLUGIN_DIR)).toEqual([
                expect.stringContaining('.spur-lanes'),
                expect.stringContaining('.spur-lanes'),
                expect.stringContaining('.spur-lanes'),
            ]);
            expect(
                candidateRequests.every((req) => (req.env?.SPUR_EVAL_PLUGIN_DIR ?? '').endsWith('/plugins/sp')),
            ).toBe(true);

            agentName = 'codex';
            await ingest(evolution, [proposal('skill-unsupported', target, 'skill')]);
            const unsupported = await runCycle(deps, 'skill-unsupported');
            expect(unsupported.trials[0]).toMatchObject({ outcome: 'error', rootCause: 'skill-eval-unsupported' });
            expect(evalRequests.filter((req) => req.env !== undefined)).toHaveLength(3);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('mutation failure is contained and settlement writes a real promoted event', async () => {
        const { root, laneRoot } = repo({ [TARGET]: 'original\n' });
        const { db, evolution } = await migrated();
        try {
            const [id] = await ingest(evolution, [proposal('agent-fails', TARGET)]);
            if (id === undefined) throw new Error('ingest returned no proposal id');
            const failingAgent = {
                runTraced: async () => ({ exitCode: 3, stdout: '', message: 'forced agent failure' }),
            } as unknown as AgentService;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService: failingAgent,
                evalSplit,
                now: () => NOW,
            });
            const summary = await runCycle(deps, 'agent-failure');
            expect(summary.trials[0]).toMatchObject({ outcome: 'error', rootCause: 'trial-threw' });

            capture({ projectRoot: root, trialId: id, proposalId: id, targetPath: TARGET });
            writeAtomic(root, TARGET, 'promoted\n');
            openWatch(root, id, {
                proposalId: id,
                trialId: id,
                targetPath: TARGET,
                baselineMetrics: {},
                windowRuns: 5,
                windowExpiresAt: '2026-11-28T00:00:00.000Z',
                promotedAt: '2026-11-27T00:00:00.000Z',
            });
            const outcomes = await deps.settleCanaries?.();
            expect(outcomes?.[0]?.record).toMatchObject({ settlement: 'promoted', inconclusive: true });
            expect(listWatches(root)).toHaveLength(1);
            expect((await evolution.listProposals({ statuses: ['promoted'] })).map((row) => row.id)).toEqual([id]);
            expect(await new SystemEventDao(db).query({ name: 'evolution.promoted', limit: 1 })).toHaveLength(1);
            expect(readFileSync(join(root, TARGET), 'utf-8')).toBe('promoted\n');
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });
});
