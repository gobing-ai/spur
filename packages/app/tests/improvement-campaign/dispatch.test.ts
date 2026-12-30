import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    applyCliMigrations,
    createId,
    EvolutionProposalDao,
    ImprovementCampaignDao,
    RunDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import type { ProcessExecutor, ProcessOptions } from '@gobing-ai/ts-runtime';
import {
    CAMPAIGN_CHILD_WORKFLOW,
    childRunIdFor,
    ImprovementCampaignDispatcher,
} from '../../src/improvement-campaign/dispatch';
import { ImprovementCampaignService } from '../../src/improvement-campaign/service';

/**
 * Dispatch + interruption recovery E2E (I67 R2/R3/R4, task 1540; design §5).
 *
 * Real SQLite file, real project directory, real proposal/admission rows; the only stub is the
 * process executor, so the exact argv the installed CLI would receive is asserted instead of
 * spawning a model-driven child. Every recovery case writes the native run row it is recovering
 * from, so the assertions are about ownership arbitration, not about spawn luck.
 */

interface Spawn {
    command: string;
    args: string[];
    cwd?: string;
    env?: Record<string, string>;
    envMode?: string;
}

class RecordingExecutor implements ProcessExecutor {
    readonly spawns: Spawn[] = [];
    constructor(private readonly exitCode: number | null = 0) {}
    async run(options: ProcessOptions) {
        this.spawns.push({
            command: options.command,
            args: options.args ?? [],
            cwd: options.cwd,
            ...(options.env !== undefined ? { env: options.env } : {}),
            ...(options.envMode !== undefined ? { envMode: options.envMode } : {}),
        });
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: this.exitCode,
            stdout: '{"runId":"stub"}',
            stderr: '',
            durationMs: 1,
        } as never;
    }
    runStreaming(): never {
        throw new Error('not used');
    }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

const NOW = 1_000_000;

function definition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        campaignKey: 'weekly-latency',
        targetAllowlist: ['src/a.ts'],
        proposalFilter: { targetSurfaces: ['code'] },
        bindingsByTarget: { 'src/a.ts': { contractPath: 'contracts/a.json' } },
        limits: { maxExperiments: 3, maxCandidateAttempts: 120, maxReservedWallMs: 60_000, lifetimeMs: 3_600_000 },
        child: { executor: 'claude', maxAttempts: 20, maxWallClockMs: 30_000 },
        ...overrides,
    };
}

interface Fixture {
    root: string;
    db: DbAdapter;
    service: ImprovementCampaignService;
    dispatcher: (
        executor: ProcessExecutor,
        extra?: { cancelChild?: (id: string) => Promise<void> },
    ) => ImprovementCampaignDispatcher;
    activationId: string;
    /** Move the injected clock (expiry and lifetime-fit cases). */
    advance: (ms: number) => void;
    propose: (overrides?: {
        targetPath?: string;
        surface?: string;
        cooldownUntil?: string | null;
        status?: string;
    }) => Promise<string>;
}

async function fixture(overrides: Record<string, unknown> = {}, nowValue = NOW): Promise<Fixture> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-campaign-dispatch-'));
    const root = join(dir, 'project');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'contracts'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'contracts', 'a.json'), '{"metric":"latency"}\n');
    writeFileSync(join(root, 'campaign.yaml'), JSON.stringify(definition(overrides), null, 2));

    const db = await createDbAdapter({ driver: 'bun-sqlite', url: join(dir, 'spur.db') });
    await applyCliMigrations(db);
    cleanups.push(async () => {
        db.close();
        await rm(dir, { recursive: true, force: true });
    });
    let now = nowValue;
    const service = new ImprovementCampaignService({ cwd: root, getDb: async () => db, now: () => now });
    const activated = await service.activate({ campaignPath: 'campaign.yaml' });
    const activationId = String(activated.activationId);

    return {
        root,
        db,
        service,
        activationId,
        advance: (ms: number) => {
            now += ms;
        },
        dispatcher: (executor, extra) =>
            new ImprovementCampaignDispatcher(service, {
                cwd: root,
                getDb: async () => db,
                now: () => now,
                processExecutor: executor,
                ...(extra?.cancelChild !== undefined ? { cancelChild: extra.cancelChild } : {}),
            }),
        propose: async (proposal = {}) => {
            const id = createId('evp');
            await new EvolutionProposalDao(db).insert({
                id,
                source: 'history-anatomy',
                finding_key: `finding-${id}`,
                target_surface: (proposal.surface ?? 'code') as 'code',
                target_path: proposal.targetPath ?? 'src/a.ts',
                autonomy_tier: 2,
                hypothesis: 'trim the hot path',
                expected_delta_json: '{"latency":-10}',
                status: (proposal.status ?? 'queued') as 'queued',
                cooldown_until: proposal.cooldownUntil ?? null,
                evidence_ref: null,
                created_at: '2026-12-01T00:00:00.000Z',
                updated_at: '2026-12-01T00:00:00.000Z',
            });
            return id;
        },
    };
}

