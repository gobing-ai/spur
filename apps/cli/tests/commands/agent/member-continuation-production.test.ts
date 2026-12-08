import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { AgentService } from '@gobing-ai/spur-app';
import { InboxService } from '@gobing-ai/spur-app';
import { type SpurConfig, spurConfigSchema } from '@gobing-ai/spur-config';
import { ActionRunDao, CoordinationRunDao, createMigratedDb } from '@gobing-ai/spur-domain';
import { memberDispatchDeps } from '../../../src/commands/agent/shared';
import { makeWorkflowService } from '../../../src/commands/workflow/shared';
import { createCliContext } from '../../../src/context';
import { createCapturedOutput } from '../../helpers';

/**
 * Failure modes covered (1555 CLI production composition): the public member task adapter must
 * bind local continuation to the member workflow port, not the outer project workflow; a restart
 * must rediscover the same lane-backed handle; and the terminal turn must settle the real inbox,
 * coordination row, workflow action evidence, and both recovery-handle paths.
 */

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function config(): SpurConfig {
    return spurConfigSchema.parse({
        agent: {
            executors: [
                {
                    name: 'writer',
                    agent: 'claude',
                    disabled: false,
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
            ],
            fleet: {
                enabled: true,
                strategy: 'gtd',
                orchestrator: 'planner',
                members: [
                    { id: 'planner', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', role: 'coder', executor: 'writer' },
                ],
            },
        },
    });
}

describe('CLI member continuation production composition (1555)', () => {
    test('public tasks.send/get resumes the real lane member twice after dependency recreation', async () => {
        const parent = mkdtempSync(join(tmpdir(), 'spur-cli-member-continuation-'));
        const project = join(parent, 'project');
        roots.push(parent);
        const lane = `${project}.spur-lanes/member-coder`;
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        mkdirSync(join(project, '.spur', 'run'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        const workflowRunId = 'cli-member-workflow';
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                invocations += 1;
                const cwd = String(flags.cwd ?? lane);
                const question = join(cwd, '.spur', 'run', workflowRunId, 'member-question.md');
                mkdirSync(join(cwd, '.spur', 'run', workflowRunId), { recursive: true });
                if (invocations === 1) writeFileSync(question, 'First question?\n');
                else if (invocations === 2) writeFileSync(question, 'Second question?\n');
                else rmSync(question, { force: true });
                return { exitCode: 0, stdout: invocations === 3 ? 'terminal stdout' : '' };
            },
        } as unknown as AgentService;
        const baseContext = createCliContext({
            cwd: project,
            db,
            env: { NODE_ENV: 'test' },
            output: createCapturedOutput(),
            spurConfig: config(),
        });
        const context = {
            ...baseContext,
            agentService: () => memberAgent,
            loadAgentConfig: async () => config(),
        };
        const inbox = new InboxService({ getDb: async () => db });

        const deps1 = await memberDispatchDeps(context);
        if (deps1.tasks === undefined) throw new Error('production task service is unavailable');
        const member = (await deps1.members()).find((candidate) => candidate.localId === 'coder');
        expect(member).toBeDefined();
        if (member === undefined) throw new Error(`coder member was not resolved for ${basename(project)}`);

        const initial = await deps1.tasks.send(
            member,
            { messageId: 'member-continuation-initial', from: 'planner', body: 'Review this change.' },
            { requestKey: 'member-continuation/initial' },
        );
        expect(initial.task?.id).toBeString();
        const taskId = initial.task?.id as string;
        const contextId = initial.task?.contextId;
        expect(contextId).toBeString();
        await expect(inbox.claimById(taskId)).resolves.toMatchObject({ id: taskId });

        const workflow = makeWorkflowService(context, true);
        const first = await workflow.memberContinuation().runStage({
            runId: workflowRunId,
            workdir: lane,
            state: 'review',
            messageId: taskId,
            memberId: member.instanceId,
            agent: 'claude',
            options: { input: 'Review this change.', role: 'coder', capture: true },
            vars: {},
        });
        expect(first.run.status).toBe('paused');
        expect(first.prompt).toBe('First question?');

        // This is the real task receipt: the member run owns the same workflow id that the lane
        // definition persisted above, so the receiver must find the source workspace from SQLite.
        await new CoordinationRunDao(db).insertStart({
            specId: member.instanceId,
            agentKind: 'local',
            processId: null,
            runId: workflowRunId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        const handlePath = join(lane, '.spur', 'run', workflowRunId, 'input-required.json');
        writeFileSync(
            handlePath,
            `${JSON.stringify({
                prompt: 'First question?',
                contextId,
                taskId,
                memberId: member.instanceId,
                round: 1,
                runId: workflowRunId,
                workflowRunId,
                workflowState: 'ask',
            })}\n`,
        );

        const paused = await deps1.tasks.get(member, taskId);
        expect(paused?.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(paused?.task?.id).toBe(taskId);
        expect(paused?.task?.contextId).toBe(contextId);
        expect(paused?.metadata.inputRequired).toMatchObject({
            taskId,
            contextId,
            memberId: member.instanceId,
            workflowRunId,
            round: 1,
        });

        // Recreate the production dependency graph before answering. The answer must travel only
        // through the public task service; no test receiver or direct workflow resume is allowed.
        const deps2 = await memberDispatchDeps(context);
        if (deps2.tasks === undefined) throw new Error('production task service is unavailable');
        const answer1 = await deps2.tasks.send(member, {
            messageId: 'member-continuation-answer-1',
            from: 'planner',
            body: 'Use main.',
            taskId,
            contextId,
        });
        expect(answer1.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(answer1.task?.id).toBe(taskId);
        expect(answer1.task?.contextId).toBe(contextId);
        expect(answer1.metadata.inputRequired).toMatchObject({
            taskId,
            contextId,
            memberId: member.instanceId,
            workflowRunId,
            round: 2,
        });
        expect(answer1.metadata.inputRequired?.prompt).toBe('Second question?');
        expect(JSON.parse(readFileSync(handlePath, 'utf8'))).toMatchObject({
            prompt: 'Second question?',
            round: 2,
            workflowRunId,
        });
        expect(() =>
            readFileSync(join(project, '.spur', 'run', workflowRunId, 'input-required.json'), 'utf8'),
        ).toThrow();
        expect(invocations).toBe(2);

        const deps3 = await memberDispatchDeps(context);
        if (deps3.tasks === undefined) throw new Error('production task service is unavailable');
        const answer2 = await deps3.tasks.send(member, {
            messageId: 'member-continuation-answer-2',
            from: 'planner',
            body: 'Ship it.',
            taskId,
            contextId,
        });
        expect(answer2.state).toBe('TASK_STATE_COMPLETED');
        expect(answer2.task?.id).toBe(taskId);
        expect(answer2.task?.contextId).toBe(contextId);
        expect(answer2.metadata.runId).toBe(workflowRunId);
        expect(JSON.stringify(answer2.task?.artifacts)).toContain('terminal stdout');
        expect(invocations).toBe(3);

        const coordination = await new CoordinationRunDao(db).getByRunId(workflowRunId);
        expect(coordination?.status).toBe('exited');
        expect(coordination?.outcome).toBe('run-exit-only');
        expect(readFileSync(join(lane, '.spur', 'run', workflowRunId, 'a2a-result.md'), 'utf8')).toContain(
            'terminal stdout',
        );
        expect(() => readFileSync(handlePath, 'utf8')).toThrow();
        expect(() =>
            readFileSync(join(project, '.spur', 'run', workflowRunId, 'input-required.json'), 'utf8'),
        ).toThrow();

        const terminalAction = (await new ActionRunDao(db).actionRowsByRunId(workflowRunId))
            .filter((row) => row.kind === 'agent.run')
            .at(-1);
        expect(terminalAction?.result_json).toContain('terminal stdout');
        const thread = await inbox.thread(taskId);
        expect(thread.filter((row) => row.inReplyTo === taskId && row.fromId === 'planner')).toHaveLength(2);
    });
});
