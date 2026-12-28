import { afterAll, afterEach, describe, expect, mock, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinationRunDao, createMigratedDb, RunSessionDao } from '@gobing-ai/spur-domain';
import type { TurnOutcome } from '@gobing-ai/ts-ai-runner';
import { NodeProcessExecutor, type ProcessOptions, type ProcessResult } from '@gobing-ai/ts-runtime';
import { type AgentExecutionEvent, type AgentRunDeps, AgentService, RunSessionObserver } from '../../src/index';
import {
    PidObservingProcessExecutor,
    RolePropagatingProcessExecutor,
    TURN_OUTCOME_UNKNOWN_SIGNAL,
} from '../../src/services/agent-run-executor';

// A run writes `.spur/` under its cwd; a shared `/tmp/.spur` makes later runs treat `/tmp` as a project.
const TEST_CWD = mkdtempSync(join(tmpdir(), 'spur-test-cwd-'));
afterAll(() => rmSync(TEST_CWD, { recursive: true, force: true }));

// AgentRunExecutor (the `spur agent run` dispatch core) and the two process executors it dispatches
// through. The executor tests run real (tiny) subprocesses: the behaviour under test is the spawn
// hook and the child env.

const buffered = { output: { mode: 'buffered' as const } };

describe('PidObservingProcessExecutor', () => {
    test('publishes the spawned pid and still runs the caller onSpawn', async () => {
        const published: number[] = [];
        const callerSeen: number[] = [];
        const executor = new PidObservingProcessExecutor(buffered, (pid) => published.push(pid));
        const result = await executor.run({
            command: 'sh',
            args: ['-c', 'exit 0'],
            onSpawn: (pid) => callerSeen.push(pid),
        });
        expect(result.exitCode).toBe(0);
        expect(published).toHaveLength(1);
        expect(published[0]).toBeGreaterThan(0);
        expect(callerSeen).toEqual(published);
    });
});

describe('RolePropagatingProcessExecutor', () => {
    const printEnv = { command: 'sh', args: ['-c', 'printf "%s|%s" "$SPUR_ROLE" "$SPUR_SPEC_ID"'] };

    test('stamps SPUR_ROLE and SPUR_SPEC_ID into the child env, keeping caller env', async () => {
        const executor = new RolePropagatingProcessExecutor(buffered, () => {});
        executor.setRoleEnv('reviewer');
        executor.setSpecIdEnv('member-7');
        const result = await executor.run({
            command: 'sh',
            args: ['-c', 'printf "%s|%s|%s" "$SPUR_ROLE" "$SPUR_SPEC_ID" "$KEEP_ME"'],
            env: { KEEP_ME: 'kept', SPUR_ROLE: 'stale-parent-role' },
        });
        expect(result.stdout).toBe('reviewer|member-7|kept');
    });

    test('an undefined role/spec id strips a stale parent value to empty', async () => {
        const executor = new RolePropagatingProcessExecutor(buffered, () => {});
        executor.setRoleEnv('coder');
        executor.setRoleEnv(undefined);
        executor.setSpecIdEnv(undefined);
        const result = await executor.run({ ...printEnv, env: { SPUR_ROLE: 'parent', SPUR_SPEC_ID: 'parent' } });
        expect(result.stdout).toBe('|');
    });
});

// ---------------------------------------------------------------------------
// AgentRunExecutor wiring through the real AiRunner → dispatch executor chain.
// Only the bottom NodeProcessExecutor.run is stubbed, so the pid/role executors
// and every closure executeRun hands them run for real.
// ---------------------------------------------------------------------------

const originalRun = NodeProcessExecutor.prototype.run;
afterEach(() => {
    NodeProcessExecutor.prototype.run = originalRun;
});

