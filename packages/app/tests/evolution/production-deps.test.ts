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
});
