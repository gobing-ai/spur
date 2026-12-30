import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { validateAgentId } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { A2aMemberTransport } from '../../src/services/a2a-member-transport';
import type { A2aTaskOutcome } from '../../src/services/a2a-task-mapping';
import { A2aTaskService } from '../../src/services/a2a-task-service';
import type { FleetService, ResolvedFleet, ResolvedFleetMember } from '../../src/services/fleet-service';
import {
    dispatchToFleet,
    type FleetDispatchDeps,
    fleetUnavailableOutcome,
    freshReviewerAvailable,
} from '../../src/workflow/fleet-dispatch';
import {
    accepted,
    completed as completedTask,
    type FakeTasks,
    failed,
    refused,
    unknownAfterWait,
} from '../support/a2a-fakes';

/** Enabled coder/reviewer member fixture — desired state only, no liveness (R5). */
function member(overrides: Partial<ResolvedFleetMember> = {}): ResolvedFleetMember {
    return {
        instanceId: 'proj-m1',
        localId: 'm1',
        role: 'coder',
        executor: 'claude',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
        ...overrides,
    };
}

/** Declaration fixture — dispatch reads only `enabled`/`strategy`; members come from `resolve`. */
function declaration(enabled = true, strategy: 'rest' | 'gtd' = 'rest'): AgentFleet {
    return { enabled, strategy, members: [] } as unknown as AgentFleet;
}

function fleetSvc(
    decl: AgentFleet | null,
    members: ResolvedFleetMember[],
    missing: string[] = [],
    projectPath = '/proj',
): FleetService {
    const resolved: ResolvedFleet = { projectPath, enabled: decl?.enabled === true, members, missing };
    return {
        load: async () => decl,
        resolve: async () => resolved,
    } as unknown as FleetService;
}

/** The request shape these tests assert on, synthesized from the dispatch service's send call. */
interface RecordedRequest {
    member: string;
    targetMember?: string;
    fromId: string;
    body: string;
    requestKey?: string;
    taskId?: string;
    parentRunId?: string;
    /** 1583 R2: the typed op the dispatch attached, when it attached one. */
    op?: unknown;
}

/**
 * Recording fake for the two seams the adapter uses (G82 1545: `send` + `awaitOutcome`).
 * `outcome instanceof Error` throws from the send; `failWait` throws from the outcome wait
 * AFTER a successful send — the double-execution regression case (a landed request whose
 * wait failed).
 */
function dispatcher(outcome: A2aTaskOutcome | Error, opts: { failWait?: boolean } = {}) {
    const calls: { request: RecordedRequest; timeoutMs: number }[] = [];
    let queued: RecordedRequest | undefined;
    const tasks: FakeTasks = {
        send: async (member, message, options = {}) => {
            if (outcome instanceof Error) throw outcome;
            queued = {
                member: member.instanceId,
                ...(member.member === undefined ? {} : { targetMember: member.member }),
                fromId: message.from,
                body: message.body,
                ...(message.op === undefined ? {} : { op: message.op }),
                ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
                ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
                ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
            };
            // The service answers with the durable inbox message id, not the client identity.
            return accepted('msg-1');
        },
        get: async () => null,
        awaitOutcome: async (_member, _taskId, waitOpts = {}) => {
            if (opts.failWait === true) throw new Error('coordination receipt read failed');
            if (queued !== undefined)
                calls.push({ request: queued, timeoutMs: waitOpts.timeoutMs ?? Number.POSITIVE_INFINITY });
            if (outcome instanceof Error) throw outcome;
            return outcome;
        },
    };
    return { tasks, calls };
}

function deps(fleet: FleetService, tasks: FakeTasks): FleetDispatchDeps {
    let tick = 0;
    return { fleet, tasks, now: () => (tick += 10) };
}

const completed = completedTask('msg-1', { runId: 'run-1' });

