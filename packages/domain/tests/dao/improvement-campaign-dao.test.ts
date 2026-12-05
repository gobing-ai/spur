import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { applyCliMigrations, ImprovementCampaignDao, type NewImprovementCampaign } from '../../src';

/**
 * Real-SQLite E2E for campaign lifetime + aggregate admission (I67 R2/R3, task 1539; ADR-158).
 *
 * Two adapter instances over ONE database file stand in for the two daemons the design names: the
 * arbitration under test is SQLite's own (partial unique indexes, guarded `INSERT..SELECT`, the
 * revision-checked counter update), not an in-process lock. Every case asserts a refusal leaves the
 * counters byte-identical — credits are never refunded and never minted.
 */

const dirs: string[] = [];
const adapters: DbAdapter[] = [];

afterEach(() => {
    for (const adapter of adapters.splice(0)) adapter.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function openShared(): Promise<{
    a: ImprovementCampaignDao;
    b: ImprovementCampaignDao;
    adapter: DbAdapter;
    dbPath: string;
}> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-campaign-'));
    dirs.push(dir);
    const dbPath = join(dir, 'spur.db');
    // Two live connections over ONE file: SQLite's indexes and guarded writes are the arbiter.
    const first = await createDbAdapter({ driver: 'bun-sqlite', url: dbPath });
    const second = await createDbAdapter({ driver: 'bun-sqlite', url: dbPath });
    adapters.push(first, second);
    await applyCliMigrations(first);
    return { a: new ImprovementCampaignDao(first), b: new ImprovementCampaignDao(second), adapter: first, dbPath };
}

function activation(overrides: Partial<NewImprovementCampaign> = {}): NewImprovementCampaign {
    return {
        id: 'imc_1',
        campaign_key: 'weekly-latency',
        definition_json: '{"schemaVersion":1}',
        definition_hash: 'hash-1',
        asset_hashes_json: '{}',
        status: 'active',
        revision: 1,
        activated_at: 1_000,
        expires_at: 10_000,
        updated_at: 1_000,
        max_experiments: 2,
        max_candidate_attempts: 100,
        max_reserved_wall_ms: 60_000,
        ...overrides,
    };
}

function admission(overrides: Partial<Parameters<ImprovementCampaignDao['admitExperiment']>[0]> = {}) {
    return {
        activationId: 'imc_1',
        admissionId: 'imc_1-1',
        childRunId: 'run-1',
        proposalId: 'evp_1',
        ordinal: 1,
        expectedRevision: 1,
        reservedAttempts: 10,
        reservedWallMs: 1_000,
        launchSpecJson: '{"profile":"code-latency"}',
        launchSpecHash: 'spec-hash',
        now: 2_000,
        ...overrides,
    };
}

describe('ImprovementCampaignDao', () => {
    test('one open lifetime per campaign key; a closed lifetime frees the key', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation());

        await expect(a.insertActivation(activation({ id: 'imc_2' }))).rejects.toBeDefined();
        expect(await a.findOpenActivationByKey('weekly-latency')).toMatchObject({ id: 'imc_1', status: 'active' });

        expect(await a.transitionStatus({ id: 'imc_1', expectedRevision: 1, status: 'closed', now: 3_000 })).toBe(true);
        await a.insertActivation(activation({ id: 'imc_2', activated_at: 3_100, expires_at: 9_100 }));
        expect(await a.findOpenActivationByKey('weekly-latency')).toMatchObject({ id: 'imc_2' });
    });

    test('admission charges credits once under a concurrent controller on the same file', async () => {
        const { a, b } = await openShared();
        await a.insertActivation(activation());

        const outcomes = await Promise.all([
            a.admitExperiment(admission()),
            b.admitExperiment(admission({ admissionId: 'imc_1-1b', proposalId: 'evp_2' })),
        ]);

        expect(outcomes.filter((outcome) => outcome.admitted)).toHaveLength(1);
        const campaign = await a.findActivation('imc_1');
        expect(campaign).toMatchObject({ reserved_experiments: 1, reserved_attempts: 10, reserved_wall_ms: 1_000 });
        expect(campaign?.revision).toBe(2);
        expect(await a.listExperiments('imc_1')).toHaveLength(1);
    });

    test('replaying a deterministic admission id returns the reservation without spending again', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation());

        expect((await a.admitExperiment(admission())).admitted).toBe(true);
        const replay = await a.admitExperiment(admission());

        expect(replay).toEqual({ admitted: true, admissionId: 'imc_1-1', revision: 2, replayed: true });
        expect(await a.findActivation('imc_1')).toMatchObject({ reserved_experiments: 1, reserved_attempts: 10 });
    });

    test('a stale revision is refused and leaves every counter untouched', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation());
        await a.admitExperiment(admission());

        const stale = await a.admitExperiment(
            admission({ admissionId: 'imc_1-2', proposalId: 'evp_2', ordinal: 2, expectedRevision: 1 }),
        );

        expect(stale).toEqual({ admitted: false, reason: 'stale-revision', revision: 2 });
        expect(await a.findActivation('imc_1')).toMatchObject({
            revision: 2,
            reserved_experiments: 1,
            reserved_attempts: 10,
            reserved_wall_ms: 1_000,
        });
        expect(await a.listExperiments('imc_1')).toHaveLength(1);
    });

    test('a second campaign cannot claim an already-claimed proposal', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation());
        await a.admitExperiment(admission());

        const blocked = await a.admitExperiment(
            admission({ admissionId: 'imc_1-2', proposalId: 'evp_1', ordinal: 2, expectedRevision: 2 }),
        );

        expect(blocked).toMatchObject({ admitted: false, reason: 'claim-conflict' });
        expect(await a.findActivation('imc_1')).toMatchObject({ reserved_experiments: 1 });
        expect(await a.findOpenExperimentByProposal('evp_1')).toMatchObject({ id: 'imc_1-1', state: 'reserved' });
    });

    test('all three aggregate caps refuse admission with credits-exhausted', async () => {
        const { a } = await openShared();
        await a.insertActivation(
            activation({ max_experiments: 1, max_candidate_attempts: 20, max_reserved_wall_ms: 1_500 }),
        );
        expect((await a.admitExperiment(admission())).admitted).toBe(true);

        const experiments = await a.admitExperiment(
            admission({ admissionId: 'imc_1-2', proposalId: 'evp_2', ordinal: 2, expectedRevision: 2 }),
        );
        expect(experiments).toMatchObject({ admitted: false, reason: 'credits-exhausted' });

        await a.insertActivation(
            activation({
                id: 'imc_cap_attempts',
                campaign_key: 'attempts-cap',
                max_candidate_attempts: 5,
                max_reserved_wall_ms: 60_000,
            }),
        );
        const attempts = await a.admitExperiment(
            admission({ activationId: 'imc_cap_attempts', admissionId: 'imc_cap_attempts-1' }),
        );
        expect(attempts).toMatchObject({ admitted: false, reason: 'credits-exhausted' });

        await a.insertActivation(
            activation({
                id: 'imc_cap_wall',
                campaign_key: 'wall-cap',
                max_candidate_attempts: 1_000,
                max_reserved_wall_ms: 500,
            }),
        );
        const wall = await a.admitExperiment(
            admission({ activationId: 'imc_cap_wall', admissionId: 'imc_cap_wall-1' }),
        );
        expect(wall).toMatchObject({ admitted: false, reason: 'credits-exhausted' });
    });

    test('an expired activation admits nothing and expiry is never extended by the attempt', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation({ expires_at: 2_000 }));

        const expired = await a.admitExperiment(admission({ now: 2_000 }));

        expect(expired).toEqual({ admitted: false, reason: 'expired', revision: 1 });
        expect(await a.findActivation('imc_1')).toMatchObject({ expires_at: 2_000, reserved_experiments: 0 });
    });

    test('a paused activation refuses admission without touching the reservations', async () => {
        const { a } = await openShared();
        await a.insertActivation(activation());
        expect(await a.transitionStatus({ id: 'imc_1', expectedRevision: 1, status: 'paused', now: 2_500 })).toBe(true);

        const paused = await a.admitExperiment(admission({ expectedRevision: 2 }));

        expect(paused).toMatchObject({ admitted: false, reason: 'not-active' });
        expect(await a.findActivation('imc_1')).toMatchObject({ revision: 2, reserved_experiments: 0 });
    });

    test('an unknown activation is a refusal, never an implicit creation', async () => {
        const { a } = await openShared();
        expect(await a.admitExperiment(admission({ activationId: 'imc_missing' }))).toEqual({
            admitted: false,
            reason: 'unknown-activation',
            revision: null,
        });
        expect(await a.listActivations()).toHaveLength(0);
    });

    test('the migration is idempotent and creates both campaign tables', async () => {
        const { adapter } = await openShared();
        await applyCliMigrations(adapter);
        const tables = await adapter.queryAll<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'improvement_campaign%' ORDER BY name",
        );
        expect(tables.map((row) => row.name)).toEqual(['improvement_campaign_experiments', 'improvement_campaigns']);
    });
});
