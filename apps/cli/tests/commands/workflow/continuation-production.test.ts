import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { AgentService } from '@gobing-ai/spur-app';
import { InboxService } from '@gobing-ai/spur-app';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { ActionRunDao, CoordinationRunDao, createMigratedDb, RunDao } from '@gobing-ai/spur-domain';
import type { WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import { makeWorkflowService, withCloseSummary } from '../../../src/commands/workflow/shared';
import { type CliContext, createCliContext } from '../../../src/context';
import { createCapturedOutput } from '../../helpers';

/**
 * Failure modes covered (1555 CLI composition): a real CLI WorkflowAppService must bind the
 * member continuation port, keep the child definition in its lane across a service recreation,
 * and write the normal terminal close summary from the same SQLite run row. AgentService is the
 * external execution boundary; engine, persistence, filesystem, lane, and summary projection are
 * production implementations.
 * JSON mode keeps these automatic continuations noninteractive even when bun test has a TTY.
 */

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('CLI workflow continuation production composition (1555)', () => {
    test('makeWorkflowService.memberContinuation resumes a lane child and closes its summary', async () => {
        const parent = mkdtempSync(join(tmpdir(), 'spur-cli-continuation-'));
        const project = join(parent, 'project');
        mkdirSync(project, { recursive: true });
        roots.push(parent);
        const lane = `${project}.spur-lanes/cli-member-1`;
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        const context = createCliContext({
            cwd: project,
            db,
            env: { NODE_ENV: 'test' },
            output: createCapturedOutput(),
        });
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                invocations += 1;
                const cwd = String(flags.cwd ?? lane);
                const question = join(cwd, '.spur', 'run', 'cli-member', 'member-question.md');
                mkdirSync(join(cwd, '.spur', 'run', 'cli-member'), { recursive: true });
                if (invocations === 1) writeFileSync(question, 'Which branch?\n');
                else rmSync(question, { force: true });
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const productionContext: CliContext = {
            ...context,
            agentService: () => memberAgent,
            hitlResponder: (json) => {
                expect(json).toBe(true);
                return context.hitlResponder(json);
            },
        };
        const service = makeWorkflowService(productionContext, true);
        const first = await service.memberContinuation().runStage({
            runId: 'cli-member',
            workdir: lane,
            state: 'review',
            messageId: 'cli-message',
            memberId: 'cli-coder',
            agent: 'claude',
            options: { input: 'review this branch', role: 'coder' },
            vars: {},
        });
        expect(first.run.status).toBe('paused');
        expect(first.prompt).toBe('Which branch?');
        expect(readFileSync(join(lane, '.spur', 'run', 'cli-member', 'member-workflow.json'), 'utf8')).toContain(
            'spur-member-cli-member',
        );

        // Recreate the app service to prove the persisted child definition, not a closure, carries
        // the continuation identity through the CLI composition root.
        const restarted = makeWorkflowService(productionContext, true);
        const resumed = await restarted.memberContinuation().continuePaused('cli-member', {
            answerText: 'main',
            hitlVar: '__hitlInput',
        });
        expect(resumed.status).toBe('done');

        expect(invocations).toBe(2);
        const closed = await withCloseSummary(productionContext, resumed.runId, resumed);
        expect(closed.summaryFile).toBeString();
        expect(await context.fs.exists(join(lane, closed.summaryFile as string))).toBe(true);
    });

    test('makeWorkflowService wires the public fleet answer path to the local receiver', async () => {
        const parent = mkdtempSync(join(tmpdir(), 'spur-cli-fleet-receiver-'));
        const project = join(parent, 'project');
        mkdirSync(project, { recursive: true });
        roots.push(parent);
        const lane = `${project}.spur-lanes/cli-member-1`;
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                invocations += 1;
                const cwd = String(flags.cwd ?? lane);
                const question = join(cwd, '.spur', 'run', 'member-run', 'member-question.md');
                mkdirSync(join(cwd, '.spur', 'run', 'member-run'), { recursive: true });
                if (invocations === 1) writeFileSync(question, 'Which branch?\n');
                else if (invocations === 2) writeFileSync(question, 'Which tests should I run?\n');
                else rmSync(question, { force: true });
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const spurConfig = spurConfigSchema.parse({
            agent: {
                executors: [{ name: 'member-local', agent: 'claude', tier: 'standard' }],
                fleet: {
                    enabled: true,
                    members: [{ id: 'coder', role: 'coder', executor: 'member-local' }],
                },
            },
        });
        const baseContext = createCliContext({
            cwd: project,
            db,
            env: { NODE_ENV: 'test' },
            spurConfig,
            output: createCapturedOutput(),
        });
        const context: CliContext = {
            ...baseContext,
            agentService: () => memberAgent,
            loadAgentConfig: async () => spurConfig,
            hitlResponder: (json) => {
                expect(json).toBe(true);
                return baseContext.hitlResponder(json);
            },
        };
        const service = makeWorkflowService(context, true);
        const memberId = `${basename(project)}-coder`;
        const member = await service.memberContinuation().runStage({
            runId: 'member-run',
            workdir: lane,
            state: 'dispatch',
            messageId: 'cli-fleet-message',
            memberId,
            agent: 'claude',
            options: { input: 'review the branch', role: 'coder' },
            vars: {},
        });
        expect(member.run.status).toBe('paused');

        const inbox = new InboxService({ getDb: async () => db });
        const body = [
            '[spur fleet dispatch — agent.run]',
            'run: outer-run',
            'state: dispatch',
            'role: coder',
            '',
            `prompt artifact: ${join(project, '.spur', 'run', 'outer-run', 'prompts', 'dispatch.md')}`,
            'expectFile: (none declared)',
            '',
            'Read your task prompt from the prompt artifact above.',
            '',
        ].join('\n');
        const original = (
            await inbox.send({
                from: 'spur',
                to: memberId,
                body,
                kind: 'request',
                requestKey: 'outer-run/dispatch',
            })
        ).message;
        const contextId = original.contextId as string;
        await new CoordinationRunDao(db).insertStart({
            specId: memberId,
            agentKind: 'member-local',
            processId: null,
            runId: 'member-run',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
        });
        const handle = {
            prompt: 'Which branch?',
            contextId,
            taskId: original.id,
            memberId,
            round: 1,
            runId: 'member-run',
            workflowRunId: 'member-run',
            workflowState: 'dispatch',
        };
        for (const path of [
            join(project, '.spur', 'run', 'outer-run', 'input-required.json'),
            join(lane, '.spur', 'run', 'member-run', 'input-required.json'),
        ]) {
            mkdirSync(join(path, '..'), { recursive: true });
            writeFileSync(path, `${JSON.stringify(handle)}\n`);
        }
        const workflow: WorkflowDef = {
            kind: 'state-machine',
            name: 'cli-fleet-receiver',
            version: '1',
            initialState: 'dispatch',
            states: [
                {
                    id: 'dispatch',
                    onEnter: [
                        {
                            kind: 'agent.run',
                            options: { role: 'coder', input: 'review the branch', timeoutMs: 10 },
                        },
                    ],
                },
                {
                    id: 'ask',
                    pause: true,
                    onEnter: [{ kind: 'hitl.input', options: { pause: true, prompt: 'Answer the member' } }],
                },
                { id: 'done' },
            ],
            transitions: [
                {
                    from: 'dispatch',
                    to: 'ask',
                    guard: {
                        kind: 'shell',
                        options: {
                            command: `test -s ${join(lane, '.spur', 'run', 'member-run', 'member-question.md')}`,
                        },
                    },
                },
                { from: 'dispatch', to: 'done', guard: { kind: 'always' } },
                { from: 'ask', to: 'dispatch', guard: { kind: 'always' } },
            ],
            terminalStates: ['done'],
        } as unknown as WorkflowDef;
        const workflowPath = join(project, '.spur', 'run', 'cli-fleet-receiver.json');
        writeFileSync(workflowPath, `${JSON.stringify(workflow)}\n`);
        const first = await service.run(workflowPath, {
            runId: 'outer-run',
            vars: { executor: 'fleet', __hitlInput: 'main', wbs: 'member-run' },
        });
        expect(first.status).toBe('paused');
        expect(invocations).toBe(2);
        expect((await new CoordinationRunDao(db).getByRunId('member-run'))?.status).toBe('running');
        expect(
            JSON.parse(readFileSync(join(lane, '.spur', 'run', 'member-run', 'input-required.json'), 'utf8')),
        ).toMatchObject({
            round: 2,
            runId: 'member-run',
            workflowRunId: 'member-run',
        });
        expect(
            JSON.parse(readFileSync(join(project, '.spur', 'run', 'outer-run', 'input-required.json'), 'utf8')),
        ).toMatchObject({
            round: 2,
            runId: 'member-run',
            workflowRunId: 'member-run',
        });
        const resumed = await service.continuePaused('outer-run', {
            answerText: 'run the focused tests',
            hitlVar: '__hitlInput',
        });
        expect(resumed.status).toBe('done');
        expect(invocations).toBe(3);
        expect((await new CoordinationRunDao(db).getByRunId('member-run'))?.status).toBe('exited');
        expect((await new RunDao(db).traceRowById('member-run'))?.status).toBe('done');
        expect(
            (await new InboxService({ getDb: async () => db }).thread(original.id)).some(
                (row) => row.inReplyTo === original.id && row.fromId === memberId,
            ),
        ).toBe(true);
        const actions = (await new ActionRunDao(db).actionRowsByRunId('outer-run')).filter(
            (row) => row.kind === 'agent.run',
        );
        expect(actions).toHaveLength(2);
        for (const action of actions) {
            expect(action.result_json).toContain('"surface":"fleet"');
            expect(action.result_json).not.toContain('fallbackReason');
        }
    });
});
