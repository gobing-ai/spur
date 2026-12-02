import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { EvolutionTrialOutcome, NewEvolutionTrial } from '../../src/index';
import {
    applyCliMigrations,
    createId,
    EvolutionProposalDao,
    EvolutionTrialDao,
    NEGATIVE_TRIAL_OUTCOMES,
    POSITIVE_TRIAL_OUTCOMES,
} from '../../src/index';

const NOW = '2026-11-29T00:00:00.000Z';

function trial(proposal_id: string, overrides: Partial<NewEvolutionTrial> = {}): NewEvolutionTrial {
    return {
        id: createId('evt'),
        proposal_id,
        measured_delta_json: '{"gateFailureRate":0.02}',
        outcome: 'promoted',
        created_at: NOW,
        ...overrides,
    };
}

async function seedProposal(adapter: Awaited<ReturnType<typeof createDbAdapter>>, overrides = {}) {
    const dao = new EvolutionProposalDao(adapter);
    return dao.insert({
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
    });
}

async function freshDb() {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

describe('EvolutionTrialDao (I622 R6, task 1490)', () => {
    test('inserts a trial and lists it for its proposal', async () => {
        const adapter = await freshDb();
        const owner = await seedProposal(adapter);
        const dao = new EvolutionTrialDao(adapter);

        const row = await dao.insert(trial(owner.id, { run_id: 'run-1' }));

        expect(row.proposal_id).toBe(owner.id);
        expect(row.run_id).toBe('run-1');
        expect(row.negative_root_cause).toBeNull();
        expect((await dao.listForProposal(owner.id)).map((t) => t.id)).toEqual([row.id]);
        adapter.close();
    });

    test('AC3: a trial with an unknown proposal_id throws (FK integrity)', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionTrialDao(adapter);

        await expect(dao.insert(trial('evp_missing'))).rejects.toThrow();
        expect(await dao.listForProposal('evp_missing')).toHaveLength(0);
        adapter.close();
    });

    test('cascade delete removes a proposal’s trials', async () => {
        const adapter = await freshDb();
        const owner = await seedProposal(adapter);
        const dao = new EvolutionTrialDao(adapter);
        await dao.insert(trial(owner.id, { outcome: 'rejected', negative_root_cause: 'no measurable delta' }));

        expect(await dao.listForProposal(owner.id)).toHaveLength(1);
        await adapter.run('DELETE FROM evolution_proposals WHERE id = ?', owner.id);

        expect(await dao.listForProposal(owner.id)).toHaveLength(0);
        adapter.close();
    });

    test('listNegative returns only rejected/reverted/error trials, newest first, with proposal context', async () => {
        const adapter = await freshDb();
        const owner = await seedProposal(adapter);
        const other = await seedProposal(adapter, {
            finding_key: 'k-other',
            target_path: 'packages/app/src/services/gate-y.ts',
            status: 'rejected',
        });
        const dao = new EvolutionTrialDao(adapter);

        await dao.insert(trial(owner.id, { outcome: 'promoted', created_at: '2026-11-29T00:00:00.000Z' }));
        await dao.insert(
            trial(owner.id, {
                outcome: 'reverted',
                negative_root_cause: 'regressed p95',
                created_at: '2026-11-29T01:00:00.000Z',
            }),
        );
        await dao.insert(
            trial(other.id, {
                outcome: 'error',
                negative_root_cause: 'runner crashed',
                created_at: '2026-11-29T02:00:00.000Z',
            }),
        );

        const negative = await dao.listNegative({ findingKey: owner.finding_key });
        expect(negative).toHaveLength(1);
        expect(negative[0]?.outcome).toBe('reverted');
        expect(negative[0]?.negative_root_cause).toBe('regressed p95');
        expect(negative[0]?.hypothesis).toBe(owner.hypothesis);
        expect(negative[0]?.target_path).toBe(owner.target_path);

        expect((await dao.listNegative()).map((row) => row.outcome)).toEqual(['error', 'reverted']);
        expect(
            (await dao.listNegative({ targetPath: 'packages/app/src/services/gate-y.ts' })).map((row) => row.outcome),
        ).toEqual(['error']);
        expect(new Set(NEGATIVE_TRIAL_OUTCOMES)).toEqual(new Set(['rejected', 'reverted', 'error']));
        adapter.close();
    });

    test('listNegative honours the limit', async () => {
        const adapter = await freshDb();
        const owner = await seedProposal(adapter);
        const dao = new EvolutionTrialDao(adapter);
        for (const hour of ['00', '01', '02']) {
            await dao.insert(
                trial(owner.id, {
                    outcome: 'rejected',
                    negative_root_cause: `attempt ${hour}`,
                    created_at: `2026-11-29T${hour}:00:00.000Z`,
                }),
            );
        }

        expect((await dao.listNegative({ limit: 2 })).map((row) => row.negative_root_cause)).toEqual([
            'attempt 02',
            'attempt 01',
        ]);
        adapter.close();
    });

    test('AC1 (1509): listPositive returns only promoted/pr-opened trials, newest first, with proposal context', async () => {
        const adapter = await freshDb();
        const owner = await seedProposal(adapter);
        const other = await seedProposal(adapter, {
            finding_key: 'k-other',
            target_surface: 'skill',
            target_path: 'plugins/sp/skills/spur-doctor/SKILL.md',
        });
        const dao = new EvolutionTrialDao(adapter);

        await dao.insert(trial(owner.id, { outcome: 'promoted', created_at: '2026-11-29T00:00:00.000Z' }));
        await dao.insert(
            trial(owner.id, {
                outcome: 'pr-opened',
                measured_delta_json: '{"gateFailureRate":-0.1}',
                created_at: '2026-11-29T01:00:00.000Z',
            }),
        );
        await dao.insert(
            trial(owner.id, {
                outcome: 'rejected',
                negative_root_cause: 'no measurable delta',
                created_at: '2026-11-29T02:00:00.000Z',
            }),
        );
        await dao.insert(trial(other.id, { outcome: 'promoted', created_at: '2026-11-29T00:30:00.000Z' }));

        const positive = await dao.listPositive({ findingKey: owner.finding_key });
        expect(positive.map((row) => row.outcome)).toEqual(['pr-opened', 'promoted']);
        expect(positive[0]?.measured_delta_json).toBe('{"gateFailureRate":-0.1}');
        expect(positive[0]?.hypothesis).toBe(owner.hypothesis);
        expect(positive[0]?.target_path).toBe(owner.target_path);
        expect('negative_root_cause' in (positive[0] ?? {})).toBe(false);

        expect((await dao.listPositive()).map((row) => row.outcome)).toEqual(['pr-opened', 'promoted', 'promoted']);
        expect(
            (await dao.listPositive({ targetPath: 'plugins/sp/skills/spur-doctor/SKILL.md' })).map(
                (row) => row.finding_key,
            ),
        ).toEqual(['k-other']);
        expect((await dao.listPositive({ targetSurface: 'skill' })).map((row) => row.finding_key)).toEqual(['k-other']);
        expect((await dao.listPositive({ findingKey: owner.finding_key, limit: 1 })).map((row) => row.outcome)).toEqual(
            ['pr-opened'],
        );
        expect(new Set(POSITIVE_TRIAL_OUTCOMES)).toEqual(new Set(['promoted', 'pr-opened']));
        adapter.close();
    });

    test('reads tolerate a database without the evolution tables', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const dao = new EvolutionTrialDao(adapter);

        expect(await dao.listForProposal('evp_absent')).toEqual([]);
        expect(await dao.listNegative()).toEqual([]);
        expect(await dao.listPositive()).toEqual([]);
        adapter.close();
    });

    test('the outcome union stays open for later phases', () => {
        const outcomes: EvolutionTrialOutcome[] = ['promoted', 'pr-opened', 'rejected', 'reverted', 'error'];
        expect(outcomes).toHaveLength(5);
    });
});
