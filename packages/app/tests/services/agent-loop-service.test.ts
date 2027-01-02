/**
 * Task 0968 — the self-draining agent loop as an application service (feature G67 R1/R2).
 * The CLI behavior lock lives in `apps/cli/tests/commands/agent-loop-*.test.ts`; these tests
 * drive the service directly (no `CliContext`, no spawned CLI) so the moved mechanics are
 * unit-covered: the wake wait, the idle-hold dedupe, the not-accepted persistent send, and
 * ownership loss.
 */
import { describe, expect, test, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { InboxClaim } from '@gobing-ai/spur-domain';
import {
    CoordinationRunDao,
    createMigratedDb,
    type DbAdapter,
    ProjectClaimDao,
    RunDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { type AgentName, AiRunner, type TurnSession } from '@gobing-ai/ts-ai-runner';
import { createFakeTurnSessionDriver } from '@gobing-ai/ts-ai-runner/testing';
import { EventBus } from '@gobing-ai/ts-infra';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { AgentLoopDeps } from '../../src/services/agent-loop-service';
import {
    createWriteSlotHeartbeat,
    loopSleep,
    ORCHESTRATOR_REPLY_INSTRUCTION,
    recordIdleHold,
    runAgentLoopCore,
    waitForWake,
} from '../../src/services/agent-loop-service';
import type { AgentService } from '../../src/services/agent-service';
import type { FleetService } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';
import { normalizeProjectPath } from '../../src/services/project-registry';
import type { StrategyRuntime } from '../../src/services/strategy-runtime';
import { WarmSessionPool } from '../../src/services/warm-session-pool';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { lanePath } from '../../src/services/worktree-lane-service';
import { writeFleetWorkItem } from '../../src/workflow/fleet-work-item';

async function memDb(): Promise<DbAdapter> {
    return createMigratedDb({ url: ':memory:' });
}

/** 1558 R2: warm execution only happens behind an explicitly injected pool. */
function testWarmPool(): WarmSessionPool<TurnSession> {
    return new WarmSessionPool<TurnSession>({
        open: async () => {
            throw new Error('the loop holder only takes/adopts pooled sessions');
        },
        close: async () => {},
        idleTtlMs: 10_000,
    });
}

/** Insert one ledger row and return it. */
async function emit(db: DbAdapter, eventName: string, actor = 'human'): Promise<void> {
    await new SystemEventDao(db).insert({
        id: crypto.randomUUID(),
        event_name: eventName,
        occurred_at: new Date().toISOString(),
        actor,
        payload_json: JSON.stringify({ eventName }),
    });
}

describe('0968 loopSleep', () => {
    test('resolves immediately for an already-aborted signal and on a later abort', async () => {
        await loopSleep(60_000, AbortSignal.abort());
        const controller = new AbortController();
        const sleeping = loopSleep(60_000, controller.signal);
        controller.abort();
        await sleeping;
    });
});

describe('0968 waitForWake', () => {
    test('returns on the first wake event after consuming non-wake rows, and never replays', async () => {
        const db = await memDb();
        const dao = new SystemEventDao(db);
        await emit(db, 'agent.invoke.start'); // non-wake: consumed, cursor advances past it
        await emit(db, 'message.sent'); // wake
        await emit(db, 'agent.invoke.exit'); // after the wake: must NOT be consumed

        const result = await waitForWake(dao, 0, 5000);
        expect(result.source).toBe('message.sent');
        // The wake row and the row before it are behind the returned cursor; the row after is not.
        const remaining = await dao.follow(result.sequence, 512);
        expect(remaining.map((r) => r.event_name)).toEqual(['agent.invoke.exit']);
    });

    test('falls back to backstop-timeout at the deadline', async () => {
        const db = await memDb();
        const result = await waitForWake(new SystemEventDao(db), 0, 30);
        expect(result.source).toBe('backstop-timeout');
    });

    test('falls back to backstop-timeout when the signal is already aborted', async () => {
        const db = await memDb();
        const result = await waitForWake(new SystemEventDao(db), 0, 5000, AbortSignal.abort());
        expect(result.source).toBe('backstop-timeout');
    });
});

describe('0968 idle hold', () => {
    test('writes one row per distinct hold key and resets after a non-empty drain', async () => {
        const db = await memDb();
        const makes = [0];
        const deps = {
            cwd: '/tmp/does-not-matter',
            getDb: async () => db,
            makeStrategyRuntime: async () =>
                ({
                    selectNext: async () => ({ holds: [{ wbs: '0001', reason: 'blocked' }] }),
                }) as unknown as StrategyRuntime,
        } as unknown as AgentLoopDeps;
        const dao = new SystemEventDao(db);

        const first = await recordIdleHold(deps, 'member-1', 'backstop-timeout', '');
        const second = await recordIdleHold(deps, 'member-1', 'backstop-timeout', first);
        expect(second).toBe(first); // same key: no new row
        // The loop resets the key after a non-empty drain (lastHoldKey = '').
        await recordIdleHold(deps, 'member-1', 'backstop-timeout', '');
        const rows = await dao.query({ names: ['fleet.idle-hold'] });
        expect(rows.length).toBe(2);
        expect(makes[0]).toBe(0);
    });
});

/** Minimal member-mode loop deps: no orchestrator declaration, one spec, scripted drain. */
function memberDeps(db: DbAdapter, overrides: Partial<AgentLoopDeps>): AgentLoopDeps {
    const settled: Array<{ outcome: string }> = [];
    const base = {
        cwd: '/tmp/does-not-matter',
        getDb: async () => db,
        write: () => {},
        error: () => {},
        agentService: () =>
            ({ run: async () => 0, runTraced: async () => ({}) }) as unknown as ReturnType<
                AgentLoopDeps['agentService']
            >,
        fleet: {
            load: async () => null,
            resolveOrchestrator: async () => null,
            assertLaunchGroundTruth: async () => {},
        } as unknown as FleetService,
        makeStrategyRuntime: async () =>
            ({
                selectNext: async () => ({ holds: [] }),
                observe: async () => ({ released: [] }),
                tick: async () => ({ dispatched: [], holds: [] }),
                resume: async () => {},
                stop: () => {},
            }) as unknown as StrategyRuntime,
        listAgentSpecs: async () => [{ id: 'member-1' }],
        reconciler: { reconcile: async () => ({ unresolved: [], exhausted: [], scanned: 0 }) },
        drain: async () => ({ prompt: 'do work', flags: {}, claimed: [{ id: 'm1', attempts: 1 }] }),
        settle: async (_claimed: InboxClaim[], outcome: 'accepted' | 'not-started') => {
            settled.push({ outcome });
        },
        attachLedger: async () => ({ flush: async () => {}, unsubscribe: () => {} }),
        memberSession: {
            executors: [{ name: 'e1', agent: 'pi' }],
            env: {},
            getDb: async () => db,
            warn: () => {},
            // A persistent process whose stdin send is REFUSED (0831 not-accepted).
            processFactory: () => ({ send: async () => ({ ok: false }), stop: async () => {} }),
            sessionCapability: () => ({ mode: 'persistent', supportsSessionDir: false }) as never,
        },
        ...overrides,
    };
    return { ...base, __settled: settled } as unknown as AgentLoopDeps & { __settled: unknown };
}

describe('0968 runAgentLoopCore', () => {
    test('a missing keyed write lane refuses execution instead of writing in the project root', async () => {
        const db = await memDb();
        const scratch = mkdtempSync(join(tmpdir(), 'loop-missing-lane-'));
        const cwd = join(scratch, 'project');
        const laneRoot = join(scratch, 'lanes');
        mkdirSync(cwd);
        mkdirSync(laneRoot);
        const errors: string[] = [];
        const settlements: string[] = [];
        let invoked = 0;
        const deps = memberDeps(db, {
            cwd,
            error: (message) => {
                errors.push(message);
            },
            fleet: {
                load: async () => ({ enabled: true, maxWriters: 1, laneRoot }),
                resolveOrchestrator: async () => null,
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            drain: async () => ({
                prompt: '/sp:dev-run 0001 --auto',
                flags: {},
                claimed: [{ id: 'missing-lane', attempts: 1 }],
                requestKeys: ['fleet:task:0001:1'],
            }),
            agentService: () =>
                ({
                    run: async () => {
                        invoked += 1;
                        writeFileSync(join(cwd, 'unsafe-write'), 'root');
                        return 0;
                    },
                    runTraced: async () => ({}),
                }) as unknown as ReturnType<AgentLoopDeps['agentService']>,
            settle: async (_claimed, outcome) => {
                settlements.push(outcome);
            },
        });
        try {
            expect(
                await runAgentLoopCore(deps, {
                    recipient: 'member-1',
                    pollMs: 10,
                    flags: {},
                    runtime: { maxIterations: 1 },
                }),
            ).toBe(0);
            expect(invoked).toBe(0);
            expect(settlements).toEqual(['not-started']);
            expect(errors.join('\n')).toContain(lanePath(cwd, laneRoot, '0001', 1));
        } finally {
            rmSync(scratch, { recursive: true, force: true });
        }
    });

    test('a not-accepted persistent send settles the claimed rows not-started', async () => {
        const db = await memDb();
        const deps = memberDeps(db, {});
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        const settled = (deps as unknown as { __settled: Array<{ outcome: string }> }).__settled;
        expect(settled).toEqual([{ outcome: 'not-started' }]);
    });

    test('1334: an a2a spec drains through the remote turn driver, not a local agent process', async () => {
        const db = await memDb();
        const written: string[] = [];
        const calls: unknown[][] = [];
        const deps = memberDeps(db, {
            write: (text) => {
                written.push(text);
            },
            agentService: () =>
                ({
                    run: async () => {
                        throw new Error('a local agent must not run for an a2a spec');
                    },
                }) as unknown as ReturnType<AgentLoopDeps['agentService']>,
            listAgentSpecs: async () => [
                {
                    id: 'member-1',
                    type: 'a2a',
                    name: 'member-1',
                    workspace: '/tmp',
                    purpose: 'a2a',
                    tags: [],
                    config: {},
                },
            ],
            a2aTurn: async (claimed, options) => {
                calls.push([claimed, options]);
                return [
                    {
                        state: 'TASK_STATE_COMPLETED',
                        metadata: {},
                        messageId: 'm1',
                        output: 'remote answer',
                    },
                ];
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(calls).toHaveLength(1);
        expect(written).toContain('remote answer');
    });

    test('1334: a mutating declaration reaches the A2A read-only admission seam', async () => {
        const db = await memDb();
        let seen: { requireDiff?: boolean } | undefined;
        const deps = memberDeps(db, {
            listAgentSpecs: async () => [
                {
                    id: 'member-1',
                    type: 'a2a',
                    name: 'member-1',
                    workspace: '/tmp',
                    purpose: 'a2a',
                    tags: [],
                    config: {},
                },
            ],
            drain: async () => ({
                prompt: 'mutate',
                flags: { requireDiff: true },
                claimed: [{ id: 'm1', attempts: 1 }],
            }),
            a2aTurn: async (_claimed, options) => {
                seen = options.work;
                return [
                    {
                        state: 'TASK_STATE_REJECTED',
                        metadata: { outcome: 'not-started', reason: 'read-only' },
                        messageId: 'm1',
                    },
                ];
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(seen?.requireDiff).toBe(true);
        const settled = (deps as unknown as { __settled: Array<{ outcome: string }> }).__settled;
        expect(settled).toEqual([{ outcome: 'not-started' }]);
    });

    test('the reconcile report names unresolved runs and exhausted requests', async () => {
        const db = await memDb();
        const written: string[] = [];
        const deps = memberDeps(db, {
            write: (text) => {
                written.push(text);
            },
            reconciler: {
                reconcile: async () => ({
                    unresolved: [
                        {
                            messageId: 'm1',
                            toId: 'member-1',
                            reason: 'outcome-unknown',
                            injectAttempts: 2,
                            runId: 'run-1',
                            requestKey: 'k1',
                            artifacts: [],
                        },
                    ],
                    exhausted: ['m2'],
                    scanned: 2,
                }),
            },
        });
        await runAgentLoopCore(deps, { recipient: 'member-1', pollMs: 10, flags: {}, runtime: { maxIterations: 1 } });
        expect(written.join('\n')).toContain('unresolved=1 exhausted=1');
        expect(written.join('\n')).toContain('m1 outcome-unknown attempts=2 run=run-1');
    });

    test('an a2a spec with no turn service fails the drain instead of starting a local process', async () => {
        const db = await memDb();
        const errors: string[] = [];
        const deps = memberDeps(db, {
            error: (text) => {
                errors.push(text);
            },
            listAgentSpecs: async () => [
                {
                    id: 'member-1',
                    type: 'a2a',
                    name: 'member-1',
                    workspace: '/tmp',
                    purpose: 'a2a',
                    tags: [],
                    config: {},
                },
            ],
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(errors.join('\n')).toContain('A2A turn service is not wired');
    });

    test('a persistent stdin success settles accepted and a send exception is reported', async () => {
        const db = await memDb();
        const errors: string[] = [];
        const persistentSpec = {
            listAgentSpecs: async () => [
                {
                    id: 'member-1',
                    type: 'pi',
                    executor: 'e1',
                    name: 'member-1',
                    workspace: '/tmp',
                    purpose: 'coder',
                    tags: [],
                    config: {},
                },
            ],
        };
        const session = (send: (text: string) => Promise<{ ok: boolean }>) => ({
            executors: [{ name: 'e1', agent: 'pi' }],
            env: {},
            getDb: async () => db,
            warn: () => {},
            processFactory: () => ({
                start: async () => {},
                stop: async () => {},
                send,
                getStatus: () => 'running' as const,
                getExitCode: () => null,
            }),
            sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: false }) as never,
        });
        const accepted = memberDeps(db, { ...persistentSpec, memberSession: session(async () => ({ ok: true })) });
        await runAgentLoopCore(accepted, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect((accepted as unknown as { __settled: Array<{ outcome: string }> }).__settled).toEqual([
            { outcome: 'accepted' },
        ]);
        const failed = memberDeps(db, {
            ...persistentSpec,
            error: (text) => {
                errors.push(text);
            },
            memberSession: session(async () => {
                throw new Error('stdin closed');
            }),
        });
        await runAgentLoopCore(failed, { recipient: 'member-1', pollMs: 10, flags: {}, runtime: { maxIterations: 1 } });
        expect(errors.join('\n')).toContain('stdin closed');
    });

    test('a heartbeat exception marks ownership lost instead of escaping the loop', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-heartbeat-error-'));
        const proto = ProjectClaimDao.prototype;
        const { heartbeat, release } = proto;
        const realSetInterval = globalThis.setInterval;
        proto.heartbeat = async () => {
            throw new Error('claim db gone');
        };
        proto.release = release;
        globalThis.setInterval = ((fn: () => void) => realSetInterval(fn, 1)) as typeof setInterval;
        try {
            const deps = memberDeps(db, {
                cwd,
                fleet: {
                    load: async () => ({}),
                    resolveOrchestrator: async () => ({ instanceId: 'orch-1' }),
                    assertLaunchGroundTruth: async () => {},
                } as unknown as FleetService,
                makeStrategyRuntime: async () =>
                    ({
                        observe: async () => ({ released: [] }),
                        tick: async () => ({ dispatched: [], holds: [] }),
                        resume: async () => {},
                        stop: () => {},
                    }) as unknown as StrategyRuntime,
            });
            const code = await runAgentLoopCore(deps, { recipient: 'orch-1', pollMs: 5, flags: {}, runtime: {} });
            expect(code).toBe(2);
        } finally {
            proto.heartbeat = heartbeat;
            proto.release = release;
            globalThis.setInterval = realSetInterval;
        }
    });

    test('a refused orchestrator claim exits 2 and never starts the loop', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-claim-'));
        // A live claim held by another instance makes this recipient's claim fail.
        await new ProjectClaimDao(db).claim(normalizeProjectPath(cwd), 'orchestrator', 'other-1', 60_000);
        const deps = memberDeps(db, {
            cwd,
            fleet: {
                load: async () => ({}),
                resolveOrchestrator: async () => ({ instanceId: 'orch-1' }),
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            makeStrategyRuntime: async () =>
                ({ selectNext: async () => ({ holds: [] }), resume: async () => {} }) as unknown as StrategyRuntime,
        });
        const code = await runAgentLoopCore(deps, { recipient: 'orch-1', pollMs: 10, flags: {}, runtime: {} });
        expect(code).toBe(2);
    });

    test('a heartbeat that loses ownership mid-loop exits 2 and releases the claim', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-lost-'));
        const proto = ProjectClaimDao.prototype;
        const { heartbeat, release } = proto;
        const realSetInterval = globalThis.setInterval;
        const released: number[] = [];
        // Another owner took the claim: every renewal is refused. The renewal timer
        // fires every millisecond instead of every CLAIM_TTL_MS / 3.
        proto.heartbeat = async () => false;
        proto.release = async function (this: ProjectClaimDao, ...args: Parameters<typeof release>) {
            released.push(args[3]);
            return release.apply(this, args);
        };
        globalThis.setInterval = ((fn: () => void) => realSetInterval(fn, 1)) as typeof setInterval;
        try {
            const deps = memberDeps(db, {
                cwd,
                fleet: {
                    load: async () => ({}),
                    resolveOrchestrator: async () => ({ instanceId: 'orch-1' }),
                    assertLaunchGroundTruth: async () => {},
                } as unknown as FleetService,
                makeStrategyRuntime: async () =>
                    ({
                        observe: async () => ({ released: [] }),
                        tick: async () => ({ dispatched: [], holds: [] }),
                        resume: async () => {},
                        stop: () => {},
                    }) as unknown as StrategyRuntime,
            });
            const code = await runAgentLoopCore(deps, {
                recipient: 'orch-1',
                pollMs: 10,
                flags: {},
                runtime: { maxIterations: 1_000 },
            });
            expect(code).toBe(2);
            expect(released.length).toBe(1);
        } finally {
            proto.heartbeat = heartbeat;
            proto.release = release;
            globalThis.setInterval = realSetInterval;
        }
    });
});

describe('G71 R1/R2/R3 — member drain, keyed run path, slot heartbeat, resume seeding', () => {
    /** Minimal live member process (G66 R2 shape) with a scripted stdin outcome. */
    function fakeProcess(send: (message: string) => Promise<{ ok: boolean }>) {
        return {
            start: async () => {},
            stop: async () => {},
            send,
            getStatus: () => 'running' as const,
            getExitCode: () => null,
        };
    }

    /** A fleet member that is NOT the orchestrator: `owner` is null, so it must drain. */
    function memberOnlyDeps(db: DbAdapter, overrides: Record<string, unknown> = {}): AgentLoopDeps {
        return memberDeps(db, {
            fleet: {
                load: async () => ({ enabled: true }),
                resolveOrchestrator: async () => null,
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            // 1558 R2: the warm path is an injected seam; a caller that wants it supplies the pool.
            warmPool: testWarmPool(),
            ...overrides,
        });
    }

    test('R1: a fleet member drains its inbox and settles the run instead of only holding', async () => {
        const db = await memDb();
        const accepted: string[] = [];
        const deps = memberOnlyDeps(db, {
            // The bus the loop builds is handed to `agentService`; emitting the runner's own
            // `agent.invoke.start` is what marks the invocation accepted (0831).
            agentService: (bus: { emit: (name: string, payload: unknown) => void }) => ({
                run: async () => {
                    bus.emit('agent.invoke.start', { operation: 'prompt' });
                    return 0;
                },
                runTraced: async () => ({}),
            }),
            settle: async (claimed: InboxClaim[], outcome: string) => {
                accepted.push(`${claimed.map((claim) => claim.id).join(',')}:${outcome}`);
            },
            memberSession: {
                executors: [{ name: 'e1', agent: 'pi' }],
                env: {},
                getDb: async () => db,
                warn: () => {},
                // stdin accepted → the drain is a delivery
                processFactory: () => fakeProcess(async () => ({ ok: true })),
                sessionCapability: () => ({ mode: 'persistent', supportsSessionDir: false }) as never,
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        // The claimed row settled as delivered, and no idle hold was written for a skipped inbox.
        expect(accepted).toEqual(['m1:accepted']);
        const holds = await new SystemEventDao(db).query({ names: ['fleet.idle-hold'] });
        expect(holds).toHaveLength(0);
    });

    test.each(['fleet:task:0841:1', 'run-1/work'])(
        'R1: keyed batch %s produces a receipt even for a persistent member',
        async (requestKey) => {
            const db = await memDb();
            const sent: string[] = [];
            const runs: string[] = [];
            const deps = memberOnlyDeps(db, {
                listAgentSpecs: async () => [
                    { id: 'member-1', type: 'pi', executor: 'e1', config: {}, purpose: 'coder', workspace: '/tmp' },
                ],
                agentService: () => ({
                    run: async (prompt: string) => {
                        runs.push(prompt);
                        return 0;
                    },
                    runTraced: async () => ({}),
                }),
                drain: async () => ({
                    prompt: 'dispatch: run the task',
                    flags: {},
                    claimed: [{ id: 'm-keyed', attempts: 1 }],
                    requestKeys: [requestKey],
                }),
                memberSession: {
                    executors: [{ name: 'e1', agent: 'pi' }],
                    env: {},
                    getDb: async () => db,
                    warn: () => {},
                    // A persistent member whose stdin WOULD accept — the keyed batch must not use it.
                    processFactory: () =>
                        fakeProcess(async (text: string) => {
                            sent.push(text);
                            return { ok: true };
                        }),
                    sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: false }) as never,
                },
            });
            await runAgentLoopCore(deps, {
                recipient: 'member-1',
                pollMs: 10,
                flags: {},
                runtime: { maxIterations: 1 },
            });
            expect(runs).toEqual(['dispatch: run the task']);
            expect(sent).toEqual([]);
        },
    );

    test('1275 R1: a keyed drain threads the warm dispatcher — an unregistered agent falls back by name', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-warm-'));
        await writeFleetWorkItem(cwd, 'run-1', 'work', { role: 'coder', input: 'Implement the task' }, {});
        const deps = memberOnlyDeps(db, {
            cwd,
            listAgentSpecs: async () => [
                { id: 'member-1', type: 'gemini', executor: 'e1', config: {}, purpose: 'coder', workspace: '/tmp' },
            ],
            agentService: () => ({
                run: async () => 0,
                // Minimal stand-in for the real executor branch (covered directly in
                // agent-run-executor tests): consult the threaded dispatcher, then run one-shot.
                runTraced: async (
                    _input: string,
                    _flags: unknown,
                    deps: { dispatchTurn?: (context: unknown) => Promise<{ kind: string }> },
                ) => {
                    if (deps?.dispatchTurn !== undefined) {
                        await deps.dispatchTurn({
                            agent: 'gemini',
                            prompt: 'Implement the task',
                            cwd,
                            role: 'coder',
                            correlation: {
                                runId: 'run-loop',
                                executionId: 'exec-loop',
                                requestId: 'msg-m-warm',
                                attempt: 1,
                            },
                        });
                    }
                    return {
                        exitCode: 0,
                        stdout: 'ok',
                        invocation: {
                            agent: 'gemini',
                            source: 'default',
                            command: 'gemini',
                            argv: [],
                            cwd,
                            mode: 'text',
                            outputMode: 'buffered',
                            continue: false,
                            stdinInteractive: false,
                        },
                    };
                },
            }),
            // A real runner with no registered Gemini driver: openTurnSession
            // must refuse unsupported-agent and the keyed run must still complete one-shot.
            runDeps: { runner: new AiRunner({ processExecutor: new NodeProcessExecutor() }) } as never,
            drain: async () => ({
                prompt: 'dispatch: run the task',
                flags: {},
                claimed: [{ id: 'm-warm', attempts: 1 }],
                requestKeys: ['run-1/work'],
            }),
            memberSession: {
                executors: [{ name: 'e1', agent: 'gemini' }],
                env: {},
                getDb: async () => db,
                warn: () => {},
                processFactory: () =>
                    fakeProcess(async () => {
                        throw new Error('the keyed run must never touch the persistent stdin');
                    }),
                sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: false }) as never,
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        // The work-item result carries the turn receipt: the warm path refused by NAME and the
        // one-shot fallback completed the run — never an unnamed silent degrade.
        const result = JSON.parse(readFileSync(join(cwd, '.spur/run/run-1/prompts/work.result.json'), 'utf8')) as {
            data?: { turn?: Record<string, unknown> };
        };
        expect(result.data?.turn).toMatchObject({ mode: 'one-shot', fallbackReason: 'unsupported-agent' });
    });

    test('1283: a keyed task drain with no work item still threads the warm dispatcher and records turn-settled', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-warm-task-'));
        const settled: Record<string, unknown>[] = [];
        const deps = memberOnlyDeps(db, {
            cwd,
            listAgentSpecs: async () => [
                { id: 'member-1', type: 'gemini', executor: 'e1', config: {}, purpose: 'coder', workspace: '/tmp' },
            ],
            agentService: (bus: Parameters<AgentLoopDeps['agentService']>[0]) => {
                bus.on('fleet.phase.turn-settled', (payload) => {
                    settled.push(payload as Record<string, unknown>);
                });
                return {
                    // The plain path: no work-item file, so the drain runs `svc.run` — which must
                    // still receive the per-drain dispatcher (before 1283 it never did).
                    run: async (
                        _input: string,
                        flags: Record<string, unknown>,
                        runDeps?: { dispatchTurn?: (context: unknown) => Promise<{ kind: string }> },
                    ) => {
                        expect(runDeps?.dispatchTurn).toBeDefined();
                        await runDeps?.dispatchTurn?.({
                            agent: 'gemini',
                            prompt: 'run the task',
                            cwd,
                            role: 'coder',
                            correlation: {
                                runId: String(flags['run-id']),
                                executionId: String(flags['execution-id']),
                                requestId: String(flags['run-id']),
                                attempt: 1,
                            },
                        });
                        return 0;
                    },
                    runTraced: async () => ({}),
                };
            },
            runDeps: { runner: new AiRunner({ processExecutor: new NodeProcessExecutor() }) } as never,
            drain: async () => ({
                prompt: 'dispatch: run the task',
                flags: {},
                claimed: [{ id: 'm-task', attempts: 1 }],
                requestKeys: ['0001'],
            }),
            memberSession: {
                executors: [{ name: 'e1', agent: 'gemini' }],
                env: {},
                getDb: async () => db,
                warn: () => {},
                processFactory: () =>
                    fakeProcess(async () => {
                        throw new Error('the keyed run must never touch the persistent stdin');
                    }),
                sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: false }) as never,
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(settled).toHaveLength(1);
        expect(settled[0]?.runId).toEqual(expect.any(String));
        expect(settled[0]?.turn).toMatchObject({ mode: 'one-shot', fallbackReason: 'unsupported-agent' });
    });

    test('1283: a warm plain task turn settles accepted — never released for a replaying redelivery', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-warm-accept-'));
        const outcomes: string[] = [];
        const settled: Record<string, unknown>[] = [];
        const real = new AiRunner({ processExecutor: new NodeProcessExecutor() });
        const driver = createFakeTurnSessionDriver(
            [
                { op: 'accept' },
                { op: 'stray', line: { turn: 'foreign', type: 'output', data: 'late frame' } },
                { op: 'terminal', kind: 'success', finalText: 'ok' },
            ],
            { qualify: () => ({ qualified: true }) },
        );
        // The stale-frame diagnostic sink is best-effort: a failed insert is caught, never a gate.
        await db.exec(
            `CREATE TRIGGER fail_stale_frame BEFORE INSERT ON system_events
             WHEN NEW.event_name = 'fleet.turn.stale'
             BEGIN SELECT RAISE(ABORT, 'stale sink failed'); END;`,
        );
        const deps = memberOnlyDeps(db, {
            cwd,
            listAgentSpecs: async () => [
                { id: 'member-1', type: 'pi', executor: 'e1', config: {}, purpose: 'coder', workspace: '/tmp' },
            ],
            agentService: (bus: Parameters<AgentLoopDeps['agentService']>[0]) => {
                bus.on('fleet.phase.turn-settled', (payload) => {
                    settled.push(payload as Record<string, unknown>);
                });
                return {
                    // Emits no `agent.invoke.start`: a warm turn spawns nothing.
                    run: async (
                        _input: string,
                        flags: Record<string, unknown>,
                        runDeps?: { dispatchTurn?: (context: unknown) => Promise<{ kind: string }> },
                    ) => {
                        const dispatched = await runDeps?.dispatchTurn?.({
                            agent: 'pi',
                            prompt: 'run the task',
                            cwd,
                            role: 'coder',
                            correlation: {
                                runId: String(flags['run-id']),
                                executionId: String(flags['execution-id']),
                                requestId: String(flags['run-id']),
                                attempt: 0,
                            },
                        });
                        return dispatched?.kind === 'warm' ? 0 : 3;
                    },
                    runTraced: async () => ({}),
                };
            },
            drain: async () => ({
                prompt: 'dispatch: run the task',
                flags: {},
                claimed: [{ id: 'm-task', attempts: 1 }],
                requestKeys: ['0001'],
            }),
            settle: async (_claimed: InboxClaim[], outcome: string) => {
                outcomes.push(outcome);
            },
            memberSession: {
                executors: [{ name: 'e1', agent: 'pi' }],
                env: {},
                getDb: async () => db,
                warn: () => {},
                processFactory: () =>
                    fakeProcess(async () => {
                        throw new Error('the keyed run must never touch the persistent stdin');
                    }),
                sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: false }) as never,
            },
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
            runDeps: {
                runner: {
                    openTurnSession: (agent: AgentName, options: { policy: never }) =>
                        real.openTurnSession(agent, {
                            ...options,
                            driver,
                            binary: { path: '/fake/bin/pi', version: '9.9.9-fake' },
                            // No local handshake budget: the fake child is still a real spawn, and a
                            // 2s cap lost that race under load (the library default is 10s).
                            // 1558: coverage/parallel load lost the 10s default too — pin the budget
                            // explicitly so this test measures warm reuse, not scheduler luck.
                            handshakeTimeoutMs: 60_000,
                        }),
                },
            } as never,
        });
        expect(code).toBe(0);
        expect(settled[0]?.turn).toMatchObject({ mode: 'warm', nativeOutcome: 'success' });
        expect(outcomes).toEqual(['accepted']);
    });

    test('R1: an unkeyed conversational batch claims and renews no write slot', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-unkeyed-'));
        const project = normalizeProjectPath(cwd);
        await new ProjectClaimDao(db).claim(project, 'write', 'member-1', 30_000, 1);
        const before = await new ProjectClaimDao(db).get(project, 'write');
        const runs: string[] = [];
        const deps = memberOnlyDeps(db, {
            cwd,
            agentService: () => ({
                run: async (prompt: string) => {
                    runs.push(prompt);
                    return 0;
                },
                runTraced: async () => ({}),
            }),
            drain: async () => ({
                prompt: 'hello there',
                flags: {},
                claimed: [{ id: 'm-chat', attempts: 1 }],
                requestKeys: [null],
            }),
        });
        await runAgentLoopCore(deps, { recipient: 'member-1', pollMs: 10, flags: {}, runtime: { maxIterations: 1 } });
        // It ran (one-shot falls through to the run path) …
        expect(runs).toEqual(['hello there']);
        // … and it neither claimed nor renewed the slot: only a `fleet:task:*` key does (R2).
        const after = await new ProjectClaimDao(db).get(project, 'write');
        expect(after?.expiresAt).toBe(before?.expiresAt);
    });

    test('R2: the member heartbeat renews the held slot and stops when it is fenced out', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-slot-'));
        const project = normalizeProjectPath(cwd);
        const dao = new ProjectClaimDao(db);
        await dao.claim(project, 'write', 'member-1', 30_000, 1);
        const before = await dao.get(project, 'write');
        vi.useFakeTimers();
        try {
            const stop = createWriteSlotHeartbeat({
                projectPath: project,
                recipient: 'member-1',
                getDb: async () => db,
            });
            try {
                for (let i = 0; i < 3; i++) {
                    vi.advanceTimersByTime(10_000);
                    for (let j = 0; j < 30; j++) await Promise.resolve();
                }
            } finally {
                stop();
            }
            const after = await dao.get(project, 'write');
            expect(after?.expiresAt ?? 0).toBeGreaterThan(before?.expiresAt ?? 0);
            // A different holder is not this member's slot to renew: it stops instead of fighting.
            await dao.release(project, 'write', 'member-1', before?.ownerEpoch ?? 1);
            await dao.claim(project, 'write', 'other-1', 30_000, 1);
            const stop2 = createWriteSlotHeartbeat({
                projectPath: project,
                recipient: 'member-1',
                getDb: async () => db,
            });
            const otherBefore = await dao.get(project, 'write');
            try {
                vi.advanceTimersByTime(30_000);
                for (let j = 0; j < 30; j++) await Promise.resolve();
            } finally {
                stop2();
            }
            const otherAfter = await dao.get(project, 'write');
            expect(otherAfter?.expiresAt).toBe(otherBefore?.expiresAt);
        } finally {
            vi.useRealTimers();
        }
    });

    test('R2: a run orphaned by an ungraceful death is finalized at loop start, before the first drain', async () => {
        const db = await memDb();
        const runs = new CoordinationRunDao(db);
        await runs.insertStart({
            specId: 'member-1',
            agentKind: 'claude',
            processId: '9999',
            runId: 'run-killed',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: ['m-keyed'],
            taskId: '1091',
        });
        await runs.insertStart({
            specId: 'other-1',
            agentKind: 'claude',
            processId: '8888',
            runId: 'run-live-other',
            generation: 1,
            startedAt: new Date().toISOString(),
        });
        // The state the row is in when the loop's first drain runs: the reap must have landed
        // BEFORE it (the killed turn needs a definite receipt before anything is classified).
        let statusAtDrain: string | undefined;
        const deps = memberOnlyDeps(db, {
            drain: async () => {
                statusAtDrain = (await runs.getByRunId('run-killed'))?.status;
                return { prompt: undefined, flags: {}, claimed: [] };
            },
        });

        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(statusAtDrain).toBe('errored');
        const orphan = await runs.getByRunId('run-killed');
        expect(orphan?.status).toBe('errored');
        expect(orphan?.outcome).toBe('errored');
        expect(orphan?.completed_at).not.toBeNull();
        expect(orphan?.message_ids_json).toBe('["m-keyed"]');
        // F6: the reap wakes the orchestrator instead of waiting for the backstop poll.
        const exits = await new SystemEventDao(db).query({ names: ['agent.invoke.exit'] });
        expect(exits.map((row) => row.actor)).toEqual(['member-1']);
        // The reap is visible to run-scoped ledger queries, not only inside the payload.
        expect(exits.map((row) => row.run_id)).toEqual(['run-killed']);
        // F5: a concurrently running loop's spec is never reaped.
        expect((await runs.getByRunId('run-live-other'))?.status).toBe('running');
        // The instance is idle for the strategy again.
        expect(await runs.hasRunning('member-1')).toBe(false);
    });

    test('R4: the orchestrator answers its inbox with the reply instruction; the drain starts first but never gates the tick (1274)', async () => {
        const db = await memDb();
        const order: string[] = [];
        let runBody = '';
        const deps = memberDeps(db, {
            cwd: mkdtempSync(join(tmpdir(), 'loop-orch-order-')),
            fleet: {
                load: async () => ({ enabled: true }),
                resolveOrchestrator: async () => ({ instanceId: 'member-1' }),
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            drain: async () => {
                order.push('drain');
                return { prompt: 'status?', flags: {}, claimed: [{ id: 'm-status', attempts: 1 }] };
            },
            agentService: () =>
                ({
                    run: async (body: string) => {
                        order.push('run');
                        runBody = body;
                        return 0;
                    },
                    runTraced: async () => ({}),
                }) as unknown as ReturnType<AgentLoopDeps['agentService']>,
            makeStrategyRuntime: async () =>
                ({
                    resume: async () => {},
                    observe: async () => {
                        order.push('observe');
                        return { released: [] };
                    },
                    tick: async () => {
                        order.push('tick');
                        return { dispatched: [], holds: [] };
                    },
                    stop: () => {},
                }) as unknown as StrategyRuntime,
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        // 1274: the conversation is started before selection but not awaited — `run` may land
        // after observe/tick; all four still happen in the one wake.
        expect(order[0]).toBe('drain');
        expect([...order].sort()).toEqual(['drain', 'observe', 'run', 'tick']);
        expect(order.indexOf('observe')).toBeLessThan(order.indexOf('tick'));
        expect(runBody.startsWith('status?')).toBe(true);
        expect(runBody.endsWith(ORCHESTRATOR_REPLY_INSTRUCTION)).toBe(true);
    });

    test('R4: a throwing orchestrator drain is logged and does not take the dispatch loop down', async () => {
        const db = await memDb();
        const errors: string[] = [];
        let ticked = 0;
        const cwd = mkdtempSync(join(tmpdir(), 'loop-orch-'));
        const deps = memberDeps(db, {
            cwd,
            error: (message: string) => errors.push(message),
            fleet: {
                load: async () => ({ enabled: true }),
                resolveOrchestrator: async () => ({ instanceId: 'member-1' }),
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            drain: async () => {
                throw new Error('inbox unavailable');
            },
            makeStrategyRuntime: async () =>
                ({
                    resume: async () => {},
                    observe: async () => ({ released: [] }),
                    tick: async () => {
                        ticked++;
                        return { dispatched: [], holds: [] };
                    },
                    stop: () => {},
                }) as unknown as StrategyRuntime,
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        // The wake survived the failed drain and still reached the deterministic tick.
        expect(ticked).toBe(1);
        expect(errors.some((message) => message.includes('orchestrator drain failed'))).toBe(true);
    });

    test('R3: loop shutdown does not reset a resume session (the id must survive to the next start)', async () => {
        const db = await memDb();
        const warnings: string[] = [];
        const deps = memberOnlyDeps(db, {
            drain: async () => ({ prompt: undefined, flags: {}, claimed: [] }),
            attachLedger: async () => ({ flush: async () => {}, unsubscribe: () => {} }),
            memberSession: {
                executors: [{ name: 'e1', agent: 'pi' }],
                env: {},
                getDb: async () => db,
                warn: (message: string) => warnings.push(message),
                processFactory: () => fakeProcess(async () => ({ ok: true })),
                sessionCapability: () => ({ mode: 'resume', supportsSessionDir: true }) as never,
            },
        });
        await runAgentLoopCore(deps, { recipient: 'member-1', pollMs: 10, flags: {}, runtime: { maxIterations: 1 } });
        const resets = await new SystemEventDao(db).query({ names: ['fleet.member-session-reset'] });
        expect(resets).toHaveLength(0);
    });

    // 1558 R1/R2: baseline-first composition — a normal keyed drain runs the CLI/resume executor
    // unless the caller injected a warm pool. The observation point is the executor's dispatchTurn:
    // the dispatcher is what threads native turn reuse, so its presence IS the warm path.
    async function keyedTurn(tag: string, overrides: Record<string, unknown>): Promise<boolean> {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), `loop-warm-${tag}-`));
        await writeFleetWorkItem(cwd, 'run-1', 'work', { role: 'coder', input: 'Implement the task' }, {});
        let threaded = false;
        const deps = memberOnlyDeps(db, {
            cwd,
            listAgentSpecs: async () => [
                { id: 'member-1', type: 'codex', executor: 'e1', config: {}, purpose: 'coder', workspace: '/tmp' },
            ],
            agentService: () => ({
                run: async () => 0,
                runTraced: async (_input: string, _flags: unknown, runDeps: { dispatchTurn?: unknown }) => {
                    threaded = runDeps?.dispatchTurn !== undefined;
                    return { exitCode: 0, stdout: 'ok' };
                },
            }),
            runDeps: { runner: new AiRunner({ processExecutor: new NodeProcessExecutor() }) } as never,
            drain: async () => ({
                prompt: 'dispatch: run the task',
                flags: {},
                claimed: [{ id: 'm-warm', attempts: 1 }],
                requestKeys: ['run-1/work'],
            }),
            memberSession: {
                executors: [{ name: 'e1', agent: 'codex' }],
                env: {},
                getDb: async () => db,
                warn: () => {},
                processFactory: () =>
                    fakeProcess(async () => {
                        throw new Error('the keyed run must never touch the persistent stdin');
                    }),
                sessionCapability: () => ({ supportsPersistentStdin: true, supportsResumeById: true }) as never,
            },
            ...overrides,
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        return threaded;
    }

    test('1558 AC1: a normal keyed drain threads NO warm dispatcher — the member session is not a warm holder', async () => {
        expect(await keyedTurn('baseline', { warmPool: undefined })).toBe(false);
    });

    test('1558 AC2: an explicitly injected pool keeps the warm dispatcher available', async () => {
        expect(await keyedTurn('injected', { warmPool: testWarmPool() })).toBe(true);
    });
});

/**
 * 1422 — CancelTask stops ONE run, not the member loop.
 *
 * The failure modes: a cancel that kills the loop (today's `supervisor().stop`), a cancel the
 * running child never sees, a cancel file that aborts a LATER run, and a poll that keeps ticking
 * after the drain settles.
 */
describe('1422 cancel-a-run', () => {
    function keyedDeps(db: DbAdapter, cwd: string, overrides: Record<string, unknown> = {}): AgentLoopDeps {
        return memberDeps(db, {
            cwd,
            fleet: {
                load: async () => ({ enabled: true }),
                resolveOrchestrator: async () => null,
                assertLaunchGroundTruth: async () => {},
            } as unknown as FleetService,
            drain: async () => ({
                prompt: 'dispatch: run the task',
                flags: {},
                claimed: [{ id: 'm-cancel', attempts: 1 }],
                requestKeys: ['0001'],
            }),
            ...overrides,
        });
    }

    /** A persistent-process double: the keyed path must never reach this stdin send. */
    const fakeProcess = (send: (message: string) => Promise<{ ok: boolean }>) => ({
        start: async () => {},
        stop: async () => {},
        send,
        getStatus: () => 'running' as const,
        getExitCode: () => null,
    });

    const memberSessionStub = (db: DbAdapter) =>
        ({
            executors: [{ name: 'e1', agent: 'pi' }],
            env: {},
            getDb: async () => db,
            warn: () => {},
            processFactory: () => fakeProcess(async () => ({ ok: true })),
            sessionCapability: () => ({ mode: 'persistent', supportsSessionDir: false }) as never,
        }) as never;

    for (const nested of [true, false]) {
        test(`1768 parent cancellation stops only its Fleet work, including queued turns (nested=${nested})`, async () => {
            const db = await memDb();
            const cwd = mkdtempSync(join(tmpdir(), 'loop-parent-cancel-'));
            try {
                const runs = new RunDao(db);
                const parent = await runs.open({ status: 'running' });
                const other = await runs.open({ status: 'running' });
                const keys = [`${parent.id}/review`, `${parent.id}/queued`, `${other.id}/next`];
                for (const [index, state] of ['review', 'queued', 'next'].entries()) {
                    await writeFleetWorkItem(
                        cwd,
                        index === 2 ? other.id : parent.id,
                        state,
                        { input: state, role: 'reviewer' },
                        {},
                    );
                }
                const called: string[] = [];
                const settled: string[] = [];
                let canceled: ReturnType<WorkflowAppService['cancel']> | undefined;
                let aborted = false;
                const agent = {
                    runTraced: async (
                        prompt: string,
                        _flags: unknown,
                        _deps: unknown,
                        execution: { signal?: AbortSignal },
                    ) => {
                        called.push(prompt);
                        if (called.length === 1) {
                            canceled = workflow.cancel(parent.id);
                            await loopSleep(2000, execution.signal);
                            aborted = execution.signal?.aborted === true;
                        }
                        return { exitCode: execution.signal?.aborted ? 3 : 0, stdout: '' };
                    },
                } as unknown as AgentService;
                const workflow = new WorkflowAppService({
                    cwd,
                    getDb: async () => db,
                    agentService: () => agent,
                    ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as never,
                    hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
                });
                let i = 0;
                const deps = keyedDeps(db, cwd, {
                    agentService: () => agent,
                    memberSession: memberSessionStub(db),
                    ...(nested ? { memberWorkflow: workflow.memberContinuation() } : {}),
                    drain: async () => ({
                        prompt: 'dispatch',
                        flags: { agent: 'pi' },
                        claimed: [{ id: `msg-${i}`, attempts: 1 }],
                        requestKeys: [keys[i++]],
                    }),
                    settle: async (_claimed: InboxClaim[], outcome: string) => {
                        settled.push(outcome);
                    },
                });
                await runAgentLoopCore(deps, {
                    recipient: 'member-1',
                    pollMs: 10,
                    flags: {},
                    runtime: { maxIterations: 3 },
                });
                const result = await canceled;
                expect(result?.finalized).toBe(true);
                expect(aborted).toBe(true);
                expect(called).toEqual(['review', 'next']);
                expect(settled).toEqual(['accepted', 'accepted', 'accepted']);
                expect((await runs.traceRowById(other.id))?.status).toBe('running');
                const children = await new CoordinationRunDao(db).listByParentRunId(parent.id);
                expect(children.map((row) => row.status)).toEqual(['errored', 'errored']);
                expect(result).toMatchObject({ memberCancels: [{ runId: children[0]?.run_id, stopped: true }] });
            } finally {
                rmSync(cwd, { recursive: true, force: true });
            }
        });
    }

    test('a cancel request aborts only that run child, and the loop keeps draining', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-cancel-'));
        const settled: string[] = [];
        let signal: AbortSignal | undefined;
        let drains = 0;
        const deps = keyedDeps(db, cwd, {
            agentService: (bus: { emit: (name: string, payload: unknown) => void }) => ({
                run: async (_input: string, flags: Record<string, unknown>, runDeps?: { signal?: AbortSignal }) => {
                    drains += 1;
                    signal = runDeps?.signal;
                    const runId = String(flags['run-id']);
                    expect(runId).not.toBe('');
                    // The drain announces its own start, as a real one does (0831 accepted).
                    bus.emit('agent.invoke.start', { operation: 'prompt' });
                    // The server writes this file; the member's 1s poll is what must see it.
                    const requested = join(cwd, '.spur', 'run', runId, 'cancel-requested');
                    mkdirSync(dirname(requested), { recursive: true });
                    writeFileSync(requested, new Date().toISOString());
                    const deadline = Date.now() + 5_000;
                    while (runDeps?.signal?.aborted !== true && Date.now() < deadline) {
                        await new Promise((resolve) => setTimeout(resolve, 50));
                    }
                    expect(runDeps?.signal?.aborted).toBe(true);
                    return 3; // a killed child, reported by the runner's signal
                },
                runTraced: async () => ({}),
            }),
            settle: async (claimed: InboxClaim[], outcome: string) => {
                settled.push(`${claimed.map((claim) => claim.id).join(',')}:${outcome}`);
            },
            memberSession: memberSessionStub(db),
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            // The poll interval is a frozen 1s constant; maxIterations 2 proves the loop survives.
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 2 },
        });
        expect(code).toBe(0);
        expect(signal).toBeDefined();
        // One abort, then the loop claimed its next request instead of dying with the child.
        expect(drains).toBe(2);
        // A cancelled run settles DELIVERED — releasing it would replay the cancelled work ahead
        // of the member's next queued request (observed: the next task starved behind a redelivery).
        expect(settled[0]).toBe('m-cancel:accepted');
    });

    test('a named A2A member drains from its linked worktree and records the branch', async () => {
        const db = await memDb();
        const scratch = mkdtempSync(join(tmpdir(), 'loop-a2a-lane-'));
        const cwd = join(scratch, 'project');
        const laneRoot = join(scratch, 'lanes');
        mkdirSync(cwd);
        mkdirSync(laneRoot);
        try {
            const lane = lanePath(cwd, laneRoot, 'dev', 1);
            const git = (...args: string[]) => {
                const result = Bun.spawnSync({ cmd: ['git', ...args], cwd });
                expect(result.exitCode).toBe(0);
            };
            git('init', '-b', 'main');
            git(
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.test',
                'commit',
                '--allow-empty',
                '-m',
                'fixture',
            );
            git('worktree', 'add', '-b', 'lane/dev', lane);
            const inbox = new InboxService({ getDb: async () => db });
            const key = 'a2a:member-1:branch-proof';
            const { message } = await inbox.send({
                from: 'a2a',
                to: 'member-1',
                kind: 'request',
                body: 'proof',
                requestKey: key,
            });
            let runCwd: unknown;
            let branch: string | undefined;
            const deps = keyedDeps(db, cwd, {
                fleet: {
                    load: async () => ({ enabled: true, maxWriters: 1, laneRoot }),
                    resolveOrchestrator: async () => null,
                    memberAddresses: async () => [{ instanceId: 'member-1', localId: 'dev' }],
                },
                drain: async () => ({
                    prompt: 'proof',
                    flags: {},
                    claimed: [{ id: message.id, attempts: 1 }],
                    requestKeys: [key],
                }),
                agentService: (bus: { emit: (name: string, payload: unknown) => void }) => ({
                    run: async (_input: string, flags: Record<string, unknown>) => {
                        runCwd = flags.cwd;
                        branch = readFileSync(
                            join(cwd, '.spur/run', String(flags['run-id']), 'a2a-branch'),
                            'utf8',
                        ).trim();
                        bus.emit('agent.invoke.start', { operation: 'prompt' });
                        return 0;
                    },
                }),
            });
            expect(
                await runAgentLoopCore(deps, {
                    recipient: 'member-1',
                    pollMs: 10,
                    flags: {},
                    runtime: { maxIterations: 1 },
                }),
            ).toBe(0);
            expect(runCwd).toBe(lane);
            expect(branch).toBe('lane/dev');
        } finally {
            await db.close();
            rmSync(scratch, { recursive: true, force: true });
        }
    });

    const laneRequestKeys = ['a2a:member-1:missing-lane', 'a2a::missing-lane'];
    test.each(laneRequestKeys)('a lane-mode A2A request %s needs a worktree', async (key) => {
        const db = await memDb();
        const scratch = mkdtempSync(join(tmpdir(), 'loop-a2a-no-lane-'));
        try {
            const inbox = new InboxService({ getDb: async () => db });
            const { message } = await inbox.send({
                from: 'a2a',
                to: 'member-1',
                kind: 'request',
                body: 'proof',
                requestKey: key,
            });
            const calls: string[] = [];
            const outcomes: string[] = [];
            const deps = keyedDeps(db, scratch, {
                fleet: {
                    load: async () => ({ enabled: true, maxWriters: 1 }),
                    resolveOrchestrator: async () => null,
                    memberAddresses: async () => [{ instanceId: 'member-1', localId: 'dev' }],
                },
                drain: async () => ({
                    prompt: 'proof',
                    flags: {},
                    claimed: [{ id: message.id, attempts: 1 }],
                    requestKeys: [key],
                }),
                agentService: () => ({
                    run: async (prompt: string) => {
                        calls.push(prompt);
                        return 0;
                    },
                }),
                settle: async (_claimed: InboxClaim[], outcome: string) => {
                    outcomes.push(outcome);
                },
            });
            await runAgentLoopCore(deps, {
                recipient: 'member-1',
                pollMs: 10,
                flags: {},
                runtime: { maxIterations: 1 },
            });
            expect(calls).toEqual([]);
            expect(outcomes).toEqual(['not-started']);
        } finally {
            await db.close();
            rmSync(scratch, { recursive: true, force: true });
        }
    });

    test('a keyed drain with no cancel request runs to completion, untruncated', async () => {
        const db = await memDb();
        const cwd = mkdtempSync(join(tmpdir(), 'loop-no-cancel-'));
        let signal: AbortSignal | undefined;
        const deps = keyedDeps(db, cwd, {
            agentService: (bus: { emit: (name: string, payload: unknown) => void }) => ({
                run: async (_input: string, _flags: Record<string, unknown>, runDeps?: { signal?: AbortSignal }) => {
                    signal = runDeps?.signal;
                    bus.emit('agent.invoke.start', { operation: 'prompt' });
                    return 0;
                },
                runTraced: async () => ({}),
            }),
            memberSession: memberSessionStub(db),
        });
        const code = await runAgentLoopCore(deps, {
            recipient: 'member-1',
            pollMs: 10,
            flags: {},
            runtime: { maxIterations: 1 },
        });
        expect(code).toBe(0);
        expect(signal?.aborted).toBe(false);
    });

    describe('1511 ephemeral messageId-bound loop', () => {
        test('claims only the target messageId, runs once, and leaves older queued messages untouched', async () => {
            const db = await memDb();
            const cwd = mkdtempSync(join(tmpdir(), 'loop-ephemeral-'));
            try {
                const inbox = new InboxService({ getDb: async () => db });
                const older = await inbox.send({ from: 'operator', to: 'member-1', body: 'older task' });
                const target = await inbox.send({
                    from: 'operator',
                    to: 'member-1',
                    body: 'target task',
                    requestKey: 'a2a:member-1:req-1',
                });
                const prompts: string[] = [];
                const deps = keyedDeps(db, cwd, {
                    agentService: (bus: { emit: (name: string, payload: unknown) => void }) => ({
                        run: async (body: string) => {
                            prompts.push(body);
                            bus.emit('agent.invoke.start', { operation: 'prompt' });
                            return 0;
                        },
                        runTraced: async () => ({}),
                    }),
                    memberSession: memberSessionStub(db),
                    settle: async (claims: InboxClaim[], outcome: 'accepted' | 'not-started') => {
                        await inbox.settle(claims, outcome);
                    },
                });
                const code = await runAgentLoopCore(deps, {
                    recipient: 'member-1',
                    pollMs: 10,
                    flags: {},
                    messageId: target.message.id,
                });
                expect(code).toBe(0);
                expect(prompts).toHaveLength(1);
                expect(prompts[0]).toContain('target task');
                expect(prompts[0]).not.toContain('older task');
                expect((await inbox.get(target.message.id))?.status).toBe('delivered');
                expect((await inbox.get(older.message.id))?.status).toBe('queued');
            } finally {
                await db.close();
                rmSync(cwd, { recursive: true, force: true });
            }
        });

        test('refuses wrong-target messageId and concurrent already-claimed messageId without starting a turn', async () => {
            const db = await memDb();
            const cwd = mkdtempSync(join(tmpdir(), 'loop-ephemeral-race-'));
            try {
                const inbox = new InboxService({ getDb: async () => db });
                const other = await inbox.send({ from: 'operator', to: 'member-2', body: 'wrong member' });
                const mine = await inbox.send({ from: 'operator', to: 'member-1', body: 'already claimed' });
                await inbox.claimById(mine.message.id);
                let runs = 0;
                const deps = keyedDeps(db, cwd, {
                    agentService: () => ({
                        run: async () => {
                            runs += 1;
                            return 0;
                        },
                        runTraced: async () => ({}),
                    }),
                    memberSession: memberSessionStub(db),
                });
                expect(
                    await runAgentLoopCore(deps, {
                        recipient: 'member-1',
                        pollMs: 10,
                        flags: {},
                        messageId: other.message.id,
                    }),
                ).toBe(0);
                expect(
                    await runAgentLoopCore(deps, {
                        recipient: 'member-1',
                        pollMs: 10,
                        flags: {},
                        messageId: mine.message.id,
                    }),
                ).toBe(0);
                expect(runs).toBe(0);
                expect((await inbox.get(other.message.id))?.status).toBe('queued');
            } finally {
                await db.close();
                rmSync(cwd, { recursive: true, force: true });
            }
        });
    });
});

// Keep the EventBus import meaningful for the type-level contract check above.
void EventBus;