/** Writable project dir for dispatches that reach the prompt-artifact write. */
const tempDirs: string[] = [];
function tempProject(): string {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-'));
    tempDirs.push(dir);
    return dir;
}
afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('dispatchToFleet', () => {
    test('only enqueues a fresh local stage on a member that meets its capability requirements', async () => {
        const project = tempProject();
        const { tasks, calls } = dispatcher(completed);
        const input = {
            role: 'coder',
            prompt: 'implement',
            projectPath: project,
            runId: 'capability-routing',
            state: 'implement',
            requiresCapabilities: { processSpawn: 'available' } as const,
        };
        const unknown = member({ instanceId: 'p-unattested' });
        const capable = member({
            instanceId: 'p-attested',
            executionCapabilities: {
                version: 1,
                axes: { processSpawn: { state: 'available', provenance: 'operator-configured' } },
            },
        });

        await expect(dispatchToFleet(input, deps(fleetSvc(declaration(), [unknown]), tasks))).resolves.toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining('processSpawn: required=available actual=unknown'),
        });
        expect(calls).toHaveLength(0);
        await expect(
            dispatchToFleet(input, deps(fleetSvc(declaration(), [unknown, capable]), tasks)),
        ).resolves.toMatchObject({ status: 'completed', memberId: 'p-attested' });
        expect(calls.map(({ request }) => request.member)).toEqual(['p-attested']);
    });

    test('R1/R2: resolves the role-matching member, persists the prompt artifact and sends one keyed dispatch', async () => {
        const project = tempProject();
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'implement task 0942', projectPath: project, runId: 'run-1', state: 'impl' },
            deps(
                fleetSvc(declaration(), [
                    member({ instanceId: 'p-coder', role: 'coder' }),
                    member({ role: 'reviewer', instanceId: 'p-rev' }),
                ]),
                dispatch,
            ),
        );
        expect(result.status).toBe('completed');
        if (result.status !== 'completed') return;
        expect(result.memberId).toBe('p-coder');
        expect(result.messageId).toBe('msg-1');
        expect(result.runId).toBe('run-1');
        expect(result.durationMs).toBeGreaterThan(0);
        // The durable artifact carries the step prompt itself (ADR-057).
        expect(readFileSync(result.promptPath, 'utf8')).toBe('implement task 0942');
        expect(calls.length).toBe(1);
        // G11 R7: a workflow has no member identity, so it sends as `spur` (the system address)
        // and the dispatching run rides `parentRunId`. The old `workflow-<runId>` fake address
        // made replies land in a mailbox no member owns.
        expect(calls[0]?.request.fromId).toBe('spur');
        expect(calls[0]?.request.parentRunId).toBe('run-1');
        expect(() => validateAgentId(String(calls[0]?.request.fromId))).not.toThrow();
        expect(calls[0]?.request.member).toBe('p-coder');
        expect(calls[0]?.request.requestKey).toBe('run-1/impl');
        expect(calls[0]?.request.body).toContain('state: impl');
        expect(calls[0]?.request.body).toContain('role: coder');
        expect(calls[0]?.request.body).toContain(result.promptPath);
    });

    test('R1: an undeclared timeout waits unbounded rather than inventing a budget', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        expect(calls[0]?.timeoutMs).toBe(Number.POSITIVE_INFINITY);
    });

    test('R2: a declared expectFile that never appeared after completion is failed(missing-artifact)', async () => {
        const project = tempProject();
        const { tasks: dispatch } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: project, expectFile: 'out/verdict.md', runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        expect(result).toEqual({
            status: 'failed',
            memberId: 'proj-m1',
            messageId: 'msg-1',
            reason: 'missing-artifact',
            runId: 'run-1',
        });
    });

    test('R2: an errored receipt is failed(errored)', async () => {
        const { tasks: dispatch } = dispatcher(failed('msg-1', { runId: 'run-2' }));
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        expect(result).toEqual({
            status: 'failed',
            memberId: 'proj-m1',
            messageId: 'msg-1',
            reason: 'errored',
            runId: 'run-2',
        });
    });

    test('R2: a not-started receipt is reported as such, never as a failure', async () => {
        const { tasks: dispatch } = dispatcher(refused('member did not claim the request'));
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        // 1333 R3: a definite not-started carries the MEMBER, so the caller's cold rung
        // can run that member's executor (review P2-2).
        expect(result).toEqual({
            status: 'not-started',
            memberId: 'proj-m1',
            messageId: 'msg-1',
            member: member(),
        });
    });

    test('1583 R2: a stage dispatch carries its work item in the stage.run op', async () => {
        // A project-addressed member is the shape that travels by inbox dispatch (1397 R2); a
        // co-located member runs the in-process turn and never needed a sidecar path.
        const { tasks: dispatch, calls } = dispatcher(completed);
        const project = tempProject();
        const result = await dispatchToFleet(
            {
                role: 'coder',
                prompt: 'x',
                projectPath: project,
                runId: 'r',
                state: 'implement',
                workItem: { options: { role: 'coder' }, vars: { wbs: '1232' } },
            },
            {
                ...deps(
                    fleetSvc(declaration(), [
                        member({
                            instanceId: 'p-remote',
                            role: 'coder',
                            project: 'ts-libs',
                            member: 'coder',
                            authEnv: 'TOKEN',
                        }),
                    ]),
                    dispatch,
                ),
                a2a: { supportsWriteFencing: async () => true } as never,
            },
        );
        expect(result.status).toBe('completed');
        expect(calls[0]?.request.op).toMatchObject({
            schema: 'spur.op/v1',
            type: 'stage',
            id: 'implement',
            action: 'run',
            payload: { workItem: { options: { role: 'coder' }, vars: { wbs: '1232' } } },
        });
    });

    test('R2: an outcome-unknown wait is neither failed nor re-dispatched', async () => {
        const { tasks: dispatch, calls } = dispatcher(unknownAfterWait());
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        expect(result).toEqual({ status: 'outcome-unknown', memberId: 'proj-m1', messageId: 'msg-1' });
        expect(calls.length).toBe(1);
    });

    test('R1: no enabled member for the role is an unavailable value naming the role, not an exception', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'reviewer', prompt: 'review', projectPath: '/proj', runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member({ role: 'coder' })], ['no-enabled-members']), dispatch),
        );
        expect(result).toEqual({ status: 'unavailable', reason: expect.stringContaining("role 'reviewer'") });
        expect(calls.length).toBe(0);
    });

    test('1333 R5: a step naming a DISABLED member is refused by the same resolution as the CLI', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', member: 'm1', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member({ enabled: false })]), dispatch),
        );
        expect(result).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('disabled') });
        expect(calls.length).toBe(0);
    });

    test('1581 R3: a member whose accepts excludes stage.run is skipped and named, never dispatched', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            {
                role: 'coder',
                prompt: 'x',
                projectPath: tempProject(),
                runId: 'r',
                state: 's',
                requireDiff: true,
            },
            deps(fleetSvc(declaration(), [member({ role: 'coder', accepts: ['task.*'] })]), dispatch),
        );
        expect(result).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining('stage.run'),
        });
        expect(calls.length).toBe(0);
    });

    test('R1: a disabled fleet is unavailable before any send', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: '/proj', runId: 'r', state: 's' },
            deps(fleetSvc(declaration(false), [member()]), dispatch),
        );
        expect(result).toEqual({ status: 'unavailable', reason: expect.stringContaining('disabled') });
        expect(calls.length).toBe(0);
    });

    test('R1: no agent.fleet declaration is unavailable with the fix named', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: '/proj', runId: 'r', state: 's' },
            deps(fleetSvc(null, [], ['no-declaration']), dispatch),
        );
        expect(result).toEqual({ status: 'unavailable', reason: expect.stringContaining('agent.fleet') });
        expect(calls.length).toBe(0);
    });

    test('ADR-121: a reviewer dispatch rejects every member carrying a reusable session BEFORE send', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'reviewer', prompt: 'review', projectPath: '/proj', runId: 'r', state: 's' },
            deps(
                fleetSvc(declaration(), [
                    member({ instanceId: 'p-rev', role: 'reviewer', session: { mode: 'persistent' } }),
                    member({ instanceId: 'p-rev2', role: 'reviewer', session: { mode: 'resume' } }),
                ]),
                dispatch,
            ),
        );
        expect(result).toEqual({ status: 'unavailable', reason: expect.stringContaining('ADR-121') });
        expect(calls.length).toBe(0);
    });

    test('ADR-121: a one-shot member counts as fresh for a reviewer dispatch', async () => {
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'reviewer', prompt: 'review', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member({ role: 'reviewer', session: { mode: 'one-shot' } })]), dispatch),
        );
        expect(result.status).toBe('completed');
        expect(calls.length).toBe(1);
    });

    test('R1: gtd prefers the member without a session in flight; rest keeps declaration order', async () => {
        const busy = member({ instanceId: 'p-busy', session: { mode: 'persistent' } });
        const fresh = member({ instanceId: 'p-idle' });
        const a = dispatcher(completed);
        await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(true, 'gtd'), [busy, fresh]), a.tasks),
        );
        expect(a.calls[0]?.request.member).toBe('p-idle');
        const b = dispatcher(completed);
        await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(true, 'rest'), [busy, fresh]), b.tasks),
        );
        expect(b.calls[0]?.request.member).toBe('p-busy');
    });

    test('R2: a receipt wait that throws AFTER a landed send is outcome-unknown — never a fallback-eligible unavailable', async () => {
        const { tasks: dispatch } = dispatcher(completed, { failWait: true });
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        // The message is queued and the member may already be working: reporting
        // `unavailable` here would let `executorFallback: traditional` re-run the stage
        // and execute the same request twice.
        expect(result).toEqual({ status: 'outcome-unknown', memberId: 'proj-m1', messageId: 'msg-1' });
    });

    test('R3: a failing send reads as an unavailable value naming the member, never a throw', async () => {
        const { tasks: dispatch } = dispatcher(new Error('inbox db locked'));
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            deps(fleetSvc(declaration(), [member()]), dispatch),
        );
        // 1333 R3: a post-resolution failure carries the member, so the caller can default
        // a LOCAL member to the cold rung (an unresolved one still fails).
        expect(result).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining('inbox db locked'),
            member: { instanceId: 'proj-m1' },
        });
    });
});

