import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import { createEvolutionActionsDeps } from '../../src/evolution/production-deps';
import { capture, openWatch, writeAtomic } from '../../src/evolution/snapshot';
import { EvolutionService } from '../../src/services/evolution-service';
import {
    EvolutionCycleActionRunner,
    EvolutionLeaseActionRunner,
    EvolutionReleaseActionRunner,
} from '../../src/workflow/actions/evolution';

const TARGET = '.spur/context/learnings.md';
const NOW = new Date('2026-11-29T00:00:00.000Z');

async function migratedDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

describe('RSI production composition (I626)', () => {
    test('wires lease, canary settlement with system events, and degrades cycle to not-configured', async () => {
        const root = mkdtempSync(join(tmpdir(), 'rsi-production-'));
        const db = await migratedDb();
        try {
            mkdirSync(join(root, '.spur', 'context'), { recursive: true });
            writeFileSync(join(root, TARGET), 'original\n');
            const evolution = new EvolutionService({
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
            });
            await evolution.ingestProposals([
                {
                    source: 'history-anatomy',
                    findingKey: 'f-prod',
                    targetSurface: 'rule',
                    targetPath: TARGET,
                    hypothesis: 'Keep canary watch working',
                    expectedDelta: { verifiedWithoutCorrectionRate: 0.05 },
                    autonomyTier: 1,
                },
            ]);
            const [proposal] = await evolution.listProposals({ statuses: ['queued'], limit: 10 });
            if (proposal === undefined) throw new Error('expected queued proposal');

            const trialId = 'trial-prod';
            capture({ projectRoot: root, trialId, proposalId: proposal.id, targetPath: TARGET });
            writeAtomic(root, TARGET, 'candidate\n');
            openWatch(root, trialId, {
                trialId,
                proposalId: proposal.id,
                targetPath: TARGET,
                promotedAt: '2026-11-28T00:00:00.000Z',
                windowExpiresAt: '2026-11-28T01:00:00.000Z',
                windowRuns: 0,
                baselineMetrics: {
                    verifiedRate: 0.8,
                    tripwireRate: 0,
                },
            });

            const deps = createEvolutionActionsDeps({
                projectRoot: root,
                getDb: async () => db,
                now: () => NOW,
            });

            const ctx = { runId: 'prod-run', stateOrNodeId: 'start', vars: {}, env: {} } as unknown as ActionRunContext;
            expect(await new EvolutionLeaseActionRunner(deps).execute({}, ctx)).toMatchObject({
                ok: true,
                data: { admitted: true },
            });
            expect(await new EvolutionCycleActionRunner(deps).execute({}, ctx)).toMatchObject({
                ok: true,
                data: { skipped: 'evolution-not-configured' },
                setVars: { __rsiStopReason: 'not-configured' },
            });
            expect(await new EvolutionReleaseActionRunner(deps).execute({}, ctx)).toMatchObject({
                ok: true,
                data: { released: true },
            });

            const outcomes = await deps.settleCanaries?.();
            expect(outcomes).toHaveLength(1);
            expect(outcomes?.[0]?.record.settlement).toBe('promoted');

            const events = await new SystemEventDao(db).query({ name: 'evolution.promoted', limit: 10 });
            expect(events.length).toBeGreaterThanOrEqual(1);

            expect(deps.crossProjectEnabled?.()).toBe(false);
            expect(await deps.ingestCrossProject?.()).toEqual({ ingested: 0 });
        } finally {
            await db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });
});
