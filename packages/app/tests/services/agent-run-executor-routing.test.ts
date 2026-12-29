/**
 * 1740 quota decision wiring in AgentRunExecutor (task 1741 coverage): a quota exhaustion either
 * climbs to the next tier with a durable climb row, waits for a near reset (quotaWait), or asks
 * when the batch climb cap is used. The policy decisions themselves live in stage-routing.test.ts.
 */
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentConfigSchema, type AgentExecutorConfig, type RoutingPolicy } from '@gobing-ai/spur-config';
import { AgentExecutorUpdateDao, createMigratedDb, SystemEventDao } from '@gobing-ai/spur-domain';
import { NodeProcessExecutor, type ProcessOptions, type ProcessResult } from '@gobing-ai/ts-runtime';
import { type AgentRunDeps, AgentService } from '../../src/index';

const originalRun = NodeProcessExecutor.prototype.run;
afterEach(() => {
    NodeProcessExecutor.prototype.run = originalRun;
});

function ok(options: ProcessOptions, stdout = ''): ProcessResult {
    return { command: options.command, args: options.args ?? [], exitCode: 0, stdout, stderr: '', durationMs: 1 };
}

function stubSpawn(behave: (options: ProcessOptions) => ProcessResult): void {
    NodeProcessExecutor.prototype.run = async (options: ProcessOptions) => behave(options);
}

function quotaDeps(): AgentRunDeps {
    const probe = { name: 'pi', installed: true, version: '1.0.0', channels: [], error: null };
    return {
        detector: { detectOne: mock(() => Promise.resolve(probe)) } as unknown as AgentRunDeps['detector'],
        doctorRunner: {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'pi',
                    installed: true,
                    version: '1.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 1,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'],
    };
}

const DEFAULT_ROUTING = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;

function policy(overrides: Partial<RoutingPolicy['quota']> = {}): RoutingPolicy {
    return { ...DEFAULT_ROUTING, quota: { ...DEFAULT_ROUTING.quota, ...overrides } };
}

async function setup(
    routing: RoutingPolicy,
    codex: Partial<AgentExecutorConfig> = {},
    pi: Partial<AgentExecutorConfig> = {},
) {
    const db = await createMigratedDb({ url: ':memory:' });
    const cwd = mkdtempSync(join(tmpdir(), 'spur-quota-routing-'));
    const output = { write: () => {}, error: () => {} };
    const service = new AgentService({
        cwd,
        env: {},
        getDb: async () => db,
        output,
        roles: new Map([['coder', { tier: 'standard', stages: ['implement'] }]]),
        agentConfig: {
            routing,
            executors: [
                { name: 'codex-n', agent: 'codex', model: 'gpt-test', tier: 'capable-1', disabled: false, ...codex },
                { name: 'pi-c', agent: 'pi', model: 'gemini-test', tier: 'capable-2', disabled: false, ...pi },
            ],
        },
    });
    const flags: Record<string, string | boolean> = {
        agent: 'auto',
        stage: 'implement',
        taskPriority: 'P0',
        taskComplexity: 'normal',
        'run-id': 'run-quota-routing-1',
        batchId: 'batch-quota-routing-1',
    };
    return { db, service, flags };
}