describe('fleetUnavailableOutcome', () => {
    test('falls back ONLY when executorFallback is declared traditional', () => {
        expect(fleetUnavailableOutcome('fleet is disabled', 'traditional')).toEqual({
            mode: 'fallback',
            fallbackReason: 'fleet is disabled',
        });
    });

    test('otherwise fails explicitly with the 0937 failed-agent reason', () => {
        const outcome = fleetUnavailableOutcome('fleet is disabled', undefined);
        expect(outcome.mode).toBe('fail');
        if (outcome.mode !== 'fail') return;
        expect(outcome.error).toContain('failed-agent');
        expect(outcome.error).toContain('fleet is disabled');
    });
});

describe('1334: A2A member dispatch under the fleet surface', () => {
    const remote = () => member({ instanceId: 'proj-remote', localId: 'remote', executor: '', a2a: './card.json' });
    const a2aDeps = (
        project: string,
        turn: {
            state: 'TASK_STATE_COMPLETED' | 'TASK_STATE_FAILED' | 'TASK_STATE_REJECTED' | 'TASK_STATE_UNSPECIFIED';
            reason?: string;
            remoteBranch?: string;
            /** Set for the two uncertainty markers; a terminal state carries none. */
            outcome?: 'not-started' | 'outcome-unknown';
        },
        withService = true,
        writeFenced = false,
    ): FleetDispatchDeps => ({
        ...deps(fleetSvc(declaration(), [remote()], [], project), dispatcher(completed).tasks),
        ...(withService
            ? {
                  a2a: {
                      supportsWriteFencing: async () => writeFenced,
                      runMessage: async (_member: unknown, messageId: string) => ({
                          state: turn.state,
                          metadata: {
                              runId: 'run-a2a',
                              ...(turn.reason === undefined ? {} : { reason: turn.reason }),
                              ...(turn.remoteBranch === undefined ? {} : { remoteBranch: turn.remoteBranch }),
                              ...(turn.outcome === undefined ? {} : { outcome: turn.outcome }),
                          },
                          messageId,
                          remoteTaskId: 'remote-task-1',
                      }),
                  } as unknown as A2aMemberTransport,
              }
            : {}),
    });

    test('an A2A turn ends in the existing completed fleet receipt, without a receipt poll', async () => {
        const project = tempProject();
        const dispatchDeps = a2aDeps(project, { state: 'TASK_STATE_COMPLETED' });
        const runMessage = dispatchDeps.a2a?.runMessage.bind(dispatchDeps.a2a);
        if (dispatchDeps.a2a === undefined || runMessage === undefined) throw new Error('missing A2A fixture');
        dispatchDeps.a2a.runMessage = async (target, messageId, options) => {
            expect(options?.parentRunId).toBe('run-1');
            return runMessage(target, messageId, options);
        };
        const result = await dispatchToFleet(
            {
                role: 'coder',
                member: 'remote',
                prompt: 'read only',
                projectPath: project,
                runId: 'run-1',
                state: 'review',
            },
            dispatchDeps,
        );
        expect(result).toMatchObject({
            status: 'completed',
            memberId: 'proj-remote',
            messageId: 'msg-1',
            runId: 'run-a2a',
            member: { a2a: './card.json' },
        });
        if (result.status === 'completed') expect(readFileSync(result.promptPath, 'utf8')).toBe('read only');
    });

    test('1337 R4: an A2A completed dispatch carries the remote branch into the fleet receipt', async () => {
        const project = tempProject();
        const result = await dispatchToFleet(
            {
                role: 'coder',
                member: 'remote',
                prompt: 'mutate the tree',
                projectPath: project,
                requireDiff: true,
                runId: 'run-remote-branch',
                state: 'implement',
            },
            a2aDeps(project, { state: 'TASK_STATE_COMPLETED', remoteBranch: 'sp/remote-e2e' }, true, true),
        );
        expect(result).toMatchObject({ status: 'completed', remoteBranch: 'sp/remote-e2e' });
    });

    test('1337: a pre-enqueue card failure is an unavailable result, not an exception', async () => {
        const project = tempProject();
        const deps = a2aDeps(project, { state: 'TASK_STATE_COMPLETED' });
        if (deps.a2a === undefined) throw new Error('test requires an A2A transport');
        deps.a2a.supportsWriteFencing = async () => {
            throw new Error('card unavailable');
        };
        const result = await dispatchToFleet(
            {
                role: 'coder',
                member: 'remote',
                prompt: 'mutate',
                projectPath: project,
                requireDiff: true,
                runId: 'run-card-down',
                state: 'implement',
            },
            deps,
        );
        expect(result).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('card unavailable') });
    });

    test('mutating work is refused before prompt write, enqueue or send', async () => {
        const project = tempProject();
        const result = await dispatchToFleet(
            {
                role: 'coder',
                member: 'remote',
                prompt: 'mutate',
                projectPath: project,
                requireDiff: true,
                runId: 'run-2',
                state: 'implement',
            },
            a2aDeps(project, { state: 'TASK_STATE_COMPLETED' }, false),
        );
        expect(result).toMatchObject({ status: 'unavailable', member: { a2a: './card.json' } });
        expect(result.status === 'unavailable' && result.reason).toContain('read-only');
    });

    test('an unwired service and not-started/outcome-unknown stay distinct receipt variants', async () => {
        const project = tempProject();
        expect(
            await dispatchToFleet(
                {
                    role: 'coder',
                    member: 'remote',
                    prompt: 'read only',
                    projectPath: project,
                    runId: 'run-3',
                    state: 'review',
                },
                a2aDeps(project, { state: 'TASK_STATE_COMPLETED' }, false),
            ),
        ).toMatchObject({ status: 'unavailable', reason: 'A2A turn service is not wired' });
        expect(
            await dispatchToFleet(
                {
                    role: 'coder',
                    member: 'remote',
                    prompt: 'read only',
                    projectPath: project,
                    runId: 'run-4',
                    state: 'review',
                },
                a2aDeps(project, { state: 'TASK_STATE_REJECTED', outcome: 'not-started', reason: 'card unreachable' }),
            ),
        ).toMatchObject({ status: 'not-started', member: { a2a: './card.json' } });
        expect(
            await dispatchToFleet(
                {
                    role: 'coder',
                    member: 'remote',
                    prompt: 'read only',
                    projectPath: project,
                    runId: 'run-5',
                    state: 'review',
                },
                a2aDeps(project, { state: 'TASK_STATE_UNSPECIFIED', outcome: 'outcome-unknown' }),
            ),
        ).toMatchObject({ status: 'outcome-unknown', memberId: 'proj-remote' });
    });

    test('a definite remote failure carries its reason and run id', async () => {
        const project = tempProject();
        expect(
            await dispatchToFleet(
                {
                    role: 'coder',
                    member: 'remote',
                    prompt: 'read only',
                    projectPath: project,
                    runId: 'run-6',
                    state: 'review',
                },
                a2aDeps(project, { state: 'TASK_STATE_FAILED', reason: 'needs-input' }),
            ),
        ).toMatchObject({ status: 'failed', reason: 'needs-input', runId: 'run-a2a', member: { a2a: './card.json' } });
    });
});

