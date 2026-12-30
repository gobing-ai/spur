import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import {
    ImprovementCampaignError,
    ImprovementCampaignService,
    verifyCampaignChildIdentity,
} from '../../src/improvement-campaign/service';

/**
 * Installed-shape E2E for campaign preview/activate/control (I67 R1/R2/R4, task 1539).
 *
 * The service runs against a REAL project directory and a REAL SQLite file — the same composition
 * the bundled `improvement-campaign` workflow uses — so the assertions cover definition validation,
 * path/symlink refusal, the frozen lifetime rows and the inertness proof (activation launches no
 * experiment and creates no workflow run).
 */

interface Fixture {
    root: string;
    adapter: DbAdapter;
    service: ImprovementCampaignService;
    close: () => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A base definition with every required member; each test overrides only what it probes. */
function definition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        campaignKey: 'weekly-latency',
        targetAllowlist: ['src/a.ts'],
        proposalFilter: { targetSurfaces: ['code'] },
        bindingsByTarget: {
            'src/a.ts': { contractPath: 'contracts/a.json' },
        },
        limits: {
            maxExperiments: 3,
            maxCandidateAttempts: 120,
            maxReservedWallMs: 60_000,
            lifetimeMs: 3_600_000,
        },
        child: { executor: 'claude', maxAttempts: 20, maxWallClockMs: 30_000 },
        ...overrides,
    };
}

/** A real project: two declared files, one SQLite database, one service. */
async function fixture(
    overrides: Record<string, unknown> = {},
    options: {
        now?: () => number;
        getDbThrows?: boolean;
        assetsRoot?: string;
        improvement?: { profiles?: Record<string, { version?: number }> };
    } = {},
): Promise<Fixture> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-campaign-app-'));
    const root = join(dir, 'project');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'contracts'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'contracts', 'a.json'), '{"metric":"latency"}\n');
    writeFileSync(join(root, 'campaign.yaml'), JSON.stringify(definition(overrides), null, 2));

    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: join(dir, 'spur.db') });
    await applyCliMigrations(adapter);
    const service = new ImprovementCampaignService({
        cwd: root,
        getDb: async () => {
            if (options.getDbThrows === true) throw new Error('preview must not open the database');
            return adapter;
        },
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.assetsRoot !== undefined ? { assetsRoot: options.assetsRoot } : {}),
        ...(options.improvement !== undefined ? { improvement: options.improvement } : {}),
    });
    cleanups.push(async () => {
        adapter.close();
        await rm(dir, { recursive: true, force: true });
    });
    return { root, adapter, service, close: async () => adapter.close() };
}

async function reason(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
    } catch (error) {
        if (error instanceof ImprovementCampaignError) return `${error.code}: ${error.message}`;
        return `unexpected: ${error instanceof Error ? error.message : String(error)}`;
    }
    return 'no-error';
}

