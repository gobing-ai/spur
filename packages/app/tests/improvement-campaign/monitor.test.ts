import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    applyCliMigrations,
    createId,
    EvolutionProposalDao,
    EvolutionTrialDao,
    ImprovementCampaignDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import type { ProcessExecutor, ProcessOptions } from '@gobing-ai/ts-runtime';
import { childRunIdFor, ImprovementCampaignDispatcher } from '../../src/improvement-campaign/dispatch';
import { ImprovementCampaignMonitor } from '../../src/improvement-campaign/monitor';
import { ImprovementCampaignService } from '../../src/improvement-campaign/service';

/**
 * Monitoring E2E (I67 R1/R2/R3, task 1541; design §6).
 *
 * Real SQLite + real project directory. The monitor only READS the owners, so each case writes the
 * owner evidence it is projecting from — a native run row, an I66 trial, a proposal status — and the
 * assertions are about what the campaign may conclude (and which claims it may release).
 */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

const NOW = 2_000_000;

class SilentExecutor implements ProcessExecutor {
    readonly spawns: ProcessOptions[] = [];
    async run(options: ProcessOptions) {
        this.spawns.push(options);
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: 0,
            stdout: '{}',
            stderr: '',
            durationMs: 1,
        } as never;
    }
    runStreaming(): never {
        throw new Error('not used');
    }
}

interface Fixture {
    db: DbAdapter;
    service: ImprovementCampaignService;
    dispatcher: (executor: ProcessExecutor) => ImprovementCampaignDispatcher;
    monitor: ImprovementCampaignMonitor;
    activationId: string;
    proposalId: string;
    childRunId: string;
    advance: (ms: number) => void;
    seedChild: (status: string, workflow?: string) => Promise<void>;
    seedTrial: (outcome: string) => Promise<void>;
    setProposalStatus: (status: string) => Promise<void>;
    claimState: () => Promise<string | undefined>;
}

async function fixture(): Promise<Fixture> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-campaign-monitor-'));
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
    cleanups.push(async () => {
        db.close();
        await rm(dir, { recursive: true, force: true });
    });
    let now = NOW;
    const service = new ImprovementCampaignService({ cwd: root, getDb: async () => db, now: () => now });
    const activated = await service.activate({ campaignPath: 'campaign.yaml' });
    const activationId = String(activated.activationId);
    const proposalId = createId('evp');
    await new EvolutionProposalDao(db).insert({
        id: proposalId,
        source: 'history-anatomy',
        finding_key: 'finding',
        target_surface: 'code',
        target_path: 'src/a.ts',
        autonomy_tier: 2,
        hypothesis: 'trim the hot path',
        expected_delta_json: '{"latency":-10}',
        status: 'queued',
        cooldown_until: null,
        evidence_ref: null,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
    });
    const dispatcher = (executor: ProcessExecutor) =>
        new ImprovementCampaignDispatcher(service, {
            cwd: root,
            getDb: async () => db,
            now: () => now,
            processExecutor: executor,
        });
    await dispatcher(new SilentExecutor()).tick({ activationId });
    const childRunId = childRunIdFor(activationId, 1);
    return {
        db,
        service,
        dispatcher,
        monitor: new ImprovementCampaignMonitor({ getDb: async () => db, now: () => now }),
        activationId,
        proposalId,
        childRunId,
        advance: (ms: number) => {
            now += ms;
        },
        seedChild: async (status: string, workflow = 'measured-improvement') => {
            await db.run(
                `INSERT INTO runs (id, workspace_id, workflow_name, mode, status, agent, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, NULL, ?, 'state-machine', ?, NULL, ?, ?, ?, ?)`,
                childRunId,
                workflow,
                status,
                NOW,
                JSON.stringify({ definitionSource: { path: 'measured-improvement.yaml' } }),
                NOW,
                NOW,
            );
        },
        seedTrial: async (outcome: string) => {
            await new EvolutionTrialDao(db).insert({
                id: createId('evt'),
                proposal_id: proposalId,
                run_id: childRunId,
                measured_delta_json: '{"latency":-12}',
                outcome: outcome as 'promoted',
                created_at: '2026-12-02T00:00:00.000Z',
            });
        },
        setProposalStatus: async (status: string) => {
            await db.run('UPDATE evolution_proposals SET status = ? WHERE id = ?', status, proposalId);
        },
        claimState: async () => {
            const row = await new ImprovementCampaignDao(db).findOpenExperimentByProposal(proposalId);
            return row?.state;
        },
    };
}

