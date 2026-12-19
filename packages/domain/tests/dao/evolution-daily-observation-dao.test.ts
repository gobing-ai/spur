import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    applyCliMigrations,
    createId,
    EvolutionDailyObservationDao,
    type EvolutionDailyObservationRow,
    EvolutionProposalDao,
    EvolutionTrialDao,
    NEGATIVE_TRIAL_OUTCOMES,
    POSITIVE_TRIAL_OUTCOMES,
} from '../../src/index';

const T0 = '2026-12-18T00:00:00.000Z';

function observation(over: Partial<EvolutionDailyObservationRow> = {}): EvolutionDailyObservationRow {
    return {
        day: '2026-12-17',
        time_zone: 'America/Los_Angeles',
        since: '2026-12-17T00:00:00.000-08:00',
        until: '2026-12-17T23:59:59.999-08:00',
        report_digest: 'digest-a',
        run_id: 'run-a',
        finding_keys_json: '["workflow:agents-md:navigation"]',
        recorded_at: T0,
        ...over,
    };
}

async function freshDb() {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

describe('EvolutionDailyObservationDao (1621 R3)', () => {
    test('the first observation for a day is immutable; a replay or a later report never rewrites it', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionDailyObservationDao(adapter);

        const first = await dao.insertOnce(observation());
        expect(first.inserted).toBe(true);
        expect(first.row.report_digest).toBe('digest-a');

        // Same run / digest replay: idempotent, still not inserted.
        const replay = await dao.insertOnce(observation());
        expect(replay.inserted).toBe(false);
        expect(replay.row.report_digest).toBe('digest-a');

        // A differing later report for the same day never rewrites the first observation.
        const later = await dao.insertOnce(observation({ report_digest: 'digest-b', run_id: 'run-b' }));
        expect(later.inserted).toBe(false);
        expect(later.row.report_digest).toBe('digest-a');
        expect(later.row.run_id).toBe('run-a');
    });

    test('an empty finding_keys_json array is a real observed day and a missing day stays unknown', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionDailyObservationDao(adapter);
        await dao.insertOnce(observation({ day: '2026-12-16', finding_keys_json: '[]', run_id: 'run-empty' }));

        expect((await dao.findByDay('2026-12-16'))?.finding_keys_json).toBe('[]');
        expect(await dao.findByDay('2026-12-15')).toBeNull();
    });

    test('listRange returns observed days ascending inside the bounded window', async () => {
        const adapter = await freshDb();
        const dao = new EvolutionDailyObservationDao(adapter);
        for (const day of ['2026-12-20', '2026-12-17', '2026-12-18', '2026-12-19']) {
            await dao.insertOnce(observation({ day, run_id: `run-${day}` }));
        }
        const rows = await dao.listRange('2026-12-17', '2026-12-19', 10);
        expect(rows.map((row) => row.day)).toEqual(['2026-12-17', '2026-12-18', '2026-12-19']);
        expect(await dao.listRange('2026-12-17', '2026-12-19', 2)).toHaveLength(2);
    });

    test('a database without the optional table degrades to unknown reads and a no-op write', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const dao = new EvolutionDailyObservationDao(adapter);
        expect(await dao.findByDay('2026-12-17')).toBeNull();
        expect(await dao.listRange('2026-12-01', '2026-12-31')).toEqual([]);
        const result = await dao.insertOnce(observation());
        expect(result.inserted).toBe(false);
        expect(result.row.day).toBe('2026-12-17');
    });
});

describe('EvolutionTrialDao attribution reads (1621 R2/R3)', () => {
    async function seed(adapter: Awaited<ReturnType<typeof freshDb>>) {
        const proposals = new EvolutionProposalDao(adapter);
        const proposal = await proposals.insert({
            id: createId('evp'),
            source: 'history-anatomy',
            finding_key: 'workflow:agents-md:navigation',
            target_surface: 'code',
            target_path: 'AGENTS.md',
            autonomy_tier: 1,
            hypothesis: 'Shorter navigation reduces file-hunt turns',
            expected_delta_json: '{}',
            status: 'queued',
            created_at: T0,
            updated_at: T0,
        });
        return { proposals, trials: new EvolutionTrialDao(adapter), proposal };
    }

    test('listByOutcomeInRange is bounded to [from, to) and ordered oldest first', async () => {
        const adapter = await freshDb();
        const { trials, proposal } = await seed(adapter);
        await trials.insert({
            id: 'evt_1',
            proposal_id: proposal.id,
            measured_delta_json: '{"kind":"review-effect-v1"}',
            outcome: 'promoted',
            created_at: '2026-12-01T00:00:00.000Z',
        });
        await trials.insert({
            id: 'evt_2',
            proposal_id: proposal.id,
            measured_delta_json: '{"kind":"review-effect-v1"}',
            outcome: 'promoted',
            created_at: '2026-12-10T00:00:00.000Z',
        });
        const rows = await trials.listByOutcomeInRange({
            outcome: 'promoted',
            from: '2026-12-01T00:00:00.000Z',
            to: '2026-12-10T00:00:00.000Z',
        });
        expect(rows.map((row) => row.id)).toEqual(['evt_1']);
        expect(
            await trials.listByOutcomeInRange({ outcome: 'rejected', from: T0, to: '2030-01-01T00:00:00.000Z' }),
        ).toEqual([]);
    });

    test('the neutral evaluating outcome stays out of both SIM recall sets', async () => {
        expect(NEGATIVE_TRIAL_OUTCOMES).not.toContain('evaluating');
        expect(POSITIVE_TRIAL_OUTCOMES).not.toContain('evaluating');
        const adapter = await freshDb();
        const { trials, proposal } = await seed(adapter);
        await trials.insert({
            id: 'evt_neutral',
            proposal_id: proposal.id,
            measured_delta_json: '{"kind":"review-effect-v1"}',
            outcome: 'evaluating',
            created_at: T0,
        });
        expect(await trials.listNegative({ findingKey: proposal.finding_key })).toEqual([]);
        expect(await trials.listPositive({ findingKey: proposal.finding_key })).toEqual([]);
        expect((await trials.findById('evt_neutral'))?.outcome).toBe('evaluating');
    });

    test('missing evolution tables degrade to an empty attribution read', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        expect(
            await new EvolutionTrialDao(adapter).listByOutcomeInRange({
                outcome: 'promoted',
                from: T0,
                to: '2026-12-31T00:00:00.000Z',
            }),
        ).toEqual([]);
    });
});