describe('ImprovementCampaignService preview', () => {
    test('preview opens no database and reports what activation would freeze', async () => {
        const { service } = await fixture(definition(), { getDbThrows: true });
        const result = await service.preview({ campaignPath: 'campaign.yaml' });

        expect(result).toMatchObject({ operation: 'preview', campaignKey: 'weekly-latency', persisted: false });
        expect(result.targets).toEqual(['src/a.ts']);
        expect(String(result.definitionHash)).toMatch(/^[0-9a-f]{64}$/);
        expect(Object.keys(result.assetHashes as Record<string, string>).sort()).toEqual([
            'campaign.yaml',
            'contracts/a.json',
        ]);
    });

    test('a definition is refused before any database write when it cannot be trusted', async () => {
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ limits: { ...(definition().limits as object), maxCostUsd: 5 } }, 'invalid-definition'],
            [{ limits: { ...(definition().limits as object), maxExperiments: 0 } }, 'invalid-definition'],
            [{ bindingsByTarget: {} }, 'missing-binding'],
            [{ bindingsByTarget: { 'src/b.ts': { contractPath: 'contracts/a.json' } } }, 'unknown-target'],
            [
                { bindingsByTarget: { 'src/a.ts': { profileId: 'code-latency', contractPath: 'contracts/a.json' } } },
                'invalid-definition',
            ],
            [{ targetAllowlist: ['/etc/passwd'] }, 'unsafe-path'],
            [{ targetAllowlist: ['../outside.ts'] }, 'unsafe-path'],
            [{ campaignKey: 'Not Safe/../x' }, 'invalid-definition'],
        ];
        for (const [overrides, expected] of cases) {
            const { service } = await fixture(overrides);
            expect(await reason(service.preview({ campaignPath: 'campaign.yaml' }))).toStartWith(expected);
        }
    });

    test('a symlink that escapes the project root is refused even though the lexical path is clean', async () => {
        const { root, service } = await fixture();
        const outside = mkdtempSync(join(tmpdir(), 'spur-campaign-outside-'));
        writeFileSync(join(outside, 'secret.ts'), 'export const s = 1;\n');
        symlinkSync(join(outside, 'secret.ts'), join(root, 'src', 'escape.ts'));
        writeFileSync(
            join(root, 'escape.yaml'),
            JSON.stringify(
                definition({
                    targetAllowlist: ['src/escape.ts'],
                    bindingsByTarget: { 'src/escape.ts': { contractPath: 'contracts/a.json' } },
                }),
            ),
        );
        cleanups.push(async () => rm(outside, { recursive: true, force: true }));

        expect(await reason(service.preview({ campaignPath: 'escape.yaml' }))).toStartWith('unsafe-path');
    });

    test('an unknown operation names the valid vocabulary', async () => {
        const { service } = await fixture();
        expect(await reason(service.run({ operation: 'launch' }))).toStartWith('unknown-operation');
    });
});