/**
 * 1397 R2: the prompt must reach a REMOTE member. ADR-057's pointer body is right for a co-located
 * member (it reads the artifact from the project) and useless for an A2A one (it cannot read this
 * filesystem), so an A2A member receives the prompt text itself — and the artifact is still written
 * here for the local audit trail.
 */
describe('dispatchToFleet — A2A members receive the prompt text (1397 R2)', () => {
    // Only the project-addressed shape travels by inbox dispatch; a literal `a2a` member takes the
    // in-process turn, which never had a pointer body to fix.
    for (const [label, overrides] of [
        ['a project address', { project: 'ts-libs', member: 'coder', authEnv: 'TOKEN' }],
    ] as const) {
        test(`${label} member gets the prompt inline and no unusable local path`, async () => {
            const project = tempProject();
            const { tasks: dispatch, calls } = dispatcher(completedTask('msg-1', { remoteBranch: 'peer/sp/result' }));
            const result = await dispatchToFleet(
                {
                    role: 'coder',
                    prompt: 'delegated-from:a:0001 — fix the facade, reply WBS: <id>',
                    projectPath: project,
                    runId: 'run-1',
                    state: 'request',
                },
                {
                    ...deps(
                        fleetSvc(declaration(), [member({ instanceId: 'p-remote', role: 'coder', ...overrides })]),
                        dispatch,
                    ),
                    // A fenced card: the A2A pre-flight asks the card, exactly as a real member does.
                    a2a: { supportsWriteFencing: async () => true } as never,
                },
            );
            expect(result.status).toBe('completed');
            expect(result).toMatchObject({ remoteBranch: 'peer/sp/result' });
            expect(calls[0]?.request.targetMember).toBe(overrides.member);
            const body = calls[0]?.request.body ?? '';
            expect(body).toContain('delegated-from:a:0001 — fix the facade, reply WBS: <id>');
            expect(body).not.toContain('prompt artifact:');
            // The local audit artifact is still written (ADR-057) — it just is not the delivery channel.
            if (result.status === 'completed') {
                expect(readFileSync(result.promptPath, 'utf8')).toContain('delegated-from:a:0001');
            }
        });
    }

    test('a co-located member keeps the pointer body', async () => {
        const project = tempProject();
        const { tasks: dispatch, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'implement', projectPath: project, runId: 'run-1', state: 'impl' },
            deps(fleetSvc(declaration(), [member({ instanceId: 'p-coder' })]), dispatch),
        );
        const body = calls[0]?.request.body ?? '';
        expect(body).toContain('prompt artifact:');
        if (result.status === 'completed') expect(body).toContain(result.promptPath);
    });

    test('1511: local non-live member runs through runEphemeral before awaiting receipt', async () => {
        const project = tempProject();
        const { tasks: dispatch } = dispatcher(completed);
        const ephemeralCalls: Array<{ member: string; messageId: string }> = [];
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'implement', projectPath: project, runId: 'run-2', state: 'impl' },
            {
                ...deps(fleetSvc(declaration(), [member({ instanceId: 'p-coder' })]), dispatch),
                live: async () => false,
                runEphemeral: async (m, messageId) => {
                    ephemeralCalls.push({ member: m.instanceId, messageId });
                },
            },
        );
        expect(result.status).toBe('completed');
        expect(ephemeralCalls).toEqual([{ member: 'p-coder', messageId: 'msg-1' }]);
    });
});

