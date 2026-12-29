/**
 * 1740 quota decision wiring in AgentRunExecutor (task 1741 coverage): a quota exhaustion either
 * climbs to the next tier with a durable climb row, waits for a near reset (quotaWait), or asks
 * when the batch climb cap is used. The policy decisions themselves live in stage-routing.test.ts.
 */
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentConfigSchema, type RoutingPolicy } from '@gobing-ai/spur-config';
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

async function setup(routing: RoutingPolicy) {
    const db = await createMigratedDb({ url: ':memory:' });
    const cwd = mkdtempSync(join(tmpdir(), 'spur-quota-routing-'));
    const output = { write: () => {}, error: () => {} };
    const service = new AgentService({
        cwd,
        env: {},
        getDb: async () => db,
        output,
        agentConfig: {
            routing,
            executors: [
                { name: 'codex-n', agent: 'codex', model: 'gpt-test', tier: 'capable-1', disabled: false },
                { name: 'pi-c', agent: 'pi', model: 'gemini-test', tier: 'capable-2', disabled: false },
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
});