describe('AgentRunExecutor quota decision (1740)', () => {
    test('a quota exhaustion climbs to the next tier and records one durable climb row', async () => {
        const { db, service, flags } = await setup(policy());
        let calls = 0;
        stubSpawn((options) => {
            calls += 1;
            if (calls === 1) {
                return { ...ok(options), exitCode: 1, stderr: 'Error: rate limit exceeded (429)' };
            }
            return ok(options, 'done');
        });
        const result = await service.runTraced('work', flags, quotaDeps());
        expect(result.exitCode).toBe(0);
        const dao = new SystemEventDao(db);
        expect(await dao.countQuotaClimbs('batch-quota-routing-1')).toBe(1);
        const climbs = await dao.listQuotaClimbs('batch-quota-routing-1');
        expect(climbs[0]).toMatchObject({
            stage: 'implement',
            fromTier: 'capable-1',
            toTier: 'capable-2',
        });
    });

    test('a lower-priority quota exhaustion with a near reset returns a quotaWait instead of climbing', async () => {
        const { db, service, flags } = await setup(policy());
        const until = new Date(Date.now() + 10 * 60_000).toISOString();
        await new AgentExecutorUpdateDao(db).recordObservation({
            project_id: '.',
            executor_name: 'codex-n',
            observation_id: 'obs-reset',
            observed_at: '2026-12-29T00:00:00.000Z',
            agent: 'codex',
            model: 'gpt-test',
            disabled: true,
            owner: 'quota',
            layer: 'project',
            resets_at: until,
        });
        flags.taskPriority = 'P3';
        stubSpawn((options) => ({ ...ok(options), exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }));
        const result = await service.runTraced('work', flags, quotaDeps());
        expect(result.exitCode).toBe(2);
        expect(result.quotaWait?.until).toBe(until);
        expect(result.quotaWait?.stage).toBe('implement');
        expect(await new SystemEventDao(db).countQuotaClimbs('batch-quota-routing-1')).toBe(0);
    });

    test('an exhausted climb cap denies the climb and asks', async () => {
        const { db, service, flags } = await setup(policy({ max_climbs: 0 }));
        stubSpawn((options) => ({ ...ok(options), exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }));
        const result = await service.runTraced('work', flags, quotaDeps());
        expect(result.exitCode).toBe(2);
        expect(result.message ?? '').toContain('climb cap reached');
        expect(await new SystemEventDao(db).countQuotaClimbs('batch-quota-routing-1')).toBe(0);
    });

    // Floor-tier executors already marked out of quota before the run starts.
    const outOfQuota = (resets_at?: string) => ({
        disabled: {
            owner: 'quota' as const,
            since: '2026-12-29T00:00:00.000Z',
            reason: 'test',
            ...(resets_at !== undefined ? { resets_at } : {}),
        },
    });
    const routed = { role: 'coder', routeStage: 'implement' };
    const soon = () => new Date(Date.now() + 10 * 60_000).toISOString();

    test('a floor tier already out of quota is a recorded climb, once per stage', async () => {
        const { db, service, flags } = await setup(policy(), outOfQuota());
        delete flags.stage;
        stubSpawn((options) => ok(options, 'done'));
        const first = await service.runTraced('work', { ...flags, ...routed }, quotaDeps());
        expect(first.exitCode).toBe(0);
        const dao = new SystemEventDao(db);
        expect((await dao.listQuotaClimbs('batch-quota-routing-1'))[0]).toMatchObject({
            stage: 'implement',
            fromExecutor: 'codex-n',
            fromTier: 'capable-1',
            toTier: 'capable-2',
        });
        // The same run resuming on its climbed pin neither pays nor asks again.
        await service.runTraced(
            'work',
            { ...flags, ...routed, agent: 'pi-c', pinResolved: 'true', autoPin: 'true' },
            quotaDeps(),
        );
        expect(await dao.countQuotaClimbs('batch-quota-routing-1')).toBe(1);
    });

    test('a floor tier already out of quota obeys the cap and the near reset before any dispatch', async () => {
        let spawned = 0;
        stubSpawn((options) => {
            spawned += 1;
            return ok(options, 'done');
        });
        const capped = await setup(policy({ max_climbs: 0 }), outOfQuota());
        delete capped.flags.stage;
        const asked = await capped.service.runTraced('work', { ...capped.flags, ...routed }, quotaDeps());
        expect(asked.message ?? '').toContain('climb cap reached');
        const until = soon();
        const near = await setup(policy(), outOfQuota(until));
        delete near.flags.stage;
        const waited = await near.service.runTraced(
            'work',
            { ...near.flags, ...routed, taskPriority: 'P3' },
            quotaDeps(),
        );
        expect(waited.quotaWait?.until).toBe(until);
        expect(spawned).toBe(0);
    });

    test('an operator pin above the floor is never treated as a climb', async () => {
        const { db, service, flags } = await setup(policy({ max_climbs: 0 }), outOfQuota());
        delete flags.stage;
        stubSpawn((options) => ok(options, 'done'));
        const result = await service.runTraced(
            'work',
            { ...flags, ...routed, agent: 'pi-c', pinResolved: 'true' },
            quotaDeps(),
        );
        expect(result.exitCode).toBe(0);
        expect(await new SystemEventDao(db).countQuotaClimbs('batch-quota-routing-1')).toBe(0);
    });

    test('a floor tier with no configured executor is a gap: reported, not charged to the cap', async () => {
        const { db, service, flags } = await setup(policy({ max_climbs: 0 }), { tier: 'capable-3' });
        delete flags.stage;
        stubSpawn((options) => ok(options, 'done'));
        const result = await service.runTraced('work', { ...flags, ...routed }, quotaDeps());
        expect(result.exitCode).toBe(0);
        expect(result.invocation?.routeReason).toBe('no-executor-at-tier');
        expect(await new SystemEventDao(db).countQuotaClimbs('batch-quota-routing-1')).toBe(0);
    });

    test('nothing above the exhausted tier waits for the earliest reset, else asks', async () => {
        const until = soon();
        const near = await setup(policy(), outOfQuota(until), { disabled: true });
        delete near.flags.stage;
        stubSpawn((options) => ok(options, 'done'));
        const waited = await near.service.runTraced('work', { ...near.flags, ...routed }, quotaDeps());
        expect(waited.quotaWait?.until).toBe(until);
        // Same outcome when the exhaustion is only discovered by the dispatch itself.
        const live = await setup(policy(), {}, { disabled: true });
        delete live.flags.stage;
        stubSpawn((options) => ({ ...ok(options), exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }));
        const asked = await live.service.runTraced('work', { ...live.flags, ...routed }, quotaDeps());
        expect(asked.message ?? '').toContain('no higher tier available');
    });

    test('a quota climb is recorded against the routed stage', async () => {
        const { db, service, flags } = await setup(policy());
        let calls = 0;
        stubSpawn((options) => {
            calls += 1;
            return calls === 1
                ? { ...ok(options), exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }
                : ok(options, 'done');
        });
        await service.runTraced('work', { ...flags, routeStage: 'repair', repairs: '1' }, quotaDeps());
        const climbs = await new SystemEventDao(db).listQuotaClimbs('batch-quota-routing-1');
        expect(climbs.map((climb) => climb.stage)).toEqual(['repair']);
    });
});
