import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { CoordinationRunDao, createMigratedDb, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createA2aLocalContinuationReceiver } from '../../src/services/a2a-member-transport';
import type { A2aTaskOutcome } from '../../src/services/a2a-task-mapping';
import { A2aTaskService } from '../../src/services/a2a-task-service';
import type { AgentService } from '../../src/services/agent-service';
import type { FleetService, ResolvedFleetMember } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { AgentRunActionRunner } from '../../src/workflow/actions/agent-run';
import { dispatchToFleet, type FleetDispatchDeps, type FleetDispatchInput } from '../../src/workflow/fleet-dispatch';
import { runFleetWorkItem, writeFleetWorkItem } from '../../src/workflow/fleet-work-item';

function member(instanceId: string, overrides: Partial<ResolvedFleetMember> = {}): ResolvedFleetMember {
    const localId = instanceId.includes('-') ? instanceId.slice(instanceId.lastIndexOf('-') + 1) : instanceId;
    return {
        instanceId,
        localId,
        role: 'coder',
        executor: 'claude',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
        ...overrides,
    };
}

function declaration(): AgentFleet {
    return { enabled: true, strategy: 'rest', members: [] } as unknown as AgentFleet;
}

function outcome(
    state: A2aTaskOutcome['state'],
    metadata: A2aTaskOutcome['metadata'] = {},
    taskId = 'task-1',
    contextId = 'context-1',
): A2aTaskOutcome {
    return {
        state,
        metadata,
        task: {
            id: taskId,
            contextId,
            status: { state },
        },
    };
}

function fleetDeps(
    projectPath: string,
    members: ResolvedFleetMember[],
    options: {
        send?: (member: ResolvedFleetMember) => Promise<A2aTaskOutcome>;
        wait?: A2aTaskOutcome;
    } = {},
): FleetDispatchDeps & { sends: string[] } {
    const sends: string[] = [];
    return {
        fleet: {
            load: async () => declaration(),
            resolve: async () => ({ projectPath, enabled: true, members, missing: [] }),
        } as unknown as FleetService,
        tasks: {
            send: async (target) => {
                sends.push(target.instanceId);
                const task = await options.send?.(
                    members.find((candidate) => candidate.instanceId === target.instanceId) as ResolvedFleetMember,
                );
                return task ?? outcome('TASK_STATE_COMPLETED', { runId: 'coord-1' });
            },
            awaitOutcome: async () => options.wait ?? outcome('TASK_STATE_COMPLETED', { runId: 'coord-1' }),
        },
        now: () => Date.now(),
        sends,
    } as FleetDispatchDeps & { sends: string[] };
}

function resumeInput(
    overrides: Partial<NonNullable<FleetDispatchInput['resume']>> = {},
): NonNullable<FleetDispatchInput['resume']> {
    return {
        taskId: 'task-1',
        contextId: 'context-1',
        answer: 'main',
        ...overrides,
    };
}

function dispatchInput(
    projectPath: string,
    resume: NonNullable<FleetDispatchInput['resume']>,
    role = 'coder',
): FleetDispatchInput {
    return { role, prompt: 'delegate', projectPath, runId: 'parent-run', state: 'implement', resume };
}