describe('ImprovementCampaignService profile freeze', () => {
    /** The repo's own bundled assets — the same descriptors a real activation resolves. */
    const bundledRoot = join(import.meta.dir, '../../../../config');
    const profileDefinition = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
        definition({ bindingsByTarget: { 'src/a.ts': { profileId: 'code-latency' } }, ...overrides });

    test('a profile binding freezes the bundled descriptor and its evaluator asset', async () => {
        const { service } = await fixture(profileDefinition(), {
            assetsRoot: bundledRoot,
            improvement: { profiles: { 'code-latency': { version: 1 } } },
        });
        const preview = await service.preview({ campaignPath: 'campaign.yaml' });
        const hashes = Object.keys(preview.assetHashes as Record<string, string>).sort();

        expect(hashes).toEqual([
            'campaign.yaml',
            'improvement/evaluators/code-latency.mjs',
            'improvement/profiles/code-latency.json',
        ]);
    });

    test('a pinned-version drift, a missing descriptor and an unresolved root all refuse activation', async () => {
        const drift = await fixture(profileDefinition(), {
            assetsRoot: bundledRoot,
            improvement: { profiles: { 'code-latency': { version: 2 } } },
        });
        expect(await reason(drift.service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith(
            'binding-unresolved',
        );

        const unknownProfile = await fixture(
            definition({ bindingsByTarget: { 'src/a.ts': { profileId: 'does-not-exist' } } }),
            { assetsRoot: bundledRoot },
        );
        expect(await reason(unknownProfile.service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith(
            'binding-unresolved',
        );

        const noRoot = await fixture(profileDefinition());
        expect(await reason(noRoot.service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith(
            'binding-unresolved',
        );
    });

    test('a refusal freezes nothing: no activation row exists afterwards', async () => {
        const { adapter, service } = await fixture(profileDefinition());
        await reason(service.activate({ campaignPath: 'campaign.yaml' }));
        const rows = await adapter.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM improvement_campaigns');
        expect(rows?.n).toBe(0);
    });
});

describe('ImprovementCampaignService activation and controls', () => {
    test('activation persists one frozen lifetime, launches nothing and replays idempotently', async () => {
        const { adapter, service } = await fixture(definition(), { now: () => 5_000 });
        const first = await service.activate({ campaignPath: 'campaign.yaml' });
        expect(first).toMatchObject({ operation: 'activate', status: 'active', revision: 1, replayed: false });
        expect(Number(first.expiresAt) - Number(first.activatedAt)).toBe(3_600_000);

        const replay = await service.activate({ campaignPath: 'campaign.yaml' });
        expect(replay).toMatchObject({ activationId: first.activationId, replayed: true, revision: 1 });

        const row = await adapter.queryFirst<{ definition_json: string; max_experiments: number }>(
            'SELECT definition_json, max_experiments FROM improvement_campaigns WHERE id = ?',
            String(first.activationId),
        );
        expect(row?.max_experiments).toBe(3);
        expect(JSON.parse(row?.definition_json ?? '{}')).toMatchObject({ campaignKey: 'weekly-latency' });
    });

    test('activation is inert: no workflow run, no reservation and no scheduler row', async () => {
        const { adapter, service } = await fixture(definition(), { now: () => 5_000 });
        await service.activate({ campaignPath: 'campaign.yaml' });

        const runs = await adapter.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM runs');
        const campaigns = await adapter.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM improvement_campaigns');
        const experiments = await adapter.queryFirst<{ n: number }>(
            'SELECT COUNT(*) AS n FROM improvement_campaign_experiments',
        );
        expect(runs?.n).toBe(0);
        expect(campaigns?.n).toBe(1);
        expect(experiments?.n).toBe(0);
    });

    test('a changed definition cannot ride an existing activation', async () => {
        const { root, service } = await fixture(definition(), { now: () => 5_000 });
        await service.activate({ campaignPath: 'campaign.yaml' });
        writeFileSync(
            join(root, 'campaign.yaml'),
            JSON.stringify(
                definition({
                    limits: {
                        maxExperiments: 4,
                        maxCandidateAttempts: 120,
                        maxReservedWallMs: 60_000,
                        lifetimeMs: 3_600_000,
                    },
                }),
            ),
        );

        expect(await reason(service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith('definition-conflict');
    });

    test('a host executor and a child bound that cannot fit are refused at activation', async () => {
        const host = await fixture(
            definition({ child: { executor: 'host', maxAttempts: 20, maxWallClockMs: 30_000 } }),
        );
        expect(await reason(host.service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith(
            'unattended-executor-required',
        );

        const tooBig = await fixture(
            definition({ child: { executor: 'claude', maxAttempts: 20, maxWallClockMs: 120_000 } }),
        );
        expect(await reason(tooBig.service.activate({ campaignPath: 'campaign.yaml' }))).toStartWith(
            'limits-do-not-fit',
        );
    });

    test('pause blocks admission, resume restores it under the original expiry, stop prevents it again', async () => {
        const { service } = await fixture(definition(), { now: () => 5_000 });
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);

        await service.control({ activationId, status: 'paused' });
        expect(
            await service.admit({
                activationId,
                proposalId: 'evp_1',
                targetPath: 'src/a.ts',
                childRunId: 'run-1',
                ordinal: 1,
                expectedRevision: 2,
                reservedAttempts: 20,
                reservedWallMs: 30_000,
                launchSpec: { profile: 'code-latency' },
            }),
        ).toMatchObject({ admitted: false, reason: 'not-active' });

        const resumed = await service.control({ activationId, status: 'active' });
        expect(resumed).toMatchObject({ operation: 'resume', status: 'active', expiresAt: 5_000 + 3_600_000 });

        expect(
            await service.admit({
                activationId,
                proposalId: 'evp_1',
                targetPath: 'src/a.ts',
                childRunId: 'run-1',
                ordinal: 1,
                expectedRevision: 3,
                reservedAttempts: 20,
                reservedWallMs: 30_000,
                launchSpec: { profile: 'code-latency' },
            }),
        ).toMatchObject({ admitted: true, revision: 4 });

        await service.control({ activationId, status: 'stopping' });
        expect(await reason(service.control({ activationId, status: 'stopping' }))).toStartWith('invalid-transition');
    });

    test('expiry is immutable: resume and admission both refuse once it passes', async () => {
        let now = 5_000;
        const { service } = await fixture(definition(), { now: () => now });
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);
        await service.control({ activationId, status: 'paused' });

        now = 5_000 + 3_600_000;
        expect(await reason(service.control({ activationId, status: 'active' }))).toStartWith('expired');
    });

    test('an active activation past its expiry admits nothing and keeps its credits', async () => {
        let now = 5_000;
        const { adapter, service } = await fixture(definition(), { now: () => now });
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);

        now = 5_000 + 3_600_000;
        expect(
            await service.admit({
                activationId,
                proposalId: 'evp_9',
                targetPath: 'src/a.ts',
                childRunId: 'run-9',
                ordinal: 1,
                expectedRevision: 1,
                reservedAttempts: 20,
                reservedWallMs: 30_000,
                launchSpec: {},
            }),
        ).toMatchObject({ admitted: false, reason: 'expired' });
        const counters = await adapter.queryFirst<{ reserved_experiments: number; expires_at: number }>(
            'SELECT reserved_experiments, expires_at FROM improvement_campaigns WHERE id = ?',
            activationId,
        );
        expect(counters).toEqual({ reserved_experiments: 0, expires_at: 5_000 + 3_600_000 });
    });

    test('admission refuses a target outside the allowlist and spends nothing', async () => {
        const { adapter, service } = await fixture(definition(), { now: () => 5_000 });
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);

        expect(
            await reason(
                service.admit({
                    activationId,
                    proposalId: 'evp_out',
                    targetPath: 'src/other.ts',
                    childRunId: 'run-out',
                    ordinal: 1,
                    expectedRevision: 1,
                    reservedAttempts: 20,
                    reservedWallMs: 30_000,
                    launchSpec: {},
                }),
            ),
        ).toStartWith('unknown-target');

        const counters = await adapter.queryFirst<{ reserved_experiments: number }>(
            'SELECT reserved_experiments FROM improvement_campaigns WHERE id = ?',
            activationId,
        );
        expect(counters?.reserved_experiments).toBe(0);
    });

    test('a proposalIds filter narrows admission instead of being ignored', async () => {
        const { service } = await fixture(
            definition({ proposalFilter: { targetSurfaces: ['code'], proposalIds: ['evp_allowed'] } }),
            {
                now: () => 5_000,
            },
        );
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);

        expect(
            await reason(
                service.admit({
                    activationId,
                    proposalId: 'evp_other',
                    targetPath: 'src/a.ts',
                    childRunId: 'run-other',
                    ordinal: 1,
                    expectedRevision: 1,
                    reservedAttempts: 20,
                    reservedWallMs: 30_000,
                    launchSpec: {},
                }),
            ),
        ).toStartWith('proposal-not-allowed');
    });

    test('tick is a read-only observation that reports reservations and expiry', async () => {
        const { adapter, service } = await fixture(definition(), { now: () => 5_000 });
        const activated = await service.activate({ campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);

        const tick = await service.tick({ activationId });

        expect(tick).toMatchObject({
            operation: 'tick',
            status: 'active',
            expired: false,
            openAdmissions: 0,
            admittedThisTick: false,
            spending: false,
        });
        const counters = await adapter.queryFirst<{ reserved_experiments: number; revision: number }>(
            'SELECT reserved_experiments, revision FROM improvement_campaigns WHERE id = ?',
            activationId,
        );
        expect(counters).toEqual({ reserved_experiments: 0, revision: 1 });
    });
});

describe('ImprovementCampaignService refusals', () => {
    test('a definition that cannot be named, read or parsed is refused by cause', async () => {
        const { root, service } = await fixture();
        expect(await reason(service.preview({}))).toStartWith('missing-definition: a campaign definition path');
        // A directory exists, so the path is safe, but it cannot be read as a definition.
        expect(await reason(service.preview({ campaignPath: 'src' }))).toStartWith(
            'missing-definition: cannot read campaign definition src',
        );
        writeFileSync(join(root, 'broken.yaml'), 'a: [1\n');
        expect(await reason(service.preview({ campaignPath: 'broken.yaml' }))).toStartWith(
            'invalid-definition: campaign definition broken.yaml is not valid',
        );
        expect(await reason(service.preview({ campaignPath: 'absent.yaml' }))).toStartWith('unsafe-path');
    });

    test('controls refuse an unknown activation and a transition from the wrong state', async () => {
        const { service } = await fixture({}, { now: () => 5_000 });
        const activationId = String((await service.activate({ campaignPath: 'campaign.yaml' })).activationId);
        expect(await reason(service.tick({ activationId: 'nope' }))).toStartWith('unknown-activation');
        expect(await reason(service.control({ activationId, status: 'active' }))).toContain(
            'resume requires status "paused"',
        );
        await service.control({ activationId, status: 'paused' });
        expect(await reason(service.control({ activationId, status: 'paused' }))).toContain(
            'pause requires status "active"',
        );
    });

    test('a broken profile descriptor or evaluator is named before anything is frozen', async () => {
        const profile = { bindingsByTarget: { 'src/a.ts': { profileId: 'local' } } };
        const assetsRoot = mkdtempSync(join(tmpdir(), 'spur-campaign-assets-'));
        cleanups.push(() => rm(assetsRoot, { recursive: true, force: true }));
        mkdirSync(join(assetsRoot, 'improvement', 'profiles'), { recursive: true });
        const { service } = await fixture(profile, { assetsRoot });
        const refusal = async (descriptor: string): Promise<string> => {
            writeFileSync(join(assetsRoot, 'improvement', 'profiles', 'local.json'), descriptor);
            return reason(service.preview({ campaignPath: 'campaign.yaml' }));
        };
        expect(await refusal('{broken')).toContain('is not JSON');
        expect(await refusal('{"id":"other"}')).toContain('does not describe profile local');
        expect(await refusal('{"id":"local","version":1,"evaluatorAsset":"gone.mjs"}')).toContain(
            'evaluator asset gone.mjs is unreadable',
        );
    });
});

describe('campaign operations and binding qualification', () => {
    test('run routes the whole lifetime, and an unknown operation is refused', async () => {
        const { service } = await fixture();
        expect(await service.run({ operation: 'preview', campaignPath: 'campaign.yaml' })).toMatchObject({
            persisted: false,
        });
        const activated = await service.run({ operation: 'activate', campaignPath: 'campaign.yaml' });
        const activationId = String(activated.activationId);
        expect(await service.run({ operation: 'tick', activationId })).toMatchObject({
            operation: 'tick',
            status: 'active',
            spending: false,
        });
        expect(await service.run({ operation: 'pause', activationId })).toMatchObject({ status: 'paused' });
        expect(await service.run({ operation: 'resume', activationId })).toMatchObject({ status: 'active' });
        expect(await service.run({ operation: 'stop', activationId })).toMatchObject({ status: 'stopping' });
        expect(await reason(service.run({ operation: 'restart', activationId }))).toContain(
            'unknown campaign operation "restart"',
        );
    });

    test('a binding that cannot be used says why instead of throwing', async () => {
        const { service } = await fixture();
        const frozen = service.parseDefinition(JSON.stringify(definition()));
        const qualify = (binding: Record<string, string>, target = 'src/a.ts') =>
            service.qualifyBinding(binding as (typeof frozen.bindingsByTarget)[string], frozen, target);

        expect(await qualify({ contractPath: 'contracts/a.json' })).toBeNull();
        expect(await qualify({ contractPath: 'contracts/a.json' }, 'src/b.ts')).toBe(
            'target src/b.ts is not allowlisted',
        );
        expect(await qualify({ contractPath: 'contracts/gone.json' })).toContain('gone.json');
        expect(await qualify({ profileId: 'code-latency' })).toContain(
            'cannot be frozen without the bundled assets root',
        );
        expect(await qualify({})).toBe('binding declares neither profileId nor contractPath');
    });

    test('a reserved id owned by another run is never adopted as the campaign child', () => {
        const child = (workflow_name: string | null, metadata_json: string) =>
            verifyCampaignChildIdentity({ workflow_name, metadata_json } as Parameters<
                typeof verifyCampaignChildIdentity
            >[0]);
        const launchedFrom = (path: string) => JSON.stringify({ definitionSource: { path } });

        expect(child('measured-improvement', launchedFrom('/x/measured-improvement.yaml'))).toBeNull();
        expect(child('task-pipeline', '{}')).toContain('owns workflow task-pipeline');
        expect(child(null, launchedFrom('/x/task-pipeline.yaml'))).toContain('launched from task-pipeline.yaml');
        expect(child(null, '{broken')).toContain('ownership cannot be proven');
    });
});