describe('1547 R3/R4: skill matching and the input-required bridge', () => {
    test('a card skill stands in for a declared role (additive to the role match)', async () => {
        const project = tempProject();
        const { tasks } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'upstream-fix', prompt: 'x', projectPath: project, runId: 'r', state: 's' },
            {
                ...deps(fleetSvc(declaration(), [member({ instanceId: 'p-skill', role: 'coder' })]), tasks),
                skills: async () => ['upstream-fix'],
            },
        );
        expect(result.status).toBe('completed');
        if (result.status !== 'completed') return;
        expect(result.memberId).toBe('p-skill');
    });

    test('no role match and no skill match stays unavailable (never a silent re-target)', async () => {
        const { tasks } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'upstream-fix', prompt: 'x', projectPath: tempProject(), runId: 'r', state: 's' },
            { ...deps(fleetSvc(declaration(), [member({ role: 'coder' })]), tasks), skills: async () => [] },
        );
        expect(result.status).toBe('unavailable');
    });

    test('an input-required turn is neither cancelled nor reported failed', async () => {
        const project = tempProject();
        const { tasks } = dispatcher(completed);
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: project, runId: 'r', state: 's' },
            {
                ...deps(
                    fleetSvc(declaration(), [
                        member({ instanceId: 'p-remote', executor: '', a2a: 'http://peer.test' }),
                    ]),
                    tasks,
                ),
                a2a: {
                    runMessage: async () => ({
                        state: 'TASK_STATE_INPUT_REQUIRED',
                        messageId: 'm-1',
                        inputRequired: {
                            prompt: 'which branch?',
                            contextId: 'ctx-1',
                            taskId: 'task-1',
                            runId: 'remote-run',
                        },
                        metadata: { reason: 'which branch?' },
                    }),
                    supportsWriteFencing: async () => false,
                } as unknown as A2aMemberTransport,
            },
        );
        expect(result).toMatchObject({
            status: 'input-required',
            prompt: 'which branch?',
            contextId: 'ctx-1',
            remoteTaskId: 'task-1',
        });
    });

    test('a resume answer goes back to the paused conversation and maps its terminal result', async () => {
        const calls: Array<{ taskId: string; contextId: string; answer: string }> = [];
        const remote = member({ instanceId: 'p-remote', a2a: 'http://peer.test' });
        const { tasks } = dispatcher(completed);
        const result = await dispatchToFleet(
            {
                role: 'coder',
                prompt: 'x',
                projectPath: tempProject(),
                runId: 'r',
                state: 's',
                resume: { taskId: 'task-1', contextId: 'ctx-1', answer: 'main' },
            },
            {
                ...deps(fleetSvc(declaration(), [remote]), tasks),
                a2a: {
                    resumeInput: async (
                        _member: unknown,
                        handle: { taskId: string; contextId: string },
                        answer: string,
                    ) => {
                        calls.push({ ...handle, answer });
                        return { state: 'TASK_STATE_COMPLETED', messageId: 'task-1:answer', metadata: {} };
                    },
                    supportsWriteFencing: async () => false,
                } as unknown as A2aMemberTransport,
            },
        );
        expect(calls).toEqual([{ taskId: 'task-1', contextId: 'ctx-1', answer: 'main' }]);
        expect(result.status).toBe('completed');
    });
});