describe('fleet continuation identity and retry fencing (1555 R6/R7)', () => {
    test('a resumed handle pins its enabled member when the role pool is reordered and no route file exists', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-continuation-pin-'));
        try {
            const backup = member('proj-backup');
            const pinned = member('proj-pinned');
            const deps = fleetDeps(project, [backup, pinned], {
                send: async () => outcome('TASK_STATE_COMPLETED', { runId: 'coord-pinned' }),
            });
            const result = await dispatchToFleet(
                dispatchInput(project, resumeInput({ memberId: pinned.instanceId })),
                deps,
            );
            expect(result.status).toBe('completed');
            if (result.status !== 'completed') throw new Error(`unexpected result: ${result.status}`);
            expect(result.memberId).toBe(pinned.instanceId);
            expect(deps.sends).toEqual([pinned.instanceId]);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test('a persisted route that conflicts with a resumed handle refuses before sending', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-continuation-conflict-'));
        try {
            const pinned = member('proj-pinned');
            const other = member('proj-other');
            const routeDir = join(project, '.spur', 'run', 'parent-run', 'prompts');
            mkdirSync(routeDir, { recursive: true });
            writeFileSync(
                join(routeDir, 'routing.json'),
                JSON.stringify({
                    schema: 'spur.fleet-routing/v1',
                    runId: 'parent-run',
                    state: 'implement',
                    memberId: other.instanceId,
                    requestKey: 'parent-run/implement',
                }),
            );
            const deps = fleetDeps(project, [pinned, other]);
            const result = await dispatchToFleet(
                dispatchInput(project, resumeInput({ memberId: pinned.instanceId })),
                deps,
            );
            expect(result.status).toBe('unavailable');
            if (result.status !== 'unavailable') throw new Error(`unexpected result: ${result.status}`);
            expect(result.reason).toContain('conflicts with persisted route member');
            expect(deps.sends).toHaveLength(0);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test.each([
        [
            'unavailable',
            async () => {
                throw new Error('member unavailable');
            },
        ],
        ['quota', async () => outcome('TASK_STATE_FAILED', { runId: 'coord-1', reason: 'quota exhausted' })],
    ])('a resumed %s result never tries a backup member', async (_name, send) => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-continuation-no-failover-'));
        try {
            const first = member('proj-first');
            const backup = member('proj-backup');
            const deps = fleetDeps(project, [first, backup], { send });
            const result = await dispatchToFleet(dispatchInput(project, resumeInput()), deps);
            expect(['unavailable', 'failed']).toContain(result.status);
            expect(deps.sends).toEqual([first.instanceId]);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test('a resumed input-required task projects the persisted prompt, round, coordination id, and workflow id', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-continuation-handle-'));
        try {
            const pinned = member('proj-pinned');
            const deps = fleetDeps(project, [pinned], {
                wait: {
                    state: 'TASK_STATE_INPUT_REQUIRED',
                    metadata: {
                        runId: 'coordination-row',
                        inputRequired: {
                            prompt: 'Second question?',
                            taskId: 'task-1',
                            contextId: 'context-1',
                            memberId: pinned.instanceId,
                            round: 2,
                            workflowRunId: 'child-workflow-run',
                            workflowState: 'ask-again',
                        },
                    },
                    task: {
                        id: 'task-1',
                        contextId: 'context-1',
                        status: { state: 'TASK_STATE_INPUT_REQUIRED' },
                    },
                },
            });
            const result = await dispatchToFleet(
                { role: 'coder', prompt: 'delegate', projectPath: project, runId: 'parent-run', state: 'implement' },
                deps,
            );
            expect(result).toMatchObject({
                status: 'input-required',
                memberId: pinned.instanceId,
                remoteTaskId: 'task-1',
                contextId: 'context-1',
                prompt: 'Second question?',
                runId: 'coordination-row',
                workflowRunId: 'child-workflow-run',
                round: 2,
            });
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });
});

describe('real task-service to AgentRun continuation handle (1555 R6/R7)', () => {
    test('parent dispatch persists child workflowRunId through second question and service restart', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-continuation-real-'));
        try {
            const runDir = join(project, '.spur', 'run');
            mkdirSync(runDir, { recursive: true });
            const fs = createNodeFileSystem(project);
            const db = await createMigratedDb({ url: ':memory:' });
            const getDb = async (): Promise<DbAdapter> => db;
            const resolved = member('proj-local');
            const a2aMember = { instanceId: resolved.instanceId };
            const childWorkflowRunId = 'child-workflow-42';
            const coordinationRunId = 'coordination-child-42';
            let answerCount = 0;
            const workflowCalls: string[] = [];
            const localContinuation = createA2aLocalContinuationReceiver({
                fs,
                runDir,
                getDb,
                workflow: {
                    continuePaused: async (workflowRunId) => {
                        workflowCalls.push(workflowRunId);
                        answerCount += 1;
                        return answerCount === 1 ? { status: 'paused' } : { status: 'done', output: 'finished' };
                    },
                    pendingGate: async () =>
                        answerCount === 1 ? { kind: 'hitl.input', prompt: 'Second question?' } : null,
                },
            });
            const makeService = (): A2aTaskService =>
                new A2aTaskService({
                    getDb,
                    fs,
                    runDir,
                    cwd: project,
                    members: async () => [a2aMember],
                    continueTask: localContinuation,
                });
            let service = makeService();
            const runEphemeral = async (_member: ResolvedFleetMember, taskId: string): Promise<void> => {
                const task = await service.get(a2aMember, taskId);
                const contextId = task?.task?.contextId;
                if (contextId === undefined) throw new Error('initial local task has no context');
                await new CoordinationRunDao(db).insertStart({
                    specId: resolved.instanceId,
                    agentKind: 'local',
                    processId: null,
                    runId: coordinationRunId,
                    generation: 1,
                    startedAt: new Date().toISOString(),
                    messageIds: [taskId],
                });
                await fs.ensureDir(join(runDir, coordinationRunId));
                await fs.writeFile(
                    join(runDir, coordinationRunId, 'input-required.json'),
                    `${JSON.stringify({
                        prompt: 'First question?',
                        contextId,
                        taskId,
                        memberId: resolved.instanceId,
                        round: 1,
                        runId: coordinationRunId,
                        workflowRunId: childWorkflowRunId,
                        workflowState: 'first-question',
                    })}\n`,
                );
            };
            const tasks = {
                send: (
                    target: typeof a2aMember,
                    message: Parameters<A2aTaskService['send']>[1],
                    options: Parameters<A2aTaskService['send']>[2],
                ) => service.send(target, message, options),
                awaitOutcome: (
                    target: typeof a2aMember,
                    taskId: string,
                    options: Parameters<A2aTaskService['awaitOutcome']>[2],
                ) => service.awaitOutcome(target, taskId, options),
            };
            const deps: FleetDispatchDeps = {
                fleet: {
                    load: async () => declaration(),
                    resolve: async () => ({
                        projectPath: project,
                        enabled: true,
                        members: [resolved],
                        missing: [],
                    }),
                } as unknown as FleetService,
                tasks,
                runEphemeral,
                now: () => Date.now(),
            };
            const agent = {
                runTraced: async () => ({ exitCode: 0, stdout: '' }),
            } as unknown as AgentService;
            const context = (vars: Record<string, string>) => ({
                runId: 'parent-workflow',
                stateOrNodeId: 'implement',
                workdir: project,
                vars,
                env: {},
            });
            const firstRunner = new AgentRunActionRunner(agent, undefined, undefined, {}, deps);
            const first = await firstRunner.execute(
                { role: 'coder', input: 'delegate' },
                context({ executor: 'fleet' }),
            );
            expect(first.data?.escalated).toBe(true);
            const parentHandle = join(runDir, 'parent-workflow', 'input-required.json');
            expect(JSON.parse(readFileSync(parentHandle, 'utf8'))).toMatchObject({
                taskId: expect.any(String),
                memberId: resolved.instanceId,
                round: 1,
                runId: coordinationRunId,
                workflowRunId: childWorkflowRunId,
            });

            // Restart the task service and the action runner before delivering the first answer.
            service = makeService();
            const secondRunner = new AgentRunActionRunner(agent, undefined, undefined, {}, deps);
            const second = await secondRunner.execute(
                { role: 'coder', input: 'delegate' },
                context({ executor: 'fleet', __hitlInput: 'main' }),
            );
            expect(second.data?.escalated).toBe(true);
            expect(JSON.parse(readFileSync(parentHandle, 'utf8'))).toMatchObject({
                round: 2,
                runId: coordinationRunId,
                workflowRunId: childWorkflowRunId,
                prompt: 'Second question?',
            });

            service = makeService();
            const thirdRunner = new AgentRunActionRunner(agent, undefined, undefined, {}, deps);
            const third = await thirdRunner.execute(
                { role: 'coder', input: 'delegate' },
                context({ executor: 'fleet', __hitlInput: 'release' }),
            );
            expect(third.ok).toBe(true);
            expect(workflowCalls).toEqual([childWorkflowRunId, childWorkflowRunId]);
            expect((await new CoordinationRunDao(db).getByRunId(coordinationRunId))?.status).toBe('exited');
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test('natural member producer pauses on its lane and survives service restart, duplicate, and second answer', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-member-engine-natural-'));
        const laneRoot = `${project}.spur-lanes`;
        const lane = join(laneRoot, `${basename(project)}-1555-1`);
        try {
            mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
            const fs = createNodeFileSystem(project);
            const db = await createMigratedDb({ url: ':memory:' });
            const getDb = async (): Promise<DbAdapter> => db;
            const memberId = 'proj-local';
            const requestKey = 'outer-run/review/attempt/review-action-1';
            const workflowRunId = 'member-workflow-1';
            const questionPath = join(lane, '.spur', 'run', workflowRunId, 'question.md');
            let agentCalls = 0;
            const agent = {
                runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                    agentCalls += 1;
                    const cwd = String(flags.cwd ?? lane);
                    const path = join(cwd, '.spur', 'run', workflowRunId, 'question.md');
                    mkdirSync(join(cwd, '.spur', 'run', workflowRunId), { recursive: true });
                    if (agentCalls === 1) writeFileSync(path, 'First question?\n');
                    if (agentCalls === 2) writeFileSync(path, 'Second question?\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const makeWorkflow = (): WorkflowAppService =>
                new WorkflowAppService({
                    cwd: project,
                    getDb,
                    agentService: () => agent,
                    ruleService: () =>
                        ({
                            evaluate: async () => ({
                                exitCode: 0,
                                findings: [],
                                preset: 'default',
                                ruleCount: 0,
                                fixes: 0,
                            }),
                        }) as never,
                    hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
                });
            await writeFleetWorkItem(
                project,
                'outer-run',
                'review',
                {
                    role: 'reviewer',
                    input: 'review this change',
                    escalationFile: `.spur/run/${workflowRunId}/question.md`,
                },
                { wbs: '1555' },
                undefined,
                lane,
                { actionId: 'review-action-1', attempt: 1 },
            );
            const sent = await new InboxService({ getDb }).send({
                from: 'outer-run',
                to: memberId,
                body: 'review this change',
                kind: 'request',
                requestKey,
            });
            const first = await runFleetWorkItem({
                cwd: project,
                recipient: memberId,
                key: requestKey,
                messageId: sent.message.id,
                flags: { agent: 'claude', 'run-id': workflowRunId },
                service: agent,
                getDb,
                lane: {
                    projectPath: project,
                    fleet: { enabled: true, maxWriters: 1, laneRoot } as unknown as AgentFleet,
                },
                memberWorkflow: makeWorkflow().memberContinuation(),
            });
            expect(first?.ok).toBe(true);
            expect(first?.data?.escalated).toBe(true);
            expect(readFileSync(questionPath, 'utf8')).toContain('First question?');
            expect(await fs.exists(join(project, '.spur', 'run', workflowRunId, 'input-required.json'))).toBe(false);
            expect(await fs.exists(join(lane, '.spur', 'run', workflowRunId, 'input-required.json'))).toBe(true);
            expect((await new CoordinationRunDao(db).getByRunId(workflowRunId))?.status).toBe('running');
            expect((await new CoordinationRunDao(db).getByRunId(workflowRunId))?.outcome).toBe('input-required');

            const firstService = new A2aTaskService({
                getDb,
                fs,
                runDir: join(project, '.spur', 'run'),
                cwd: project,
                members: async () => [{ instanceId: memberId }],
                continueTask: createA2aLocalContinuationReceiver({
                    fs,
                    runDir: join(project, '.spur', 'run'),
                    getDb,
                    workflow: makeWorkflow().memberContinuation(),
                }),
            });
            const initial = await firstService.get({ instanceId: memberId }, sent.message.id);
            if (initial === null) throw new Error('natural member task was not found after its first pause');
            expect(initial.state).toBe('TASK_STATE_INPUT_REQUIRED');
            const contextId = initial.task?.contextId;
            if (contextId === undefined) throw new Error('natural member task did not receive a context id');
            expect(initial.metadata.inputRequired).toMatchObject({
                prompt: 'First question?',
                round: 1,
                workflowRunId,
            });

            // Recreate both task and workflow services before the first answer. The lane-backed
            // definition source and input handle, not an in-memory callback, are the resume state.
            const restartedWorkflow = makeWorkflow();
            const restartedService = new A2aTaskService({
                getDb,
                fs,
                runDir: join(project, '.spur', 'run'),
                cwd: project,
                members: async () => [{ instanceId: memberId }],
                continueTask: createA2aLocalContinuationReceiver({
                    fs,
                    runDir: join(project, '.spur', 'run'),
                    getDb,
                    workflow: restartedWorkflow.memberContinuation(),
                }),
            });
            const firstAnswer = await restartedService.send(
                { instanceId: memberId },
                {
                    from: 'outer-run',
                    body: 'Use the reviewed branch.',
                    messageId: 'answer-1',
                    taskId: sent.message.id,
                    contextId,
                },
            );
            expect(firstAnswer.state).toBe('TASK_STATE_INPUT_REQUIRED');
            expect(firstAnswer.metadata.inputRequired).toMatchObject({
                prompt: 'Second question?',
                round: 2,
                workflowRunId,
            });
            expect(agentCalls).toBe(2);

            const duplicate = await restartedService.send(
                { instanceId: memberId },
                {
                    from: 'outer-run',
                    body: 'Use the reviewed branch.',
                    messageId: 'answer-1',
                    taskId: sent.message.id,
                    contextId,
                },
            );
            expect(duplicate.state).toBe('TASK_STATE_INPUT_REQUIRED');
            expect(duplicate.metadata.inputRequired?.round).toBe(2);
            expect(agentCalls).toBe(2);

            const secondAnswer = await restartedService.send(
                { instanceId: memberId },
                {
                    from: 'outer-run',
                    body: 'Ship it.',
                    messageId: 'answer-2',
                    taskId: sent.message.id,
                    contextId,
                },
            );
            expect(secondAnswer.state).toBe('TASK_STATE_COMPLETED');
            expect(agentCalls).toBe(3);
            expect((await new CoordinationRunDao(db).getByRunId(workflowRunId))?.status).toBe('exited');
            expect(await fs.exists(join(lane, '.spur', 'run', workflowRunId, 'input-required.json'))).toBe(false);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test('cancelling a natural paused member stops the nested engine and removes its lane handle', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-member-engine-cancel-'));
        const laneRoot = `${project}.spur-lanes`;
        const lane = join(laneRoot, `${basename(project)}-1555-1`);
        try {
            mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
            const fs = createNodeFileSystem(project);
            const db = await createMigratedDb({ url: ':memory:' });
            const getDb = async (): Promise<DbAdapter> => db;
            const memberId = 'proj-local';
            const requestKey = 'outer-cancel/review/attempt/review-action-1';
            const workflowRunId = 'member-workflow-cancel';
            const questionPath = join(lane, '.spur', 'run', workflowRunId, 'question.md');
            const agent = {
                runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                    const cwd = String(flags.cwd ?? lane);
                    mkdirSync(join(cwd, '.spur', 'run', workflowRunId), { recursive: true });
                    writeFileSync(join(cwd, '.spur', 'run', workflowRunId, 'question.md'), 'Cancel this?\n');
                    return { exitCode: 0, stdout: '' };
                },
            } as unknown as AgentService;
            const makeWorkflow = (): WorkflowAppService =>
                new WorkflowAppService({
                    cwd: project,
                    getDb,
                    agentService: () => agent,
                    ruleService: () =>
                        ({
                            evaluate: async () => ({
                                exitCode: 0,
                                findings: [],
                                preset: 'default',
                                ruleCount: 0,
                                fixes: 0,
                            }),
                        }) as never,
                    hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
                });
            await writeFleetWorkItem(
                project,
                'outer-cancel',
                'review',
                {
                    role: 'reviewer',
                    input: 'review this change',
                    escalationFile: `.spur/run/${workflowRunId}/question.md`,
                },
                { wbs: '1555' },
                undefined,
                lane,
                { actionId: 'review-action-1', attempt: 1 },
            );
            const sent = await new InboxService({ getDb }).send({
                from: 'outer-cancel',
                to: memberId,
                body: 'review this change',
                kind: 'request',
                requestKey,
            });
            const first = await runFleetWorkItem({
                cwd: project,
                recipient: memberId,
                key: requestKey,
                messageId: sent.message.id,
                flags: { agent: 'claude', 'run-id': workflowRunId },
                service: agent,
                getDb,
                lane: {
                    projectPath: project,
                    fleet: { enabled: true, maxWriters: 1, laneRoot } as unknown as AgentFleet,
                },
                memberWorkflow: makeWorkflow().memberContinuation(),
            });
            expect(first?.data?.escalated).toBe(true);
            expect(readFileSync(questionPath, 'utf8')).toContain('Cancel this?');

            const service = new A2aTaskService({
                getDb,
                fs,
                runDir: join(project, '.spur', 'run'),
                cwd: project,
                members: async () => [{ instanceId: memberId }],
                continueTask: createA2aLocalContinuationReceiver({
                    fs,
                    runDir: join(project, '.spur', 'run'),
                    getDb,
                    workflow: makeWorkflow().memberContinuation(),
                }),
            });
            const canceled = await service.cancel({ instanceId: memberId }, sent.message.id);
            expect(canceled.ok).toBe(true);
            if (canceled.ok) {
                expect(canceled.outcome.state).toBe('TASK_STATE_CANCELED');
                expect(canceled.outcome.metadata.runStopped).toBe(true);
            }
            expect((await new RunDao(db).traceRowById(workflowRunId))?.status).toBe('failed');
            expect((await new CoordinationRunDao(db).getByRunId(workflowRunId))?.status).toBe('errored');
            expect(await fs.exists(join(lane, '.spur', 'run', workflowRunId, 'input-required.json'))).toBe(false);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });
});

describe('real AgentRun fleet attempt identity (1555 R5/R14)', () => {
    test('review → remediate → review uses distinct SQLite request/work-item identities for same-state retry', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-attempt-identity-'));
        try {
            const runDir = join(project, '.spur', 'run');
            mkdirSync(runDir, { recursive: true });
            const fs = createNodeFileSystem(project);
            const db = await createMigratedDb({ url: ':memory:' });
            const getDb = async (): Promise<DbAdapter> => db;
            await db.run(
                "INSERT INTO runs (id, status, started_at, metadata_json, created_at, updated_at) VALUES ('review-parent', 'running', 1, '{}', 1, 1)",
            );
            await db.run(
                'CREATE TABLE IF NOT EXISTS action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER, ok INTEGER, result_json TEXT, started_at TEXT, completed_at TEXT, created_at INTEGER)',
            );
            let actionSequence = 0;
            const recordAction = async (id: string, node: string): Promise<void> => {
                actionSequence += 1;
                await db.run(
                    'INSERT INTO action_runs (id, run_id, node, kind, status, ok, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    id,
                    'review-parent',
                    node,
                    'agent.run',
                    'done',
                    1,
                    actionSequence,
                );
            };
            const resolvedReviewer = member('proj-reviewer', { role: 'reviewer' });
            const resolvedCoder = member('proj-coder', { role: 'coder' });
            const targets = [{ instanceId: resolvedReviewer.instanceId }, { instanceId: resolvedCoder.instanceId }];
            const taskService = new A2aTaskService({
                getDb,
                fs,
                runDir,
                cwd: project,
                members: async () => targets,
            });
            const requestKeys: string[] = [];
            const runEphemeral = async (member: ResolvedFleetMember, messageId: string): Promise<void> => {
                const inbox = new InboxService({ getDb });
                const message = await inbox.get(messageId);
                if (message?.requestKey === null || message?.requestKey === undefined) {
                    throw new Error(`missing request key for ${messageId}`);
                }
                requestKeys.push(message.requestKey);
                const claim = await inbox.claimById(messageId);
                const localRunId = `member-${requestKeys.length}`;
                await runFleetWorkItem({
                    cwd: project,
                    recipient: member.instanceId,
                    key: message.requestKey,
                    messageId,
                    flags: { 'run-id': localRunId, agent: 'claude' },
                    service: {
                        runTraced: async () => ({ exitCode: 0, stdout: '' }),
                    } as unknown as AgentService,
                    getDb,
                });
                if (claim !== null) await inbox.settle([claim], 'accepted');
            };
            const deps: FleetDispatchDeps = {
                fleet: {
                    load: async () => declaration(),
                    resolve: async () => ({
                        projectPath: project,
                        enabled: true,
                        members: [resolvedReviewer, resolvedCoder],
                        missing: [],
                    }),
                } as unknown as FleetService,
                tasks: {
                    send: (member, message, options) => taskService.send(member, message, options),
                    awaitOutcome: (member, taskId, options) => taskService.awaitOutcome(member, taskId, options),
                },
                live: async () => false,
                runEphemeral,
                now: () => Date.now(),
            };
            const runner = new AgentRunActionRunner(
                { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
                undefined,
                undefined,
                {},
                deps,
                getDb,
            );
            const context = (stateOrNodeId: string, actionId: string) => ({
                runId: 'review-parent',
                stateOrNodeId,
                actionId,
                workdir: project,
                vars: { executor: 'fleet' },
                env: {},
            });

            await recordAction('review-action-1', 'review');
            const firstResult = await runner.execute(
                { role: 'reviewer', input: 'review first', capture: true },
                context('review', 'review-action-1'),
            );
            expect(firstResult.ok).toBe(true);
            await recordAction('remediate-action-1', 'remediate');
            const remediateResult = await runner.execute(
                { role: 'coder', input: 'remediate', capture: true },
                context('remediate', 'remediate-action-1'),
            );
            expect(remediateResult.ok).toBe(true);
            await recordAction('review-action-2', 'review');
            expect(
                (
                    await runner.execute(
                        { role: 'reviewer', input: 'review again', capture: true },
                        context('review', 'review-action-2'),
                    )
                ).ok,
            ).toBe(true);

            expect(requestKeys).toEqual([
                'review-parent/review/attempt/review-action-1',
                'review-parent/remediate/attempt/remediate-action-1',
                'review-parent/review/attempt/review-action-2',
            ]);
            expect(new Set(requestKeys).size).toBe(3);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });

    test('a resumed accepted task preserves its existing expect artifact', async () => {
        const project = mkdtempSync(join(tmpdir(), 'fleet-resume-artifact-'));
        try {
            const runDir = join(project, '.spur', 'run');
            mkdirSync(join(runDir, 'parent-run'), { recursive: true });
            const expected = join(project, 'partial-verdict.md');
            writeFileSync(expected, 'partial evidence from the accepted attempt');
            writeFileSync(
                join(runDir, 'parent-run', 'input-required.json'),
                `${JSON.stringify({
                    taskId: 'task-accepted',
                    contextId: 'context-accepted',
                    prompt: 'which branch?',
                    memberId: 'proj-remote',
                    round: 1,
                    runId: 'coordination-accepted',
                    actionId: 'review-action-accepted',
                    attempt: 1,
                })}\n`,
            );
            const remote = member('proj-remote', { a2a: 'https://member.test', executor: '' });
            const deps: FleetDispatchDeps = {
                fleet: {
                    load: async () => declaration(),
                    resolve: async () => ({ projectPath: project, enabled: true, members: [remote], missing: [] }),
                } as unknown as FleetService,
                tasks: {
                    send: async () => outcome('TASK_STATE_COMPLETED', { runId: 'unused' }),
                    awaitOutcome: async () => outcome('TASK_STATE_COMPLETED', { runId: 'unused' }),
                },
                a2a: {
                    supportsWriteFencing: async () => true,
                    resumeInput: async () => ({
                        state: 'TASK_STATE_COMPLETED',
                        messageId: 'answer-1',
                        metadata: {},
                    }),
                } as unknown as import('../../src/services/a2a-member-transport').A2aMemberTransport,
                now: () => Date.now(),
            };
            const runner = new AgentRunActionRunner(
                { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
                undefined,
                undefined,
                {},
                deps,
            );
            const result = await runner.execute(
                { role: 'reviewer', input: 'continue review', capture: true, expectFile: 'partial-verdict.md' },
                {
                    runId: 'parent-run',
                    stateOrNodeId: 'review',
                    workdir: project,
                    vars: { executor: 'fleet', __hitlInput: 'main' },
                    env: {},
                },
            );
            expect(result.ok).toBe(true);
            expect(readFileSync(expected, 'utf8')).toContain('partial evidence');
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });
});