function resolutionDeps(): AgentRunDeps {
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

function stubSpawn(behave: (options: ProcessOptions) => Promise<ProcessResult>): ProcessOptions[] {
    const seen: ProcessOptions[] = [];
    NodeProcessExecutor.prototype.run = async (options: ProcessOptions) => {
        seen.push(options);
        return behave(options);
    };
    return seen;
}

function ok(options: ProcessOptions, stdout = ''): ProcessResult {
    return { command: options.command, args: options.args ?? [], exitCode: 0, stdout, stderr: '', durationMs: 1 };
}

describe('AgentRunExecutor dispatch wiring', () => {
    test('a failed warm attempt does not bind the later cold executor to its session', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-warm-escalation-history-'));
        const registry = { active: new Map<string, number>(), overlapped: new Set<string>() };
        const runId = '11111111-1111-4111-8111-000000001556';
        const nativeId = '22222222-2222-4222-8222-000000001555';
        const output = { write: () => {}, error: () => {} };
        try {
            const seen = stubSpawn(async (options) => {
                const root = join(cwd, '.codex/sessions');
                mkdirSync(root, { recursive: true });
                writeFileSync(
                    join(root, `rollout-2026-12-08-${nativeId}.jsonl`),
                    `${JSON.stringify({ type: 'session_meta', payload: { id: nativeId } })}\n`,
                );
                return ok(options, 'cold work done');
            });
            const service = new AgentService({
                cwd,
                env: {},
                getDb: async () => db,
                output,
                agentConfig: {
                    executors: [
                        { name: 'warm-first', agent: 'pi', tier: 'standard', disabled: false },
                        { name: 'cold-next', agent: 'codex', tier: 'capable-1', disabled: false },
                    ],
                },
            });
            const dispatched: string[] = [];
            const result = await service.runTraced(
                'work',
                { agent: 'auto', stage: 'implement' },
                {
                    ...resolutionDeps(),
                    sessionObserverFactory: (observedRunId) =>
                        new RunSessionObserver({
                            runId: observedRunId,
                            getDb: async () => db,
                            output,
                            registry,
                            home: cwd,
                            cwd,
                        }),
                },
                {
                    correlation: { runId, executionId: 'warm-to-cold' },
                    heartbeatMs: 0,
                    dispatchTurn: async (context) => {
                        dispatched.push(context.agent);
                        if (context.agent !== 'pi') return { kind: 'fallback', reason: 'unsupported-agent' };
                        return {
                            kind: 'warm',
                            outcome: {
                                kind: 'failure',
                                turnId: 'failed-warm',
                                nativeSessionId: 'failed-pi-session',
                                correlation: context.correlation,
                                startedAt: new Date().toISOString(),
                                terminalAt: new Date().toISOString(),
                                reason: 'Error: rate limit exceeded (429)',
                                finalText: 'Error: rate limit exceeded (429)',
                            },
                        };
                    },
                },
            );
            expect(result.exitCode).toBe(0);
            expect(dispatched).toEqual(['pi', 'codex']);
            expect(seen).toHaveLength(1);
            expect(await new RunSessionDao(db).getByRunId(runId)).toMatchObject([
                { source: 'codex', session_id: nativeId, exactness: 'exact', mechanism: 'observed' },
            ]);
            expect(registry.active.size).toBe(0);
        } finally {
            await db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test.each(['success', 'outcome-unknown'] as const)(
        'binds the native warm session exactly after %s without filesystem inference',
        async (kind) => {
            const db = await createMigratedDb({ url: ':memory:' });
            const cwd = mkdtempSync(join(tmpdir(), 'spur-warm-history-'));
            const registry = { active: new Map<string, number>(), overlapped: new Set<string>() };
            const runId = '11111111-1111-4111-8111-000000001555';
            const output = { write: () => {}, error: () => {} };
            try {
                const seen = stubSpawn(async () => {
                    throw new Error('warm work must not spawn');
                });
                const service = new AgentService({ cwd, env: {}, getDb: async () => db, output });
                const result = await service.runTraced(
                    'work',
                    { agent: 'pi', 'run-id': runId, 'session-dir': join(cwd, 'native-history') },
                    {
                        ...resolutionDeps(),
                        sessionObserverFactory: (observedRunId) =>
                            new RunSessionObserver({
                                runId: observedRunId,
                                getDb: async () => db,
                                output,
                                registry,
                                home: cwd,
                                cwd,
                            }),
                    },
                    {
                        correlation: { runId, executionId: 'execution-1555' },
                        heartbeatMs: 0,
                        dispatchTurn: async (context) => {
                            const common = {
                                turnId: 'warm-turn',
                                nativeSessionId: 'sdk-native-session-1555',
                                correlation: context.correlation,
                                startedAt: new Date().toISOString(),
                                terminalAt: new Date().toISOString(),
                            };
                            return {
                                kind: 'warm',
                                outcome:
                                    kind === 'success'
                                        ? { ...common, kind, finalText: 'done' }
                                        : { ...common, kind, reason: 'connection lost after acceptance' },
                            };
                        },
                    },
                );
                expect(result.exitCode).toBe(kind === 'success' ? 0 : 3);
                expect(seen).toHaveLength(0);
                const rows = await new RunSessionDao(db).getByRunId(runId);
                expect(rows).toHaveLength(1);
                expect(rows[0]).toMatchObject({
                    source: 'pi',
                    session_id: 'sdk-native-session-1555',
                    exactness: 'exact',
                    mechanism: 'supplied',
                });
                expect(registry.active.size).toBe(0);
            } finally {
                await db.close();
                rmSync(cwd, { recursive: true, force: true });
            }
        },
    );

    test('the spawned pid and streamed output reach the execution observer', async () => {
        const seen = stubSpawn(async (options) => {
            options.onSpawn?.(4242);
            options.onOutput?.({ stream: 'stdout', chunk: 'hello from child\n', timestamp: new Date().toISOString() });
            return ok(options, 'hello from child\n');
        });
        const events: AgentExecutionEvent[] = [];
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        const traced = await svc.runTraced('work', { agent: 'pi' }, resolutionDeps(), {
            observer: (event) => events.push(event),
            heartbeatMs: 0,
        });
        expect(traced.exitCode).toBe(0);
        expect(seen).toHaveLength(1);
        // SPUR_ROLE / SPUR_SPEC_ID are always stamped (stripped to '' with no role / spec id).
        expect(seen[0]?.env?.SPUR_ROLE).toBe('');
        expect(seen[0]?.env?.SPUR_SPEC_ID).toBe('');
        const output = events.find((event) => event.kind === 'output');
        expect(output?.kind === 'output' ? output.chunk : '').toContain('hello from child');
        const finished = events.find((event) => event.kind === 'finished');
        expect(finished?.outcome).toBe('done');
        expect((finished as { pid?: number } | undefined)?.pid).toBe(4242);
    });

    // 1333 R4 / ADR-148 invariant 6: a named-member dispatch records the delivery it took and
    // why in the run's durable record, so the cold rung is never invisible.
    test('a named-member dispatch stamps its delivery and reason into the run log', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-delivery-log-'));
        try {
            stubSpawn(async (options) => ok(options, 'done\n'));
            const svc = new AgentService({ cwd, env: {}, output: { write: () => {}, error: () => {} } });
            await svc.runTraced(
                'work',
                { agent: 'pi', dispatchDelivery: "cold subprocess executor 'codex' — not live under spur self serve" },
                resolutionDeps(),
                { heartbeatMs: 0 },
            );
            const dir = join(cwd, '.spur', 'memory', 'runs');
            const log = readFileSync(join(dir, readdirSync(dir)[0] as string), 'utf8');
            expect(log).toContain("delivery: cold subprocess executor 'codex' — not live under spur self serve");
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('an external abort mid-dispatch cancels the run', async () => {
        const external = new AbortController();
        const seen = stubSpawn(async (options) => {
            external.abort();
            expect(options.signal?.aborted).toBe(true);
            throw new Error('aborted');
        });
        const events: AgentExecutionEvent[] = [];
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        const traced = await svc.runTraced('work', { agent: 'pi' }, resolutionDeps(), {
            signal: external.signal,
            observer: (event) => events.push(event),
            heartbeatMs: 0,
        });
        expect(seen).toHaveLength(1);
        expect(traced.exitCode).toBe(2);
        expect(events.find((event) => event.kind === 'finished')?.outcome).toBe('cancelled');
    });

    test('1275 R5: a named fallback spawns the one-shot path exactly once', async () => {
        const seen = stubSpawn(async (options) => ok(options, 'one-shot work'));
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        let dispatches = 0;
        const traced = await svc.runTraced('work', { agent: 'pi' }, resolutionDeps(), {
            dispatchTurn: async () => {
                dispatches++;
                return { kind: 'fallback', reason: 'unsupported-agent' } as const;
            },
            heartbeatMs: 0,
        });
        expect(traced.exitCode).toBe(0);
        expect(dispatches).toBe(1);
        // The fallback continued on today's path — exactly one fresh spawn, no warm shortcut.
        expect(seen).toHaveLength(1);
    });

    test('1275 R3: a fresh-role fallback discards implementation resume flags', async () => {
        const seen = stubSpawn(async (options) => ok(options, 'independent review'));
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        const traced = await svc.runTraced(
            'review',
            { agent: 'pi', role: 'reviewer', 'session-id': 'implementation-session', continue: true },
            resolutionDeps(),
            { dispatchTurn: async () => ({ kind: 'fallback', reason: 'fresh-role' }), heartbeatMs: 0 },
        );
        expect(traced.exitCode).toBe(0);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.args).not.toContain('implementation-session');
        expect(seen[0]?.args).not.toContain('--continue');
        expect(seen[0]?.args).not.toContain('-c');
    });

    test('1275 R1: a warm outcome decides the process outcome without spawning', async () => {
        const seen = stubSpawn(async () => {
            throw new Error('a warm terminal must never spawn a fresh process');
        });
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        const warm: TurnOutcome = {
            kind: 'success',
            turnId: 'turn-1',
            correlation: { runId: 'run-1', executionId: 'exec-1', requestId: 'req-1', attempt: 1 },
            startedAt: new Date().toISOString(),
            terminalAt: new Date().toISOString(),
            finalText: 'done',
        };
        const traced = await svc.runTraced('work', { agent: 'pi' }, resolutionDeps(), {
            dispatchTurn: async (context) => {
                // Warm stdout streams through the same lifecycle observer as a spawn.
                context.onOutput?.('warm stdout chunk\n');
                return { kind: 'warm', outcome: warm };
            },
            heartbeatMs: 0,
        });
        // Native success maps to exit 0; the action contract above stays the sole success authority.
        expect(traced.exitCode).toBe(0);
        expect(seen).toHaveLength(0);
    });

    test('1275 R4: a warm outcome-unknown stays uncertain — exit 3 with the reconcile marker, never a respawn', async () => {
        const seen = stubSpawn(async () => {
            throw new Error('an uncertain turn must never respawn');
        });
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
        const unknown: TurnOutcome = {
            kind: 'outcome-unknown',
            turnId: 'turn-2',
            correlation: { runId: 'run-1', executionId: 'exec-1', requestId: 'req-1', attempt: 1 },
            reason: 'child died after acceptance',
            startedAt: new Date().toISOString(),
            terminalAt: new Date().toISOString(),
        };
        const traced = await svc.runTraced('work', { agent: 'pi' }, resolutionDeps(), {
            dispatchTurn: async () => ({ kind: 'warm', outcome: unknown }),
            heartbeatMs: 0,
        });
        // No retry: the work is uncertain, not failed (R4). The marker is what tells the two apart.
        expect(seen).toHaveLength(0);
        expect(traced.exitCode).toBe(3);
        expect(traced.signal).toBe(TURN_OUTCOME_UNKNOWN_SIGNAL);
    });
});

describe('E73 1527 — per-step coordination rows with workflow parent', () => {
    test('AC1/AC2/AC3: keys coordination_runs as <runId>:<step>, keeps correlation + AgentRunLog on <runId>, and avoids collision', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const workDir = mkdtempSync(join(tmpdir(), 'e73-1527-'));
        const errors: string[] = [];
        try {
            let nextExit = 0;
            stubSpawn(async (options) =>
                nextExit === 0
                    ? ok(options, 'step ok')
                    : { ...ok(options, ''), exitCode: nextExit, stderr: 'step failed' },
            );
            const svc = new AgentService({
                cwd: workDir,
                env: {},
                getDb: async () => db,
                output: { write: () => {}, error: (msg) => errors.push(msg) },
            });
            const workflowRunId = '11111111-1111-4111-8111-111111111527';

            nextExit = 0;
            const r1 = await svc.runTraced(
                'step one',
                {
                    agent: 'pi',
                    'run-id': workflowRunId,
                    step: 'implement',
                    'parent-run-id': workflowRunId,
                },
                resolutionDeps(),
            );
            expect(r1.exitCode).toBe(0);

            nextExit = 3;
            const r2 = await svc.runTraced(
                'step two',
                {
                    agent: 'pi',
                    'run-id': workflowRunId,
                    step: 'doc-sync',
                    'parent-run-id': workflowRunId,
                },
                resolutionDeps(),
            );
            expect(r2.exitCode).toBe(3);

            expect(errors).toEqual([]);

            const dao = new CoordinationRunDao(db);
            expect(await dao.getByRunId(workflowRunId)).toBeNull();

            const row1 = await dao.getByRunId(`${workflowRunId}:implement`);
            const row2 = await dao.getByRunId(`${workflowRunId}:doc-sync`);
            expect(row1).not.toBeNull();
            expect(row1?.status).toBe('exited');
            expect(row1?.parent_run_id).toBe(workflowRunId);
            expect(row2).not.toBeNull();
            expect(row2?.status).toBe('errored');
            expect(row2?.parent_run_id).toBe(workflowRunId);

            // R3: AgentRunLog and run_sessions stay on the workflow runId.
            expect(existsSync(join(workDir, '.spur', 'memory', 'runs', `${workflowRunId}.md`))).toBe(true);
            expect(await new RunSessionDao(db).getByRunId(workflowRunId)).toHaveLength(2);
            expect(await new RunSessionDao(db).getByRunId(`${workflowRunId}:implement`)).toHaveLength(0);
        } finally {
            await db.close();
            rmSync(workDir, { recursive: true, force: true });
        }
    });
});
