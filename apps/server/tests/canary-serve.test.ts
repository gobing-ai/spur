import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture, EvolutionService, openWatch } from '@gobing-ai/spur-app';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ServerContext } from '../src/context';
import { settleEvolutionCanaries } from '../src/serve';

test('history refresh settles an expired Canary Watch and emits evolution.promoted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spur-serve-canary-'));
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    try {
        mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
        const target = '.spur/context/learnings.md';
        writeFileSync(join(dir, target), 'original\n');
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(adapter),
            trials: new EvolutionTrialDao(adapter),
        });
        const ingested = await evolution.ingestProposals([
            {
                source: 'history-anatomy',
                findingKey: 'serve:canary',
                targetSurface: 'code',
                targetPath: target,
                autonomyTier: 1,
                hypothesis: 'settle on refresh',
                expectedDelta: {},
            },
        ]);
        const proposalId = ingested.inserted[0]?.id;
        if (proposalId === undefined) throw new Error('ingest returned no id');
        capture({ projectRoot: dir, trialId: proposalId, proposalId, targetPath: target });
        openWatch(dir, proposalId, {
            proposalId,
            trialId: proposalId,
            targetPath: target,
            baselineMetrics: {},
            windowRuns: 5,
            windowExpiresAt: '2026-11-28T00:00:00.000Z',
            promotedAt: '2026-11-27T00:00:00.000Z',
        });
        writeFileSync(join(dir, target), 'promoted\n');
        await settleEvolutionCanaries({ cwd: dir, getDb: async () => adapter } as unknown as ServerContext, null, {});
        expect(readFileSync(join(dir, target), 'utf-8')).toBe('promoted\n');
        expect(await new SystemEventDao(adapter).query({ name: 'evolution.promoted', limit: 1 })).toHaveLength(1);
        expect((await evolution.listProposals({ statuses: ['promoted'] })).map((row) => row.id)).toEqual([proposalId]);
    } finally {
        await adapter.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
