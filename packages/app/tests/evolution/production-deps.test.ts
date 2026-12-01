import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao } from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import { createEvolutionActionsDeps } from '../../src/evolution/production-deps';
import { listWatches, writeAtomic } from '../../src/evolution/snapshot';
import type { AgentService } from '../../src/services/agent-service';
import { EvolutionService } from '../../src/services/evolution-service';

/** Real Git/DAO/worktree composition; only model and eval boundaries are substituted. */
const TARGET = '.spur/context/learnings.md';
const NOW = new Date('2026-11-29T00:00:00.000Z');

function git(cwd: string, ...args: string[]): void {
    const result = new NodeSyncProcessExecutor().runSync({ command: 'git', args, cwd });
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

async function migratedDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

describe('RSI production composition (I623 1496)', () => {
    test('runs a real Tier-1 trial through the loop and leaves the proposal evaluating', async () => {
        const root = mkdtempSync(join(tmpdir(), 'rsi-production-'));
        const laneRoot = join(dirname(root), `${basename(root)}.spur-lanes`);
        const db = await migratedDb();
        try {
            mkdirSync(join(root, '.spur', 'context'), { recursive: true });
            writeFileSync(join(root, 'package.json'), '{"name":"@gobing-ai/spur"}\n');
            writeFileSync(join(root, TARGET), 'original\n');
            git(root, 'init', '-q');
            git(root, 'config', 'user.name', 'RSI Test');
            git(root, 'config', 'user.email', 'rsi@example.invalid');
            git(root, 'add', '-A');
            git(root, 'commit', '-qm', 'init');

            const evolution = new EvolutionService({
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
            });
            const ingested = await evolution.ingestProposals(
                [
                    {
                        source: 'history-anatomy',
                        findingKey: 'production:e2e',
                        targetSurface: 'code',
                        targetPath: TARGET,
                        autonomyTier: 1,
                        hypothesis: 'make one bounded local improvement',
                        expectedDelta: { p50WallClockMs: -0.2 },
                    },
                ],
                { now: NOW },
            );

            const proposalId = ingested.inserted[0]?.id;
            if (proposalId === undefined) throw new Error('proposal ingest returned no id');

            const agentService = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    writeAtomic(String(flags.cwd), TARGET, 'candidate\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService,
                now: () => NOW,
                evalSplit: async (lane, split) => ({
                    metrics: {
                        verifiedWithoutCorrectionRate: 0.8,
                        p50WallClockMs: lane.path === root ? 1000 : 800,
                        p50TokenCostUsd: 1,
                        agentRunCount: 3,
                    },
                    raw: { lane: lane.path, split },
                }),
            });

            if (deps.loopService === undefined || deps.caps === undefined) {
                throw new Error('production evolution stack was not configured');
            }
            const caps = deps.caps();
            expect(caps).toMatchObject({
                maxTrialsPerCycle: 3,
                maxCostUsdPerCycle: 2,
                maxWallClockMsPerCycle: 1_200_000,
                cooldownHours: 72,
            });
            const summary = await deps.loopService().runCycle({ runId: 'production-e2e', caps });
            expect(summary?.trials).toHaveLength(1);
            expect(summary?.trials[0]).toMatchObject({ outcome: 'promoted', costUsd: 2 / 3 });
            expect(summary?.remaining).toEqual([]);
            expect(readFileSync(join(root, TARGET), 'utf-8')).toBe('candidate\n');
            expect(listWatches(root)).toHaveLength(1);
            expect((await evolution.listProposals({ statuses: ['evaluating'] })).map((row) => row.id)).toEqual([
                proposalId,
            ]);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('names tier-3 exclusions on the cycle from the same queue snapshot (1505 R4)', async () => {
        const root = mkdtempSync(join(tmpdir(), 'rsi-prod-tier3-'));
        const laneRoot = join(dirname(root), `${basename(root)}.spur-lanes`);
        const db = await migratedDb();
        try {
            mkdirSync(join(root, '.spur', 'context'), { recursive: true });
            writeFileSync(join(root, 'package.json'), '{"name":"@gobing-ai/spur"}\n');
            writeFileSync(join(root, TARGET), 'original\n');
            git(root, 'init', '-q');
            git(root, 'config', 'user.name', 'RSI Test');
            git(root, 'config', 'user.email', 'rsi@example.invalid');
            git(root, 'add', '-A');
            git(root, 'commit', '-qm', 'init');

            const evolution = new EvolutionService({
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
            });
            const tier3Path = 'packages/config/config.global.yaml';
            const ingested = await evolution.ingestProposals(
                [
                    {
                        source: 'history-anatomy',
                        findingKey: 'production:tier3',
                        targetSurface: 'code',
                        targetPath: tier3Path,
                        autonomyTier: 3,
                        hypothesis: 'protected surface',
                        expectedDelta: { p50WallClockMs: -0.1 },
                    },
                    {
                        source: 'history-anatomy',
                        findingKey: 'production:tier1',
                        targetSurface: 'code',
                        targetPath: TARGET,
                        autonomyTier: 1,
                        hypothesis: 'make one bounded local improvement',
                        expectedDelta: { p50WallClockMs: -0.2 },
                    },
                ],
                { now: NOW },
            );
            const ids = ingested.inserted.map((row) => row.id);
            const [tier3Id, tier1Id] = ids;
            if (tier3Id === undefined || tier1Id === undefined) throw new Error('proposal ingest returned no ids');

            const agentService = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    writeAtomic(String(flags.cwd), TARGET, 'candidate\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService,
                now: () => NOW,
                evalSplit: async (lane, split) => ({
                    metrics: {
                        verifiedWithoutCorrectionRate: 0.8,
                        p50WallClockMs: lane.path === root ? 1000 : 800,
                        p50TokenCostUsd: 1,
                        agentRunCount: 3,
                    },
                    raw: { lane: lane.path, split },
                }),
            });
            if (deps.loopService === undefined || deps.caps === undefined) {
                throw new Error('production evolution stack was not configured');
            }
            const summary = await deps.loopService().runCycle({ runId: 'production-tier3', caps: deps.caps() });
            // Named on the record, and never trialled: the tier-3 path cannot reach a lane.
            expect(summary?.excludedTier3).toEqual([tier3Id]);
            expect(summary?.trials.map((trial) => trial.proposalId)).toEqual([tier1Id]);
            expect(summary?.remaining).toEqual([]);
            const record = JSON.parse(
                readFileSync(join(root, '.spur', 'evolution', 'cycles', 'production-tier3.json'), 'utf-8'),
            ) as { excludedTier3: string[] };
            expect(record.excludedTier3).toEqual([tier3Id]);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('uses conventional commit prefix, bypasses repo hooks in trial lanes, and caches HEAD baseline across trials', async () => {
        const root = mkdtempSync(join(tmpdir(), 'rsi-prod-cache-'));
        const laneRoot = join(dirname(root), `${basename(root)}.spur-lanes`);
        const db = await migratedDb();
        try {
            mkdirSync(join(root, '.spur', 'context'), { recursive: true });
            mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
            writeFileSync(join(root, 'package.json'), '{"name":"@gobing-ai/spur"}\n');
            writeFileSync(join(root, TARGET), 'original\n');
            git(root, 'init', '-q');
            git(root, 'config', 'user.name', 'RSI Test');
            git(root, 'config', 'user.email', 'rsi@example.invalid');
            git(root, 'add', '-A');
            git(root, 'commit', '-qm', 'init');
            // Install a failing commit-msg hook to simulate untrusted proto/cog in worktree lanes.
            writeFileSync(join(root, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

            const evolution = new EvolutionService({
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
            });
            await evolution.ingestProposals(
                [
                    {
                        source: 'history-anatomy',
                        findingKey: 'cache:trial-1',
                        targetSurface: 'code',
                        targetPath: TARGET,
                        autonomyTier: 1,
                        hypothesis: 'first hypothesis',
                        expectedDelta: { p50WallClockMs: -0.1 },
                    },
                    {
                        source: 'history-anatomy',
                        findingKey: 'cache:trial-2',
                        targetSurface: 'code',
                        targetPath: '.spur/context/pitfalls.md',
                        autonomyTier: 1,
                        hypothesis: 'second hypothesis',
                        expectedDelta: { p50WallClockMs: -0.1 },
                    },
                ],
                { now: NOW },
            );

            let baselineCalls = 0;
            const committedMessages: string[] = [];
            const agentService = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    const cwd = String(flags.cwd);
                    const target = _prompt?.includes('pitfalls.md') ? '.spur/context/pitfalls.md' : TARGET;
                    writeAtomic(cwd, target, 'candidate\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService,
                now: () => NOW,
                evalSplit: async (lane, split) => {
                    if (lane.path === root) {
                        baselineCalls += 1;
                    } else {
                        const log = new NodeSyncProcessExecutor().runSync({
                            command: 'git',
                            args: ['log', '-1', '--pretty=%s'],
                            cwd: lane.path,
                        });
                        if (split === 'tuning') committedMessages.push(log.stdout.trim());
                    }
                    return {
                        metrics: {
                            verifiedWithoutCorrectionRate: 0.8,
                            p50WallClockMs: lane.path === root ? 1000 : 800,
                            p50TokenCostUsd: 1,
                            agentRunCount: 3,
                        },
                        raw: { lane: lane.path, split },
                    };
                },
            });

            if (deps.loopService === undefined || deps.caps === undefined) {
                throw new Error('production evolution stack was not configured');
            }
            const summary = await deps.loopService().runCycle({ runId: 'cache-check', caps: deps.caps() });
            expect(summary?.trials).toHaveLength(2);
            expect(summary?.trials.every((t) => t.outcome === 'promoted')).toBe(true);
            // Baseline computed once for HEAD (1 tuning + 1 holdout), reused on trial 2.
            expect(baselineCalls).toBe(2);
            expect(committedMessages.every((msg) => msg.startsWith('chore(rsi): '))).toBe(true);
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });

    test('fails closed when evalRunner returns all non-zero fixture exit codes', async () => {
        const root = mkdtempSync(join(tmpdir(), 'rsi-prod-failclosed-'));
        const laneRoot = join(dirname(root), `${basename(root)}.spur-lanes`);
        const db = await migratedDb();
        try {
            mkdirSync(join(root, '.spur', 'context'), { recursive: true });
            writeFileSync(join(root, 'package.json'), '{"name":"@gobing-ai/spur"}\n');
            writeFileSync(join(root, TARGET), 'original\n');
            git(root, 'init', '-q');
            git(root, 'config', 'user.name', 'RSI Test');
            git(root, 'config', 'user.email', 'rsi@example.invalid');
            git(root, 'add', '-A');
            git(root, 'commit', '-qm', 'init');

            const evolution = new EvolutionService({
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
            });
            await evolution.ingestProposals(
                [
                    {
                        source: 'history-anatomy',
                        findingKey: 'failclosed:eval',
                        targetSurface: 'code',
                        targetPath: TARGET,
                        autonomyTier: 1,
                        hypothesis: 'should not pass against broken eval',
                        expectedDelta: { p50WallClockMs: -0.1 },
                    },
                ],
                { now: NOW },
            );

            const agentService = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    writeAtomic(String(flags.cwd), TARGET, 'candidate\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                agentService,
                now: () => NOW,
                evalRunner: (async (args: string[]) => ({
                    ok: false,
                    report: {
                        label: 'run',
                        generatedAt: NOW.toISOString(),
                        runCount: 1,
                        singleRun: true,
                        pipelines: ['task-pipeline.yaml'],
                        records: [
                            {
                                wbs: '9500',
                                pipeline: 'task-pipeline.yaml',
                                verdict: null,
                                split: args[1] === 'holdout' ? 'holdout' : 'tuning',
                                gateOutcomes: [],
                                artifactsWritten: [],
                                tokenCost: null,
                                wallClockMs: 5400,
                                exitCode: 1,
                            },
                        ],
                        variance: null,
                        tuningPassRate: 0,
                        holdoutPassRate: 0,
                        promotionBarProposal: '',
                        modelQueries: {},
                        breakdown: {},
                    },
                    reportPath: '',
                    keptWorktrees: [],
                })) as unknown as Parameters<typeof createEvolutionActionsDeps>[0]['evalRunner'],
            });

            if (deps.loopService === undefined || deps.caps === undefined) {
                throw new Error('production evolution stack was not configured');
            }
            const summary = await deps.loopService().runCycle({ runId: 'fail-closed', caps: deps.caps() });
            expect(summary?.trials).toHaveLength(1);
            expect(summary?.trials[0]).toMatchObject({ outcome: 'rejected', rootCause: 'tuning-eval-missing' });
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
            rmSync(laneRoot, { recursive: true, force: true });
        }
    });
});