describe('1549 R3: retriable executor failures fail over to the next eligible member', () => {
    test('a quota failure steps to the second member; outcome-unknown never does', async () => {
        const project = tempProject();
        const { tasks } = dispatcher(completed);
        const first = member({ instanceId: 'p-first', role: 'coder', executor: '', a2a: 'http://first.test' });
        const second = member({ instanceId: 'p-second', role: 'coder', executor: '', a2a: 'http://second.test' });
        let attempt = 0;
        const depsWithFailover: FleetDispatchDeps = {
            ...deps(fleetSvc(declaration(), [first, second]), tasks),
            // The first member reports a quota exhaustion, the second completes.
            a2a: {
                runMessage: async (target: ResolvedFleetMember) => {
                    attempt += 1;
                    return target.instanceId === 'p-first'
                        ? {
                              state: 'TASK_STATE_FAILED',
                              messageId: 'm-quota',
                              metadata: { reason: 'quota_exhausted', runId: 'run-quota' },
                          }
                        : { state: 'TASK_STATE_COMPLETED', messageId: 'm-ok', metadata: { runId: 'run-ok' } };
                },
                supportsWriteFencing: async () => false,
            } as unknown as A2aMemberTransport,
        };
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: project, runId: 'r', state: 's' },
            depsWithFailover,
        );
        expect(result.status).toBe('completed');
        if (result.status !== 'completed') return;
        expect(result.memberId).toBe('p-second');
        expect(attempt).toBe(2);
    });

    test('an outcome-unknown member is never replayed onto another member', async () => {
        const project = tempProject();
        const { tasks } = dispatcher(completed);
        let attempt = 0;
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'x', projectPath: project, runId: 'r', state: 's' },
            {
                ...deps(
                    fleetSvc(declaration(), [
                        member({ instanceId: 'p-a', executor: '', a2a: 'http://a.test' }),
                        member({ instanceId: 'p-b', executor: '', a2a: 'http://b.test' }),
                    ]),
                    tasks,
                ),
                a2a: {
                    runMessage: async () => {
                        attempt += 1;
                        return {
                            state: 'TASK_STATE_WORKING',
                            messageId: 'm-unknown',
                            metadata: { outcome: 'outcome-unknown' },
                        };
                    },
                    supportsWriteFencing: async () => false,
                } as unknown as A2aMemberTransport,
            },
        );
        expect(result.status).toBe('outcome-unknown');
        expect(attempt).toBe(1);
    });

    test('R15: a real inbox request reattaches to the selected failover member after roster reorder', async () => {
        const project = tempProject();
        const db = await createMigratedDb({ url: ':memory:' });
        const first = member({ instanceId: 'p-first', role: 'coder', executor: '', a2a: 'http://first.test' });
        const second = member({ instanceId: 'p-second', role: 'coder', executor: '', a2a: 'http://second.test' });
        const requests: Array<{ member: string; outcome: string; requestKey: string }> = [];
        const taskService = new A2aTaskService({
            getDb: async () => db,
            fs: createNodeFileSystem(project),
            runDir: join(project, '.spur', 'run'),
            cwd: project,
            onRequest: (event) =>
                requests.push({ member: event.member, outcome: event.outcome, requestKey: event.requestKey }),
        });
        let firstRun = true;
        let runMessages = 0;
        const transport = {
            supportsWriteFencing: async () => false,
            runMessage: async (target: ResolvedFleetMember, messageId: string) => {
                runMessages += 1;
                if (target.instanceId === first.instanceId && firstRun) {
                    firstRun = false;
                    return {
                        state: 'TASK_STATE_FAILED' as const,
                        messageId,
                        metadata: { reason: 'quota_exhausted', runId: 'run-first' },
                    };
                }
                return { state: 'TASK_STATE_COMPLETED' as const, messageId, metadata: { runId: 'run-second' } };
            },
        } as unknown as A2aMemberTransport;
        const realTasks = {
            send: taskService.send.bind(taskService),
            get: async () => null,
            awaitOutcome: taskService.awaitOutcome.bind(taskService),
        };
        try {
            const initial = await dispatchToFleet(
                { role: 'coder', prompt: 'x', projectPath: project, runId: 'r15', state: 's' },
                {
                    ...deps(fleetSvc(declaration(), [first, second], [], project), realTasks),
                    a2a: transport,
                },
            );
            expect(initial).toMatchObject({ status: 'completed', memberId: second.instanceId });
            expect(requests.map((request) => [request.member, request.outcome])).toEqual([
                [first.instanceId, 'accepted'],
                [second.instanceId, 'accepted'],
            ]);

            const replay = await dispatchToFleet(
                { role: 'coder', prompt: 'x', projectPath: project, runId: 'r15', state: 's' },
                {
                    ...deps(fleetSvc(declaration(), [second, first], [], project), realTasks),
                    a2a: transport,
                },
            );
            expect(replay).toMatchObject({ status: 'completed', memberId: second.instanceId });
            expect(requests.map((request) => [request.member, request.outcome])).toEqual([
                [first.instanceId, 'accepted'],
                [second.instanceId, 'accepted'],
                [second.instanceId, 'replayed'],
            ]);
            expect(runMessages).toBe(3);
        } finally {
            await db.close();
        }
    });
});

