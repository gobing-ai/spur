import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { taskOutcome } from '../../src/services/a2a-task-mapping';
import { A2aTaskService } from '../../src/services/a2a-task-service';
import type { ResolvedFleetMember } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';
import {
    DEFAULT_MEMBER_WAIT_MS,
    dispatchToNamedMember,
    type MemberDispatchDeps,
    memberDelivery,
    resolveMemberAddress,
} from '../../src/services/member-dispatch';
import { accepted, completed, failed, refused, unknownAfterWait } from '../support/a2a-fakes';

function member(overrides: Partial<ResolvedFleetMember> = {}): ResolvedFleetMember {
    return {
        instanceId: 'proj-coder',
        localId: 'coder',
        role: 'coder',
        executor: 'codex',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
        ...overrides,
    };
}

function remote(): ResolvedFleetMember {
    return member({ instanceId: 'proj-remote', localId: 'remote', executor: '', a2a: './card.json' });
}

function localDeps(opts: {
    members?: ResolvedFleetMember[];
    live?: boolean;
    outcome?: ReturnType<typeof taskOutcome>;
    withTasks?: boolean;
}) {
    const sent: Array<{ member: string; from: string; body: string }> = [];
    const ephemeralCalls: Array<{ member: string; messageId: string }> = [];
    const defaultOutcome = opts.outcome ?? taskOutcome('TASK_STATE_COMPLETED', { runId: 'run-1' });
    return {
        sent,
        ephemeralCalls,
        dispatchDeps: {
            members: async () => opts.members ?? [member()],
            live: async () => opts.live === true,
            ...(opts.withTasks === false
                ? {}
                : {
                      tasks: {
                          send: async (m, msg) => {
                              sent.push({ member: m.instanceId, from: msg.from, body: msg.body });
                              return taskOutcome(
                                  'TASK_STATE_SUBMITTED',
                                  {},
                                  {
                                      id: msg.messageId,
                                      contextId: 'ctx-1',
                                      status: { state: 'TASK_STATE_SUBMITTED' },
                                  },
                              );
                          },
                          get: async () => defaultOutcome,
                          awaitOutcome: async () => defaultOutcome,
                      },
                  }),
            runEphemeral: async (m, messageId) => {
                ephemeralCalls.push({ member: m.instanceId, messageId });
            },
        } satisfies MemberDispatchDeps,
    };
}

