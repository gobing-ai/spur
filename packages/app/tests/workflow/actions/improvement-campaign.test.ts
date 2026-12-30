import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ProcessExecutor, ProcessOptions } from '@gobing-ai/ts-runtime';
import { ImprovementCampaignActionRunner } from '../../../src/workflow/actions/improvement-campaign';

/**
 * The campaign builtin as the `improvement-campaign` workflow sees it (I67 task 1539): a transport
 * that reports the service's decision — success with its result vars, or `ok:false` carrying the
 * refusal code that routes the workflow to `failed`.
 */

/** A throwaway project with one allowlisted target, one binding file and a campaign definition. */
async function setup(): Promise<{
    root: string;
    db: Awaited<ReturnType<typeof createDbAdapter>>;
    done: () => Promise<void>;
}> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-campaign-action-'));
    const root = join(dir, 'project');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'contracts'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'contracts', 'a.json'), '{"metric":"latency"}\n');
    writeFileSync(
        join(root, 'campaign.yaml'),
        JSON.stringify({
            schemaVersion: 1,
            campaignKey: 'weekly-latency',
            targetAllowlist: ['src/a.ts'],
            proposalFilter: { targetSurfaces: ['code'] },
            bindingsByTarget: { 'src/a.ts': { contractPath: 'contracts/a.json' } },
            limits: { maxExperiments: 3, maxCandidateAttempts: 120, maxReservedWallMs: 60_000, lifetimeMs: 3_600_000 },
            child: { executor: 'claude', maxAttempts: 20, maxWallClockMs: 30_000 },
        }),
    );
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: join(dir, 'spur.db') });
    await applyCliMigrations(db);
    return {
        root,
        db,
        done: async () => {
            db.close();
            await rm(dir, { recursive: true, force: true });
        },
    };
}

describe('ImprovementCampaignActionRunner', () => {
    test('a successful operation reports its result vars; a refusal returns ok:false with the code', async () => {
        const { root, db, done } = await setup();
        try {
            const runner = new ImprovementCampaignActionRunner({ getDb: async () => db, now: () => 5_000 });
            const ok = await runner.execute({ operation: 'activate', campaignPath: 'campaign.yaml' }, {
                workdir: root,
                vars: {},
            } as never);
            expect(ok.ok).toBe(true);
            expect(ok.setVars).toMatchObject({ __campaignOperation: 'activate', __campaignStatus: 'active' });
            expect(String(ok.setVars?.__campaignActivationId)).toStartWith('imc_');

            const refused = await runner.execute({ operation: 'pause', activationId: 'imc_missing' }, {
                workdir: root,
                vars: {},
            } as never);
            expect(refused).toMatchObject({ ok: false, data: { code: 'unknown-activation' } });
        } finally {
            await done();
        }
    });

    test('an undefined operation defaults to the inert preview', async () => {
        const { root, db, done } = await setup();
        try {
            const runner = new ImprovementCampaignActionRunner({ getDb: async () => db, now: () => 5_000 });
            const preview = await runner.execute({ campaignPath: 'campaign.yaml' }, {
                workdir: root,
                vars: {},
            } as never);
            expect(preview).toMatchObject({ ok: true, data: { operation: 'preview', persisted: false } });
        } finally {
            await done();
        }
    });

    test('a tick launches the child with the invoking CLI the workflow passes, not PATH spur', async () => {
        const { root, db, done } = await setup();
        try {
            const commands: string[] = [];
            const processExecutor = {
                run: async (options: ProcessOptions) => {
                    commands.push(options.command);
                    return { exitCode: 0, stdout: '', stderr: '' };
                },
            } as unknown as ProcessExecutor;
            const runner = new ImprovementCampaignActionRunner({
                getDb: async () => db,
                now: () => 5_000,
                processExecutor,
                spurBin: 'spur',
            });
            const context = { workdir: root, vars: {} } as never;
            const activated = await runner.execute({ operation: 'activate', campaignPath: 'campaign.yaml' }, context);
            const activationId = String(activated.setVars?.__campaignActivationId);
            await db.run(
                `INSERT INTO evolution_proposals VALUES ('p1','e2e','fk','code','src/a.ts',2,'h','{}','queued',NULL,NULL,?,?)`,
                '2026-12-01T00:00:00.000Z',
                '2026-12-01T00:00:00.000Z',
            );

            await runner.execute({ operation: 'tick', activationId, spurBin: '/opt/bun /repo/cli.ts' }, context);

            expect(commands).toEqual(['/opt/bun']);
        } finally {
            await done();
        }
    });

    test('an unavailable database is an internal error, not a policy refusal', async () => {
        const { root, done } = await setup();
        try {
            const runner = new ImprovementCampaignActionRunner({
                getDb: async () => {
                    throw new Error('database is locked');
                },
                assetsRoot: join(root, 'assets'),
                improvement: { profiles: {} },
            });
            const failed = await runner.execute({ operation: 'activate', campaignPath: 'campaign.yaml' }, {
                workdir: root,
                vars: {},
            } as never);
            expect(failed).toMatchObject({
                ok: false,
                error: 'improvement-campaign activate: database is locked',
                data: { code: 'internal-error' },
            });
            // No 'refused' status: the operator must not read an outage as a policy decision.
            expect(failed.setVars).toBeUndefined();
        } finally {
            await done();
        }
    });
});
