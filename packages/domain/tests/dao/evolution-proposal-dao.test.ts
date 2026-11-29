import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { EvolutionProposalStatus, NewEvolutionProposal } from '../../src/index';
import { applyCliMigrations, createId, EvolutionProposalDao } from '../../src/index';

const NOW = '2026-11-29T00:00:00.000Z';

function proposal(overrides: Partial<NewEvolutionProposal> = {}): NewEvolutionProposal {
    return {
        id: createId('evp'),
        source: 'history-anatomy',
        finding_key: 'gate-red:0042',
        target_surface: 'workflow',
        target_path: 'packages/app/src/services/evolution-service.ts',
        autonomy_tier: 1,
        hypothesis: 'Raising the gate timeout removes the red gate',
        expected_delta_json: '{"gateFailureRate":-0.1}',
        status: 'queued',
        created_at: NOW,
        updated_at: NOW,
        ...overrides,
    };
}

async function freshDb() {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

describe('EvolutionProposalDao (I622 R6, task 1490)', () => {
    test('inserts and reads back a typed proposal', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionProposalDao(adapter);
        const input = proposal();
        const row = await dao.insert(input);

        expect(row.id).toBe(input.id);
        expect(row.finding_key).toBe(input.finding_key);
        expect(row.autonomy_tier).toBe(1);
        expect(row.cooldown_until).toBeNull();
        expect(row.evidence_ref).toBeNull();
        adapter.close();
    });

    test('AC3: autonomy_tier outside 0..3 throws and writes nothing', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionProposalDao(adapter);

        await expect(dao.insert(proposal({ autonomy_tier: 4 as never }))).rejects.toThrow();
        await expect(dao.insert(proposal({ id: createId('evp'), autonomy_tier: -1 as never }))).rejects.toThrow();

        expect(await dao.list()).toHaveLength(0);
        adapter.close();
    });

    test('AC3: a second active proposal on the same key is rejected, one after a rejection is not', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionProposalDao(adapter);
        const first = await dao.insert(proposal());

        expect(await dao.findActive(first.finding_key, first.target_path)).not.toBeNull();
        await expect(dao.insert(proposal({ hypothesis: 'A competing hypothesis' }))).rejects.toThrow();

        await dao.updateStatus(first.id, 'rejected', null, NOW);
        expect(await dao.findActive(first.finding_key, first.target_path)).toBeNull();

        const second = await dao.insert(proposal({ hypothesis: 'A competing hypothesis' }));
        expect(second.id).not.toBe(first.id);
        adapter.close();
    });

    test('touch refreshes the evidence pointer and leaves status alone', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionProposalDao(adapter);
        const inserted = await dao.insert(proposal());

        await dao.touch(inserted.id, 'docs/report/2026-11-29-history-anatomy.md', '2026-11-29T01:00:00.000Z');
        const [row] = await dao.list();

        expect(row?.evidence_ref).toBe('docs/report/2026-11-29-history-anatomy.md');
        expect(row?.updated_at).toBe('2026-11-29T01:00:00.000Z');
        expect(row?.status).toBe('queued');
        adapter.close();
    });

    test('updateStatus records the cooldown; list filters on statuses / targetPath, newest first', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionProposalDao(adapter);
        const older = await dao.insert(
            proposal({ finding_key: 'k1', updated_at: '2026-11-28T00:00:00.000Z', status: 'rejected' }),
        );
        const newer = await dao.insert(
            proposal({ finding_key: 'k2', target_path: 'packages/app/src/services/gate-x.ts' }),
        );

        await dao.updateStatus(newer.id, 'evaluating', '2026-12-01T00:00:00.000Z', '2026-11-29T05:00:00.000Z');

        const active = await dao.list({ statuses: ['queued', 'evaluating'] });
        expect(active.map((row) => row.id)).toEqual([newer.id]);
        expect(active[0]?.cooldown_until).toBe('2026-12-01T00:00:00.000Z');

        expect((await dao.list({ targetPath: 'packages/app/src/services/gate-x.ts' })).map((row) => row.id)).toEqual([
            newer.id,
        ]);
        expect((await dao.list({ statuses: ['rejected'] })).map((row) => row.id)).toEqual([older.id]);
        adapter.close();
    });

    test('reads tolerate a database without the evolution tables', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const dao = new EvolutionProposalDao(adapter);

        expect(await dao.list()).toEqual([]);
        expect(await dao.findActive('k', 'p')).toBeNull();
        adapter.close();
    });

    test('the status union stays open for later phases (I623 suppressed, I624 source)', () => {
        const statuses: EvolutionProposalStatus[] = ['queued', 'evaluating', 'suppressed'];
        const sources: NewEvolutionProposal['source'][] = ['history-anatomy', 'cross-project-aggregator'];
        expect(statuses).toHaveLength(3);
        expect(sources).toHaveLength(2);
    });
});
