import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
    type AgentService,
    InboxService,
    WorkflowAppService,
    type WorkflowAppServiceContext,
} from '@gobing-ai/spur-app';
import { CoordinationRunDao } from '@gobing-ai/spur-domain';
import { type DoctorResult, DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import { createServerContext } from '../../../src/context';
import { a2aModule } from '../../../src/modules/a2a';
import { mockRuntime } from '../../middleware/helpers';

/**
 * Failure modes covered (1555 server composition): the mounted A2A factory must use its real
 * FleetService roster and local continuation receiver, preserve a lane-backed member workflow
 * across two input rounds, and project malformed/invalid requests through the production JSON
 * boundary. The AgentService is the external execution boundary; the server context, Hono route,
 * SQLite coordination/inbox rows, workflow engine, and receiver are production implementations.
 */

const TOKEN = 'server-continuation-test-token';
const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function bootConfig() {
    return {
        logging: { enabled: false, level: 'info', console: false },
        telemetry: { enabled: false },
        events: { enabled: true, diagnostic: false },
        jobqueue: { enabled: false },
        scheduler: { enabled: false },
        a2a: { enabled: true, authEnv: 'SPUR_A2A_TOKEN', allowUnauthenticated: false },
    } as const;
}

function authed(init: RequestInit = {}): RequestInit {
    return {
        ...init,
        headers: {
            ...(init.headers as Record<string, string> | undefined),
            Authorization: `Bearer ${TOKEN}`,
        },
    };
}

describe('server A2A continuation production composition (1555)', () => {
    test.each([false, true])(
        'card requests share health evidence when cache writes fail (probe failure: %s)',
        async (fails) => {
            const baseDir = mkdtempSync(join(tmpdir(), 'spur-a2a-health-'));
            roots.push(baseDir);
            const project = join(baseDir, 'proj');
            mkdirSync(join(project, '.spur'), { recursive: true });
            writeFileSync(
                join(project, '.spur', 'config.yaml'),
                'agent:\n  executors:\n    - name: fixture-writer\n      agent: claude\n  fleet:\n    enabled: true\n    autoSynthesizeFromDoctor: true\n    members: []\n',
            );
            const fs = createNodeFileSystem(project);
            const write = fs.writeFile.bind(fs);
            fs.writeFile = async (...args) => {
                if (args[0].includes('agent-doctor.json')) throw new Error('fixture cache is read-only');
                return await write(...args);
            };
            const runtime = mockRuntime();
            const warning = spyOn(runtime.logger, 'warn');
            const probe = spyOn(DoctorRunner.prototype, 'runAll');
            if (fails) probe.mockRejectedValue(new Error('fixture doctor unavailable'));
            else
                probe.mockResolvedValue([
                    {
                        agent: 'claude',
                        installed: true,
                        version: 'fixture',
                        authenticated: 'unknown',
                        usable: true,
                        tier: 1,
                        channels: [],
                        error: null,
                    } satisfies DoctorResult,
                ]);
            try {
                const context = createServerContext(runtime, {
                    cwd: project,
                    fs,
                    dbUrl: ':memory:',
                    env: { NODE_ENV: 'test', SPUR_A2A_TOKEN: TOKEN },
                    bootConfig: bootConfig(),
                });
                const app = new Hono();
                a2aModule.mount(app, context);
                for (let attempt = 0; attempt < 2; attempt += 1) {
                    const response = await app.request('/a2a/members/proj-fixture-writer/.well-known/agent-card.json');
                    expect(response.status).toBe(fails ? 404 : 200);
                    if (!fails) expect(await response.json()).toMatchObject({ name: 'proj-fixture-writer' });
                }
                expect(probe).toHaveBeenCalledTimes(fails ? 2 : 1);
                if (fails)
                    expect(
                        warning.mock.calls.some(([message]) => String(message).includes('fixture doctor unavailable')),
                    ).toBe(true);
            } finally {
                probe.mockRestore();
                warning.mockRestore();
            }
        },
    );

    test('real server context and receiver resume the lane member through two questions', async () => {
        const baseDir = mkdtempSync(join(tmpdir(), 'spur-server-continuation-'));
        roots.push(baseDir);
        const project = join(baseDir, 'proj');
        const lane = `${project}.spur-lanes/member-1`;
        mkdirSync(join(project, '.spur'), { recursive: true });
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        writeFileSync(
            join(project, '.spur', 'config.yaml'),
            `agent:
  executors:
    - name: claude
      agent: claude
      tier: standard
  fleet:
    enabled: true
    members:
      - id: coder
        executor: claude
        role: coder
`,
        );
        const env = { NODE_ENV: 'test', SPUR_A2A_TOKEN: TOKEN };
        const base = createServerContext(mockRuntime(), {
            cwd: project,
            fs: createNodeFileSystem(project),
            dbUrl: ':memory:',
            env,
            bootConfig: bootConfig(),
        });
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                invocations += 1;
                const cwd = String(flags.cwd ?? lane);
                const question = join(cwd, '.spur', 'run', 'server-member', 'member-question.md');
                mkdirSync(join(cwd, '.spur', 'run', 'server-member'), { recursive: true });
                if (invocations < 3) writeFileSync(question, `Question ${invocations}?\n`);
                else rmSync(question, { force: true });
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const workflow = new WorkflowAppService({
            cwd: project,
            getDb: base.getDb.bind(base),
            agentService: () => memberAgent,
            ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as never,
            hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
        } as unknown as WorkflowAppServiceContext);
        // Keep createServerContext as the production composition source while supplying the
        // deterministic member executor at its external process boundary.
        const context = { ...base, env, workflowService: () => workflow } as unknown as ServerContext;
        const app = new Hono();
        a2aModule.mount(app, context);

        const first = await workflow.memberContinuation().runStage({
            runId: 'server-member',
            workdir: lane,
            state: 'review',
            messageId: 'server-message',
            memberId: `${basename(project)}-coder`,
            agent: 'claude',
            options: { input: 'review this branch', role: 'coder' },
            vars: {},
        });
        expect(first.run.status).toBe('paused');
        expect(first.prompt).toBe('Question 1?');

        const db = await base.getDb();
        const inbox = new InboxService({ getDb: async () => db });
        const original = (
            await inbox.send({
                from: 'a2a',
                to: `${basename(project)}-coder`,
                body: 'review this branch',
                requestKey: 'a2a:proj-coder:server-request',
            })
        ).message;
        const contextId = original.contextId as string;
        const handle = {
            prompt: first.prompt,
            contextId,
            taskId: original.id,
            memberId: `${basename(project)}-coder`,
            round: 1,
            runId: first.run.runId,
            workflowRunId: first.run.runId,
            workflowState: 'ask',
        };
        const handlePath = join(lane, '.spur', 'run', first.run.runId, 'input-required.json');
        writeFileSync(handlePath, `${JSON.stringify(handle, null, 2)}\n`);
        await new CoordinationRunDao(db).insertStart({
            specId: `${basename(project)}-coder`,
            agentKind: 'claude',
            processId: null,
            runId: first.run.runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
        });

        const taskPath = `/a2a/members/${basename(project)}-coder/tasks/${original.id}`;
        const initial = await app.request(`http://localhost${taskPath}`, authed());
        expect(initial.status).toBe(200);
        const initialTask = (await initial.json()) as {
            status?: { state?: string };
        };
        expect(initialTask.status?.state).toBe('TASK_STATE_INPUT_REQUIRED');

        const malformedArray = await app.request(
            `http://localhost/a2a/members/${basename(project)}-coder/message:send`,
            authed({ method: 'POST', body: '[]' }),
        );
        expect(malformedArray.status).toBe(400);
        const malformedJson = await app.request(
            `http://localhost/a2a/members/${basename(project)}-coder/message:send`,
            authed({ method: 'POST', body: '{' }),
        );
        expect(malformedJson.status).toBe(400);

        const wrongContext = await app.request(
            `http://localhost/a2a/members/${basename(project)}-coder/message:send`,
            authed({
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message: {
                        messageId: 'server-answer-wrong-context',
                        taskId: original.id,
                        contextId: 'unknown-context',
                        parts: [{ text: 'main' }],
                    },
                }),
            }),
        );
        expect(wrongContext.status).toBe(400);

        const answer = async (messageId: string, text: string) =>
            await app.request(
                `http://localhost${`/a2a/members/${basename(project)}-coder/message:send`}`,
                authed({
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: { messageId, taskId: original.id, contextId, parts: [{ text }] },
                    }),
                }),
            );
        const second = await answer('server-answer-1', 'main');
        expect(second.status).toBe(200);
        const secondTask = (await second.json()) as {
            task?: { status?: { state?: string } };
        };
        expect(secondTask.task?.status?.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(readFileSync(handlePath, 'utf8')).toContain('"round": 2');

        const completed = await answer('server-answer-2', 'release');
        expect(completed.status).toBe(200);
        const completedTask = (await completed.json()) as { task?: { status?: { state?: string } } };
        expect(completedTask.task?.status?.state).toBe('TASK_STATE_COMPLETED');
        expect(invocations).toBe(3);
        expect((await new CoordinationRunDao(db).getByRunId(first.run.runId))?.status).toBe('exited');
    });
});