/** Write the native run row a cohort of recovery cases is recovering from. */
async function seedChildRun(
    db: DbAdapter,
    runId: string,
    options: { workflow?: string; status?: string; definitionPath?: string } = {},
): Promise<void> {
    await db.run(
        `INSERT INTO runs (id, workspace_id, workflow_name, mode, status, agent, started_at, metadata_json, created_at, updated_at)
         VALUES (?, NULL, ?, 'state-machine', ?, NULL, ?, ?, ?, ?)`,
        runId,
        options.workflow ?? 'measured-improvement',
        options.status ?? 'running',
        NOW,
        JSON.stringify({
            definitionSource: { path: options.definitionPath ?? 'measured-improvement.yaml' },
        }),
        NOW,
        NOW,
    );
}

describe('campaign dispatch (tick)', () => {
    test('admits one in-scope proposal and dispatches the frozen spec as argv', async () => {
        const f = await fixture();
        const proposalId = await f.propose();
        const executor = new RecordingExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.admitted).toEqual({
            admissionId: `${f.activationId}-1`,
            proposalId,
            childRunId: childRunIdFor(f.activationId, 1),
        });
        expect(executor.spawns).toHaveLength(1);
        const [spawn] = executor.spawns;
        expect(spawn?.command).toBe('spur');
        expect(spawn?.args.slice(0, 3)).toEqual(['workflow', 'run', CAMPAIGN_CHILD_WORKFLOW]);
        expect(spawn?.args).toContain('--async');
        expect(spawn?.args[spawn.args.indexOf('--run-id') + 1]).toBe(childRunIdFor(f.activationId, 1));
        const vars = JSON.parse(String(spawn?.args[spawn.args.indexOf('--vars') + 1]));
        // The pinned executor reaches agent.run's `agent`, never left to `auto` routing.
        expect(vars).toMatchObject({ contractPath: 'contracts/a.json', executor: 'claude', agent: 'claude' });
        const preparation = JSON.parse(String(vars.preparationRequest));
        expect(preparation).toMatchObject({
            mode: 'contract',
            runId: childRunIdFor(f.activationId, 1),
            contractPath: 'contracts/a.json',
            lineage: { proposalId },
        });
        expect(spawn?.cwd).toBe(f.root);

        const campaign = await new ImprovementCampaignDao(f.db).findActivation(f.activationId);
        expect(campaign).toMatchObject({ reserved_experiments: 1, reserved_attempts: 20, reserved_wall_ms: 30_000 });
        const experiments = await new ImprovementCampaignDao(f.db).listExperiments(f.activationId);
        expect(experiments[0]).toMatchObject({ proposal_id: proposalId, state: 'launching' });
    });

    test('eligible set excludes cooldown, wrong surface, off-allowlist, claimed and already-admitted proposals', async () => {
        const f = await fixture();
        await f.propose({ cooldownUntil: '2030-01-01T00:00:00.000Z' });
        await f.propose({ surface: 'rule' });
        await f.propose({ targetPath: 'docs/other.md' });
        await f.propose({ status: 'evaluating' });
        const executor = new RecordingExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.admitted).toBeNull();
        expect(tick.skipped).toBe('candidates-skipped');
        expect(tick.skippedDetail.join(' ')).toContain('cooling down');
        expect(tick.skippedDetail.join(' ')).toContain('surface rule not declared');
        expect(tick.skippedDetail.join(' ')).toContain('outside the allowlist');
        expect(executor.spawns).toHaveLength(0);
    });

    test('a remaining lifetime shorter than the child wall bound admits nothing', async () => {
        const f = await fixture();
        await f.propose();
        f.advance(3_600_000 - 10_000);
        const executor = new RecordingExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.skipped).toBe('expired');
        expect(tick.skippedDetail.join(' ')).toContain('maxWallClockMs 30000');
        expect(executor.spawns).toHaveLength(0);
    });

    test('a full candidate window is disclosed as truncated, never silently widened', async () => {
        const f = await fixture({ proposalFilter: { targetSurfaces: ['code'], candidateScanLimit: 1 } });
        await f.propose({ cooldownUntil: '2030-01-01T00:00:00.000Z' });
        await f.propose();

        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });

        expect(tick.scanning).toEqual({ limit: 1, scanned: 1, truncated: true });
        expect(tick.skippedDetail.join(' ')).toContain('candidate window truncated at 1');
    });

    test('a crash before launch relaunches the SAME reserved id, never a new one', async () => {
        const f = await fixture();
        await f.propose();
        const executor = new RecordingExecutor();
        await f.dispatcher(executor).tick({ activationId: f.activationId });
        // Simulate the crash: the spawn never created the native row.
        const firstArgv = executor.spawns[0]?.args.slice();

        const second = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(second.reconciliation[0]).toMatchObject({
            kind: 'launched',
            childRunId: childRunIdFor(f.activationId, 1),
        });
        expect(second.admitted).toBeNull();
        expect(executor.spawns).toHaveLength(2);
        expect(executor.spawns[1]?.args).toEqual(firstArgv ?? []);
        expect(await new ImprovementCampaignDao(f.db).listExperiments(f.activationId)).toHaveLength(1);
    });

    test('a crash after launch before the receipt becomes monitoring, not a relaunch', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1));
        const executor = new RecordingExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.reconciliation[0]).toMatchObject({ kind: 'monitoring' });
        expect(executor.spawns).toHaveLength(0);
        expect(await new ImprovementCampaignDao(f.db).listExperiments(f.activationId)).toMatchObject([
            { state: 'running' },
        ]);
    });

    test('a foreign workflow owning the reserved id blocks the admission instead of replacing it', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1), { workflow: 'task-pipeline' });
        const executor = new RecordingExecutor();

        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });

        expect(tick.reconciliation[0]).toMatchObject({ kind: 'blocked-identity', state: 'blocked' });
        expect(tick.reconciliation[0]?.detail).toContain('task-pipeline');
        expect(executor.spawns).toHaveLength(0);
        expect(
            await new ImprovementCampaignDao(f.db).findOpenExperimentByProposal(await firstProposalId(f)),
        ).toBeDefined();
    });

    test('a paused child is observed, never answered', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1), { status: 'paused' });

        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });

        expect(tick.reconciliation[0]).toMatchObject({ kind: 'paused', state: 'paused' });
    });

    test('expiry and stop both prevent dispatch while keeping the claim visible', async () => {
        const f = await fixture();
        const proposalId = await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1));
        const cancels: string[] = [];

        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        const stopping = await f
            .dispatcher(new RecordingExecutor(), { cancelChild: async (id) => void cancels.push(id) })
            .tick({ activationId: f.activationId });

        expect(cancels).toEqual([childRunIdFor(f.activationId, 1)]);
        expect(stopping.reconciliation[0]).toMatchObject({ kind: 'cancel-requested', state: 'interrupted' });
        expect(stopping.skipped).toBe('stopping');
        const claim = await new ImprovementCampaignDao(f.db).findOpenExperimentByProposal(proposalId);
        expect(claim).toBeDefined();
    });

    test('a cancelled or failed child stays owned for monitoring, never relabelled as done', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1), { status: 'failed' });

        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });

        expect(tick.reconciliation[0]).toMatchObject({ kind: 'monitoring', state: 'running' });
        expect(await new ImprovementCampaignDao(f.db).listExperiments(f.activationId)).toMatchObject([
            { state: 'running' },
        ]);
    });

    test('two concurrent launchers admit exactly one child', async () => {
        const f = await fixture();
        await f.propose();
        const first = new RecordingExecutor();
        const second = new RecordingExecutor();

        const results = await Promise.all([
            f.dispatcher(first).tick({ activationId: f.activationId }),
            f.dispatcher(second).tick({ activationId: f.activationId }),
        ]);

        expect(results.filter((result) => result.admitted !== null)).toHaveLength(1);
        expect(first.spawns.length + second.spawns.length).toBe(1);
        expect(await new ImprovementCampaignDao(f.db).listExperiments(f.activationId)).toHaveLength(1);
    });

    test('the async child launches as a top-level run: the nesting marker is blanked', async () => {
        // A tick runs inside the improvement-campaign workflow, so its process carries
        // SPUR_WORKFLOW_RUN_ACTIVE=1; inheriting it makes the child `workflow run` refuse to start.
        // Blanked explicitly: the executor merges the parent env, so omission alone would inherit '1'.
        const f = await fixture();
        await f.propose();
        const executor = new RecordingExecutor();
        await f.dispatcher(executor).tick({ activationId: f.activationId });
        expect(executor.spawns[0]?.env?.SPUR_WORKFLOW_RUN_ACTIVE).toBe('');
    });

    test('stop during an in-flight launch retains the claim instead of reporting it closed', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        const dao = new ImprovementCampaignDao(f.db);
        // `launching` with no native row: a peer's spawn may still be creating it.
        expect((await dao.listOpenExperiments(f.activationId))[0]?.state).toBe('launching');
        await f.service.control({ activationId: f.activationId, status: 'stopping' });

        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });

        const [row] = await dao.listOpenExperiments(f.activationId);
        expect(row?.state).toBe('launching');
        expect(tick.reconciliation[0]?.state).toBe('launching');
        expect(tick.reconciliation[0]?.detail).toContain('retained');
    });

    test('a failed spawn retains the reserved claim for a same-id retry', async () => {
        const f = await fixture();
        await f.propose();
        const failing = new RecordingExecutor(1);

        const tick = await f.dispatcher(failing).tick({ activationId: f.activationId });

        expect(tick.reconciliation[0]).toMatchObject({ kind: 'absent-relaunchable', state: 'reserved' });
        const campaign = await new ImprovementCampaignDao(f.db).findActivation(f.activationId);
        expect(campaign).toMatchObject({ reserved_experiments: 1 });
        // A `--json` refusal is reported on stdout; the recorded reason must keep it.
        const [row] = await new ImprovementCampaignDao(f.db).listExperiments(f.activationId);
        expect(JSON.parse(String(row?.reconciliation_json))).toMatchObject({ launchStdout: '{"runId":"stub"}' });
    });

    test('a tick without a known activation is refused', async () => {
        const f = await fixture();
        const dispatcher = f.dispatcher(new RecordingExecutor());
        await expect(dispatcher.tick({})).rejects.toThrow('an activationId is required');
        await expect(dispatcher.tick({ activationId: 'nope' })).rejects.toThrow('no campaign activation nope');
    });

    test('a paused activation admits nothing', async () => {
        const f = await fixture();
        await f.propose();
        await f.service.control({ activationId: f.activationId, status: 'paused' });
        const executor = new RecordingExecutor();
        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });
        expect(tick).toMatchObject({ skipped: 'not-active', admitted: null });
        expect(executor.spawns).toHaveLength(0);
    });

    test('an unreadable launch spec blocks the relaunch instead of minting a new id', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor(1)).tick({ activationId: f.activationId });
        await f.db.run("UPDATE improvement_campaign_experiments SET launch_spec_json = '{broken'");
        const executor = new RecordingExecutor();
        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });
        expect(tick.reconciliation[0]).toMatchObject({ kind: 'blocked-identity', state: 'blocked' });
        expect(executor.spawns).toHaveLength(0);
    });

    test('a native run that already owns the reserved id is adopted, not spawned twice', async () => {
        const f = await fixture();
        await f.propose();
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1));
        const executor = new RecordingExecutor();
        const tick = await f.dispatcher(executor).tick({ activationId: f.activationId });
        expect(tick.reconciliation[0]).toMatchObject({ kind: 'monitoring', state: 'running' });
        expect(executor.spawns).toHaveLength(0);
    });

    test('stop closes a reservation that was never launched', async () => {
        const f = await fixture();
        await f.propose();
        await f.dispatcher(new RecordingExecutor(1)).tick({ activationId: f.activationId });
        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        expect(tick.reconciliation[0]).toMatchObject({ kind: 'cancel-requested', state: 'closed' });
    });

    test('a failed cancellation request is reported and the claim retained', async () => {
        const f = await fixture();
        const proposalId = await f.propose();
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunIdFor(f.activationId, 1));
        await f.service.control({ activationId: f.activationId, status: 'stopping' });
        const tick = await f
            .dispatcher(new RecordingExecutor(), {
                cancelChild: async () => {
                    throw new Error('daemon unreachable');
                },
            })
            .tick({ activationId: f.activationId });
        expect(tick.reconciliation[0]?.detail).toContain('cancellation request failed: daemon unreachable');
        expect(await new ImprovementCampaignDao(f.db).findOpenExperimentByProposal(proposalId)).toBeDefined();
    });

    test('a running child that ended stays owned until monitoring settles it', async () => {
        const f = await fixture();
        await f.propose();
        const childRunId = childRunIdFor(f.activationId, 1);
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await seedChildRun(f.db, childRunId);
        await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        await f.db.run("UPDATE runs SET status = 'failed' WHERE id = ?", childRunId);
        const tick = await f.dispatcher(new RecordingExecutor()).tick({ activationId: f.activationId });
        expect(tick.reconciliation[0]).toMatchObject({ kind: 'interrupted', state: 'running' });
    });
});

/** The single proposal id a fixture has admitted so far. */
async function firstProposalId(f: Fixture): Promise<string> {
    const experiments = await new ImprovementCampaignDao(f.db).listExperiments(f.activationId);
    return String(experiments[0]?.proposal_id ?? '');
}

void RunDao;