describe('campaign monitoring', () => {
    test('an unknown activation projects as unknown and grants nothing', async () => {
        const f = await fixture();
        expect(await f.monitor.project({ activationId: 'nope' })).toMatchObject({
            status: 'unknown',
            rows: [],
            spending: false,
            admitAllowed: false,
        });
    });

    test('a live child projects as running and keeps its claim', async () => {
        const f = await fixture();
        await f.seedChild('running');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report).toMatchObject({ operation: 'monitor', spending: false, admitAllowed: true });
        expect(report.rows[0]).toMatchObject({ outcome: 'running', action: 'retain' });
        expect(await f.claimState()).toBeDefined();
    });

    test('a done child without a decision awaits adoption instead of closing the claim', async () => {
        const f = await fixture();
        await f.seedChild('done');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'awaiting-decision', action: 'retain' });
        expect(report.rows[0]?.detail).toContain('not an adoption');
        expect(await f.claimState()).toBeDefined();
    });

    test('an I66 adoption decision settles the claim without the campaign applying anything', async () => {
        const f = await fixture();
        await f.seedChild('done');
        await f.seedTrial('promoted');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'adopted', action: 'close' });
        expect(await f.claimState()).toBeUndefined();
        const campaign = await new ImprovementCampaignDao(f.db).findActivation(f.activationId);
        // Monitoring never spends and never refunds.
        expect(campaign).toMatchObject({ reserved_experiments: 1, reserved_attempts: 20 });
    });

    test('a rejected decision settles the claim; a bare child failure does not', async () => {
        const rejected = await fixture();
        await rejected.seedChild('done');
        await rejected.seedTrial('rejected');
        expect((await rejected.monitor.project({ activationId: rejected.activationId })).rows[0]).toMatchObject({
            outcome: 'rejected',
            action: 'close',
        });

        const failed = await fixture();
        await failed.seedChild('failed');
        const failedReport = await failed.monitor.project({ activationId: failed.activationId });
        expect(failedReport.rows[0]).toMatchObject({ outcome: 'inconclusive', action: 'retain' });
        expect(await failed.claimState()).toBeDefined();
    });

    test('a foreign workflow owning the reserved id blocks instead of settling', async () => {
        const f = await fixture();
        await f.seedChild('done', 'task-pipeline');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'blocked', action: 'retain' });
        expect(report.rows[0]?.detail).toContain('task-pipeline');
    });

    test('a paused child is reported, never answered, and keeps its claim', async () => {
        const f = await fixture();
        await f.seedChild('paused');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'paused', action: 'retain' });
        expect(await f.claimState()).toBeDefined();
    });

    test('cancel requested but still running is cleanup-pending, not a settled claim', async () => {
        const f = await fixture();
        await f.seedChild('running');
        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        const tick = await f.dispatcher(new SilentExecutor()).tick({ activationId: f.activationId });

        // Stop requested, native owner reports the child terminal → the claim is released without
        // inventing an outcome; process cleanup stays the native owner's report.
        expect(tick.skipped).toBe('stopping');
        expect(tick.monitoring[0]).toMatchObject({ outcome: 'cleanup-pending', action: 'close' });
        expect(tick.monitoring[0]?.evidence.cancelRequested).toBe(true);
        expect(tick.monitoring[0]?.detail).toContain('no outcome was invented');
        expect(await f.claimState()).toBeUndefined();
        // Monitoring after the settlement reports nothing left to own — and still never spends.
        const after = await f.monitor.project({ activationId: f.activationId });
        expect(after.rows).toHaveLength(0);
        expect(after.admitAllowed).toBe(false);
    });

    test('a stopped lifetime closes once its last claim settles, freeing the campaign key', async () => {
        const f = await fixture();
        await f.seedChild('running');
        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        const tick = await f.dispatcher(new SilentExecutor()).tick({ activationId: f.activationId });
        expect(tick.monitoring[0]).toMatchObject({ outcome: 'cleanup-pending', action: 'close' });

        const report = await f.monitor.project({ activationId: f.activationId });
        expect(report.rows).toHaveLength(0);
        expect(report.status).toBe('closed');
        expect(report.admitAllowed).toBe(false);

        // The campaign key is free again: a new activation is a fresh explicit operator decision.
        const reactivated = await f.service.activate({ campaignPath: 'campaign.yaml' });
        expect(reactivated).toMatchObject({ operation: 'activate', replayed: false, status: 'active' });
    });

    test('a stopped lifetime with a retained claim stays open instead of closing', async () => {
        const f = await fixture();
        await f.seedChild('running');
        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        // Cancellation requested but the native child is still running: cleanup is unreconciled, so
        // the claim (and the lifetime) must stay open rather than closing on an assumption.
        await new ImprovementCampaignDao(f.db).setExperimentState({
            id: `${f.activationId}-1`,
            state: 'interrupted',
            reconciliationJson: JSON.stringify({ cancelRequested: true, childStatus: 'running' }),
            now: NOW,
        });

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'cleanup-pending', action: 'retain' });
        expect(report.status).toBe('stopping');
    });

    test('monitoring stays available and non-spending after expiry', async () => {
        const f = await fixture();
        await f.seedChild('paused');
        f.advance(3_600_000);
        const executor = new SilentExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.skipped).toBe('expired');
        expect(tick.monitoring[0]).toMatchObject({ outcome: 'paused' });
        expect(executor.spawns).toHaveLength(0);
        const campaign = await new ImprovementCampaignDao(f.db).findActivation(f.activationId);
        expect(campaign).toMatchObject({ reserved_experiments: 1, expires_at: NOW + 3_600_000 });
    });

    test('repeated ticks never recruit a second child or reactivate an exhausted lifetime', async () => {
        const f = await fixture();
        await f.seedChild('running');
        const executor = new SilentExecutor();

        for (let i = 0; i < 3; i += 1) await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(executor.spawns).toHaveLength(0);
        expect(await new ImprovementCampaignDao(f.db).listExperiments(f.activationId)).toHaveLength(1);
    });

    test('a proposal already decided by its own status settles without a trial row', async () => {
        const f = await fixture();
        await f.seedChild('done');
        await f.setProposalStatus('promoted');

        const report = await f.monitor.project({ activationId: f.activationId });

        expect(report.rows[0]).toMatchObject({ outcome: 'adopted', action: 'close' });
        expect(await f.claimState()).toBeUndefined();
    });
});