// 1555 R15 (F18): every candidate used to send under the SAME request key, so failing over to a second
// member collided with the first member's recorded request — the failover either lost with a keyed
// conflict or re-attached to the wrong member. The logical stage identity stays `${runId}/${state}`.
describe('1555 R15: failover uses member-scoped request keys (F18)', () => {
    test('a quota-exhausted first member hands off to the second under its own stable key', async () => {
        const project = tempProject();
        const keys: Array<{ member: string; key: string | undefined }> = [];
        const quotaThenOk: FakeTasks = {
            send: async (member, message, options = {}) => {
                keys.push({ member: member.instanceId, key: options.requestKey });
                void message;
                return accepted(member.instanceId === 'proj-coder' ? 'msg-1' : 'msg-2');
            },
            get: async () => null,
            awaitOutcome: async (member) =>
                member.instanceId === 'proj-coder'
                    ? failed('msg-1', { runId: 'run-1', reason: 'executor quota exhausted' })
                    : completedTask('msg-2', { runId: 'run-2' }),
        };
        const fleet = fleetSvc(
            declaration(),
            [
                member({ instanceId: 'proj-coder', localId: 'coder', executor: 'writer', role: 'coder' }),
                member({ instanceId: 'proj-backup', localId: 'backup', executor: 'backup', role: 'coder' }),
            ],
            [],
            project,
        );
        const result = await dispatchToFleet(
            { role: 'coder', prompt: 'do it', projectPath: project, runId: 'run-2', state: 'implement' },
            { fleet, tasks: quotaThenOk, now: () => 1 },
        );
        expect(result).toMatchObject({ status: 'completed', memberId: 'proj-backup' });
        expect(keys).toEqual([
            { member: 'proj-coder', key: 'run-2/implement' },
            { member: 'proj-backup', key: 'run-2/implement/failover/proj-backup' },
        ]);
    });

    test('a replay after failover re-attaches to the member that accepted, with no third key', async () => {
        const project = tempProject();
        const keys: string[] = [];
        const replayed: FakeTasks = {
            send: async (memberRef, _message, options = {}) => {
                keys.push(options.requestKey ?? '');
                // The first candidate's request was never recorded, so nothing ran there.
                return memberRef.instanceId === 'proj-coder'
                    ? ({ metadata: { reason: 'request was not recorded' } } as A2aTaskOutcome)
                    : accepted('msg-2');
            },
            get: async () => null,
            awaitOutcome: async () => completedTask('msg-2', { runId: 'run-2' }),
        };
        const fleet = fleetSvc(
            declaration(),
            [
                member({ instanceId: 'proj-coder', localId: 'coder', executor: 'writer', role: 'coder' }),
                member({ instanceId: 'proj-backup', localId: 'backup', executor: 'backup', role: 'coder' }),
            ],
            [],
            project,
        );
        // The first candidate is not-started (nothing was recorded), so the second accepts.
        const input = {
            role: 'coder' as const,
            prompt: 'do it',
            projectPath: project,
            runId: 'run-2',
            state: 'implement',
        };
        await dispatchToFleet(input, { fleet, tasks: replayed, now: () => 1 });
        expect(keys).toEqual(['run-2/implement', 'run-2/implement/failover/proj-backup']);
    });

    test('an uncertainty outcome stops the ladder — no second member, no extra key', async () => {
        const project = tempProject();
        const keys: string[] = [];
        const uncertain: FakeTasks = {
            send: async (_member, _message, options = {}) => {
                keys.push(options.requestKey ?? '');
                return accepted('msg-1');
            },
            get: async () => null,
            awaitOutcome: async () => ({ ...completedTask('msg-1', {}), outcome: 'outcome-unknown' }) as A2aTaskOutcome,
        };
        const fleet = fleetSvc(
            declaration(),
            [
                member({ instanceId: 'proj-coder', localId: 'coder', executor: 'writer', role: 'coder' }),
                member({ instanceId: 'proj-backup', localId: 'backup', executor: 'backup', role: 'coder' }),
            ],
            [],
            project,
        );
        await dispatchToFleet(
            { role: 'coder', prompt: 'do it', projectPath: project, runId: 'run-3', state: 'implement' },
            { fleet, tasks: uncertain, now: () => 1 },
        );
        expect(keys).toEqual(['run-3/implement']);
    });
});

describe('1586 R1: freshReviewerAvailable', () => {
    const reviewer = (overrides: Partial<ResolvedFleetMember> = {}) =>
        member({ instanceId: 'proj-rev', role: 'reviewer', executor: 'codex', ...overrides });

    test('no reviewer member is unavailable', () => {
        expect(freshReviewerAvailable([member()], { executor: 'claude' })).toEqual({
            ok: false,
            reason: 'no enabled member with role `reviewer`',
        });
    });

    test('a reviewer carrying a reused session is unavailable and named', () => {
        const result = freshReviewerAvailable([member(), reviewer({ session: { mode: 'resume' } as never })], {
            executor: 'claude',
        });
        expect(result.ok).toBe(false);
        if (result.ok) throw new Error('expected a refusal');
        expect(result.reason).toContain('proj-rev');
        expect(result.reason).toContain('reused session');
    });

    test('a reviewer with the coder s executor profile is not distinct', () => {
        const result = freshReviewerAvailable([member(), reviewer({ executor: 'claude' })], { executor: 'claude' });
        expect(result.ok).toBe(false);
        if (result.ok) throw new Error('expected a refusal');
        expect(result.reason).toContain('same executor profile');
    });

    test('a fresh reviewer on a distinct profile is available', () => {
        expect(freshReviewerAvailable([member(), reviewer()], { executor: 'claude' })).toEqual({ ok: true });
    });

    test('a one-shot reviewer counts as fresh (ADR-121 vocabulary)', () => {
        expect(
            freshReviewerAvailable([member(), reviewer({ session: { mode: 'one-shot' } as never })], {
                executor: 'claude',
            }),
        ).toEqual({ ok: true });
    });
});