describe('named-member card routing (G81 1511, ADR-148 §3.2)', () => {
    test('R1: the local id and the full instance id both address the member', () => {
        expect(resolveMemberAddress([member()], 'coder')).toEqual({ member: member() });
        expect(resolveMemberAddress([member()], 'proj-coder')).toEqual({ member: member() });
    });

    test('R1: an unknown address names the declared members', () => {
        const resolution = resolveMemberAddress([member()], 'nope');
        expect('unavailable' in resolution && resolution.unavailable).toContain('no declared fleet member "nope"');
        expect('unavailable' in resolution && resolution.unavailable).toContain('proj-coder');
    });

    test('a local id matching two members is an ambiguity, never a silent pick', () => {
        const resolution = resolveMemberAddress(
            [member(), member({ instanceId: 'other-coder', localId: 'coder' })],
            'coder',
        );
        expect('unavailable' in resolution && resolution.unavailable).toContain('matches 2 declared fleet members');
        expect('unavailable' in resolution && resolution.addressMatched).toBe(true);
    });

    test('P3: a FRAGMENT of an id never matches — only the exact local id does', () => {
        expect(resolveMemberAddress([member()], 'der')).toMatchObject({ addressMatched: false });
        expect(resolveMemberAddress([member()], 'oder')).toMatchObject({ addressMatched: false });
        expect(resolveMemberAddress([member()], 'proj-code')).toMatchObject({ addressMatched: false });
    });

    test('R5: a DISABLED member does not resolve — the same refusal the role path makes', () => {
        const resolution = resolveMemberAddress([member({ enabled: false })], 'coder');
        expect('unavailable' in resolution && resolution.addressMatched).toBe(true);
        expect('unavailable' in resolution && resolution.unavailable).toContain('member "proj-coder"');
        expect('unavailable' in resolution && resolution.unavailable).toContain('disabled');
    });

    test('P2: an unavailable member reports that the address matched, so the CLI refuses instead of re-targeting', async () => {
        const disabled = await dispatchToNamedMember(
            'coder',
            'x',
            localDeps({ members: [member({ enabled: false })] }).dispatchDeps,
        );
        expect(disabled).toMatchObject({ route: 'unavailable', addressMatched: true });
        const executorless = await dispatchToNamedMember(
            'coder',
            'x',
            localDeps({ members: [member({ executor: '' })] }).dispatchDeps,
        );
        expect(executorless).toMatchObject({ route: 'unavailable', addressMatched: true });
        expect(executorless.route === 'unavailable' && executorless.reason).toContain('no resolved executor');
        const unknown = await dispatchToNamedMember('nope', 'x', localDeps({}).dispatchDeps);
        expect(unknown).toMatchObject({ route: 'unavailable', addressMatched: false });
    });

    test('memberDelivery derives local vs remote vs unavailable from the card', () => {
        expect(memberDelivery(member(), true)).toMatchObject({
            route: 'local',
            reason: 'local card — live member loop',
        });
        const ephemeral = memberDelivery(member(), false);
        expect(ephemeral.route).toBe('local');
        expect(ephemeral.reason).toContain("executor 'codex'");
        expect(memberDelivery(member({ enabled: false }), true).route).toBe('unavailable');
        // An a2aEnv member whose variable is unset on this host names the variable, not "disabled".
        const unaddressed = memberDelivery(member({ enabled: false, a2aEnv: 'PEER_A2A_URL' }), true);
        expect(unaddressed.route).toBe('unavailable');
        expect(unaddressed.reason).toContain('PEER_A2A_URL');
        expect(unaddressed.reason).not.toContain('enabled: false');
        expect(memberDelivery(member({ executor: '' }), false).reason).toContain('no resolved executor');
        expect(memberDelivery(remote(), false).route).toBe('remote');
        expect(memberDelivery(remote(), true).route).toBe('remote');
    });

    test('AC1: no daemon running → local route sends via A2aTaskService and runs ephemeral loop once', async () => {
        const { dispatchDeps, sent, ephemeralCalls } = localDeps({ live: false });
        const result = await dispatchToNamedMember('coder', 'do the thing', dispatchDeps);
        expect(result.route).toBe('local');
        expect(result.route === 'local' && result.outcome.state).toBe('TASK_STATE_COMPLETED');
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ member: 'proj-coder', from: 'operator', body: 'do the thing' });
        expect(ephemeralCalls).toHaveLength(1);
    });

    test('AC2: a live local member sends via A2aTaskService and does not spawn an ephemeral loop', async () => {
        const { dispatchDeps, sent, ephemeralCalls } = localDeps({ live: true });
        const result = await dispatchToNamedMember('coder', 'do the thing', dispatchDeps);
        expect(result.route).toBe('local');
        expect(result.route === 'local' && result.outcome.state).toBe('TASK_STATE_COMPLETED');
        expect(sent).toHaveLength(1);
        expect(ephemeralCalls).toHaveLength(0);
    });

    test('R3: an outcome-unknown local dispatch is reported, never re-run', async () => {
        const { dispatchDeps, sent } = localDeps({
            live: true,
            outcome: taskOutcome('TASK_STATE_WORKING', { outcome: 'outcome-unknown', reason: 'wait-expired' }),
        });
        const result = await dispatchToNamedMember('coder', 'do the thing', dispatchDeps);
        expect(result.route).toBe('local');
        expect(result.route === 'local' && result.outcome.metadata.outcome).toBe('outcome-unknown');
        expect(sent).toHaveLength(1);
    });

    test('R3: real A2aTaskService.awaitOutcome bounds wait and ends as outcome-unknown when claimed', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-wait-'));
        try {
            let clock = 0;
            const tasks = new A2aTaskService({
                getDb: async () => db,
                fs: createNodeFileSystem(cwd),
                runDir: join(cwd, '.spur/run'),
                cwd,
                members: async () => [member()],
                now: () => clock,
                sleep: async (ms) => {
                    clock += ms;
                },
            });
            const inbox = new InboxService({ getDb: async () => db });
            const result = await dispatchToNamedMember('coder', 'do the thing', {
                members: async () => [member()],
                live: async () => true,
                tasks: {
                    send: async (m, msg, o) => {
                        const res = await tasks.send(m, msg, o);
                        if (res.task !== undefined) await inbox.claimById(res.task.id);
                        return res;
                    },
                    get: (m, id) => tasks.get(m, id),
                    awaitOutcome: (m, id, o) => tasks.awaitOutcome(m, id, o),
                },
            });
            expect(result.route).toBe('local');
            expect(result.route === 'local' && result.outcome.metadata.outcome).toBe('outcome-unknown');
            expect(clock).toBe(DEFAULT_MEMBER_WAIT_MS);
        } finally {
            await db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('R3: an already-aborted signal ends awaitOutcome immediately without sleeping', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-abort-'));
        try {
            let sleeps = 0;
            const abort = new AbortController();
            abort.abort();
            const tasks = new A2aTaskService({
                getDb: async () => db,
                fs: createNodeFileSystem(cwd),
                runDir: join(cwd, '.spur/run'),
                cwd,
                members: async () => [member()],
                sleep: async () => {
                    sleeps += 1;
                },
            });
            const inbox = new InboxService({ getDb: async () => db });
            const result = await dispatchToNamedMember(
                'coder',
                'do the thing',
                {
                    members: async () => [member()],
                    live: async () => true,
                    tasks: {
                        send: async (m, msg, o) => {
                            const res = await tasks.send(m, msg, o);
                            if (res.task !== undefined) await inbox.claimById(res.task.id);
                            return res;
                        },
                        get: (m, id) => tasks.get(m, id),
                        awaitOutcome: (m, id, o) => tasks.awaitOutcome(m, id, o),
                    },
                },
                { signal: abort.signal },
            );
            expect(result.route).toBe('local');
            expect(result.route === 'local' && result.outcome.metadata.outcome).toBe('outcome-unknown');
            expect(sleeps).toBe(0);
        } finally {
            await db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('an undeclared address is unavailable with the fix named', async () => {
        const { dispatchDeps } = localDeps({});
        const result = await dispatchToNamedMember('ghost', 'do the thing', dispatchDeps);
        expect(result.route).toBe('unavailable');
    });
});

describe('1334/1511: remote A2A member route', () => {
    test('no serve takes the in-process transport and returns remote route + outcome', async () => {
        const calls: unknown[][] = [];
        const result = await dispatchToNamedMember('remote', 'read only', {
            members: async () => [remote()],
            live: async () => false,
            tasks: {
                send: async () => accepted('a2a-1'),
                get: async () => null,
                awaitOutcome: async (): Promise<never> => {
                    throw new Error('the outcome wait must not run for a not-live transport turn');
                },
            },
            a2a: async (m, prompt, opts) => {
                calls.push([m.instanceId, prompt, opts.fromId]);
                return {
                    state: 'TASK_STATE_COMPLETED',
                    metadata: {},
                    messageId: 'a2a-1',
                    output: 'remote answer',
                };
            },
        });
        expect(result).toMatchObject({
            route: 'remote',
            messageId: 'a2a-1',
            output: 'remote answer',
            outcome: { state: 'TASK_STATE_COMPLETED' },
        });
        expect(calls).toEqual([['proj-remote', 'read only', 'operator']]);
    });

    test('an A2A not-started is terminal for the remote route', async () => {
        const result = await dispatchToNamedMember('remote', 'read only', {
            members: async () => [remote()],
            live: async () => false,
            tasks: {
                send: async () => accepted('a2a-2'),
                get: async () => null,
                awaitOutcome: async () => completed('a2a-2'),
            },
            a2a: async () => ({
                state: 'TASK_STATE_REJECTED',
                metadata: { outcome: 'not-started', reason: 'card unreachable' },
                messageId: 'a2a-2',
            }),
        });
        expect(result).toMatchObject({
            route: 'remote',
            reason: 'card unreachable',
            outcome: { state: 'TASK_STATE_REJECTED', metadata: { outcome: 'not-started' } },
        });
    });

    test('a live A2A member takes one keyed request and reads its result artifact', async () => {
        const result = await dispatchToNamedMember('remote', 'read only', {
            members: async () => [remote()],
            live: async () => true,
            tasks: {
                send: async (target, message) => {
                    expect({ member: target.instanceId, fromId: message.from, body: message.body }).toMatchObject({
                        member: 'proj-remote',
                        fromId: 'operator',
                        body: 'read only',
                    });
                    return accepted('a2a-live');
                },
                get: async () => null,
                awaitOutcome: async () => completed('a2a-live', { runId: 'run-a2a' }),
            },
            a2a: async () => {
                throw new Error('the in-process shortcut must not run when live');
            },
            a2aOutput: async (runId) => (runId === 'run-a2a' ? 'warm remote answer' : undefined),
        });
        expect(result).toMatchObject({
            route: 'remote',
            output: 'warm remote answer',
            outcome: { state: 'TASK_STATE_COMPLETED', metadata: { runId: 'run-a2a' } },
        });
    });

    test('an unwired A2A turn service is an explicit unavailable', async () => {
        const result = await dispatchToNamedMember('remote', 'read only', {
            members: async () => [remote()],
            live: async () => false,
            tasks: {
                send: async () => accepted('a2a-3'),
                get: async () => null,
                awaitOutcome: async () => completed('a2a-3'),
            },
        });
        expect(result).toMatchObject({ route: 'unavailable', addressMatched: true });
    });

    test('covers unavailable dispatcher/tasks/ephemeral and failed/not-started/outcome-unknown live receipts', async () => {
        const missingDispatcher = await dispatchToNamedMember('remote', 'read only', {
            members: async () => [remote()],
            live: async () => true,
        });
        expect(missingDispatcher.route).toBe('unavailable');

        for (const status of ['completed', 'failed', 'not-started', 'outcome-unknown'] as const) {
            const res = await dispatchToNamedMember('remote', 'read only', {
                members: async () => [remote()],
                live: async () => true,
                tasks: {
                    send: async () => accepted('m-1'),
                    get: async () => null,
                    awaitOutcome: async () =>
                        status === 'completed'
                            ? completed('m-1', { runId: 'r-1' })
                            : status === 'failed'
                              ? failed('m-1', { runId: 'r-1' })
                              : status === 'not-started'
                                ? refused('member did not claim the request')
                                : unknownAfterWait({ runId: 'r-1' }),
                },
            });
            expect(res.route).toBe('remote');
        }

        const missingTasks = await dispatchToNamedMember('coder', 'do work', {
            members: async () => [member()],
            live: async () => true,
        });
        expect(missingTasks.route).toBe('unavailable');

        const missingEphemeral = await dispatchToNamedMember('coder', 'do work', {
            members: async () => [member()],
            live: async () => false,
            tasks: {
                send: async () => ({
                    state: 'TASK_STATE_SUBMITTED',
                    metadata: {},
                    task: { id: 't-1', contextId: 'c-1', status: { state: 'TASK_STATE_SUBMITTED' } },
                }),
                get: async () => null,
                awaitOutcome: async () => ({ state: 'TASK_STATE_COMPLETED', metadata: {} }),
            },
        });
        expect(missingEphemeral.route).toBe('unavailable');
    });
});