describe('dispatch failures never guess a member or replay work', () => {
    const base = { role: 'coder', prompt: 'x', runId: 'r', state: 's' };
    const resume = { taskId: 'task-1', contextId: 'ctx-1', answer: 'main' };
    const boom = async () => {
        throw new Error('link down');
    };

    test('an unreadable fleet declaration is unavailable, not an exception', async () => {
        const fleet = { load: boom, resolve: boom } as unknown as FleetService;
        expect(
            await dispatchToFleet({ ...base, projectPath: tempProject() }, deps(fleet, dispatcher(completed).tasks)),
        ).toEqual({ status: 'unavailable', reason: 'fleet resolution failed: link down' });
    });

    test('a stage already accepted by one member is never handed to another', async () => {
        const project = tempProject();
        const [a, b] = [member({ instanceId: 'p-a', localId: 'a' }), member({ instanceId: 'p-b', localId: 'b' })];
        const first = dispatcher(completed);
        await dispatchToFleet({ ...base, projectPath: project }, deps(fleetSvc(declaration(), [a]), first.tasks));
        expect(first.calls).toHaveLength(1);

        const later = dispatcher(completed);
        const rosterWithout = await dispatchToFleet(
            { ...base, projectPath: project },
            deps(fleetSvc(declaration(), [b]), later.tasks),
        );
        expect(rosterWithout).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining("durably selected for member 'p-a'"),
        });
        const resumedElsewhere = await dispatchToFleet(
            { ...base, projectPath: project, resume: { ...resume, memberId: 'p-b' } },
            deps(fleetSvc(declaration(), [a, b]), later.tasks),
        );
        expect(resumedElsewhere).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining("conflicts with persisted route member 'p-a'"),
        });
        const contradictory = await dispatchToFleet(
            { ...base, projectPath: project, member: 'p-a', resume: { ...resume, memberId: 'p-b' } },
            deps(fleetSvc(declaration(), [a, b]), later.tasks),
        );
        expect(contradictory).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining("conflicts with requested member 'p-a'"),
        });
        expect(later.calls).toHaveLength(0);
    });

    test('an answer that cannot be delivered names the member, local or remote', async () => {
        const local = await dispatchToFleet(
            { ...base, projectPath: tempProject(), resume },
            deps(fleetSvc(declaration(), [member()]), dispatcher(new Error('link down')).tasks),
        );
        const remote = await dispatchToFleet(
            { ...base, projectPath: tempProject(), resume },
            {
                ...deps(fleetSvc(declaration(), [member({ a2a: 'http://peer.test' })]), dispatcher(completed).tasks),
                a2a: {
                    resumeInput: boom,
                    supportsWriteFencing: async () => false,
                } as unknown as A2aMemberTransport,
            },
        );
        for (const result of [local, remote]) {
            expect(result).toMatchObject({
                status: 'unavailable',
                reason: "message answer to member 'proj-m1' failed: link down",
            });
        }
    });

    test('a prompt artifact that cannot be written stops the send', async () => {
        const project = tempProject();
        writeFileSync(join(project, '.spur'), 'a file where the run directory belongs');
        const { tasks, calls } = dispatcher(completed);
        const result = await dispatchToFleet(
            { ...base, projectPath: project },
            deps(fleetSvc(declaration(), [member()]), tasks),
        );
        expect(result).toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining('prompt artifact write failed'),
        });
        expect(calls).toHaveLength(0);
    });

    test('a send that recorded nothing stays eligible for the fallback', async () => {
        const { tasks } = dispatcher(completed);
        const result = await dispatchToFleet(
            { ...base, projectPath: tempProject() },
            deps(fleetSvc(declaration(), [member()]), { ...tasks, send: async () => refused('mailbox closed') }),
        );
        expect(result).toMatchObject({
            status: 'unavailable',
            reason: "message send to member 'proj-m1' failed: mailbox closed",
        });
    });

    test('a turn that breaks after the request landed is outcome-unknown', async () => {
        const wired = (overrides: Partial<ResolvedFleetMember>, extra: Partial<FleetDispatchDeps>) =>
            dispatchToFleet(
                { ...base, projectPath: tempProject() },
                { ...deps(fleetSvc(declaration(), [member(overrides)]), dispatcher(completed).tasks), ...extra },
            );
        const remote = await wired(
            { a2a: 'http://peer.test' },
            { a2a: { runMessage: boom, supportsWriteFencing: async () => false } as unknown as A2aMemberTransport },
        );
        const local = await wired({}, { live: async () => false, runEphemeral: boom });
        for (const result of [remote, local]) {
            expect(result).toEqual({ status: 'outcome-unknown', memberId: 'proj-m1', messageId: 'msg-1' });
        }
    });
});
