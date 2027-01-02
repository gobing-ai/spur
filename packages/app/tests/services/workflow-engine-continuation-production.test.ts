import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { ActionRunDao, CoordinationRunDao, createMigratedDb, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { validateWorkflowDef, type WorkflowDef, type WorkflowRunRecord } from '@gobing-ai/ts-dual-workflow-engine';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createA2aLocalContinuationReceiver } from '../../src/services/a2a-member-transport';
import type { AgentService } from '../../src/services/agent-service';
import { InboxService } from '../../src/services/inbox-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import { WorkflowAppService, type WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { readFleetWorkItemResult, runFleetWorkItem, writeFleetWorkItem } from '../../src/workflow/fleet-work-item';

/**
 * Failure modes covered here (1555 production composition):
 *
 * - the factory can build a real engine against SQLite and resume a paused run;
 * - ownership callbacks are called only for the successful native resume claim;
 * - the member continuation port uses the persisted lane definition rather than an in-memory
 *   callback, and a restart can answer the same child workflow;
 * - the coordination row is settled by the real member-side engine round trip.
 */

const roots: string[] = [];

function inputWorkflow(): WorkflowDef {
    return {
        kind: 'state-machine',
        name: 'factory-input-roundtrip',
        version: '1',
        initialState: 'first',
        states: [
            {
                id: 'first',
                pause: true,
                onEnter: [{ kind: 'hitl.input', options: { prompt: 'First answer?' } }],
            },
            {
                id: 'done',
            },
        ],
        transitions: [{ from: 'first', to: 'done', guard: { kind: 'always' } }],
        terminalStates: ['done'],
    } as unknown as WorkflowDef;
}

function makeContext(cwd: string, db: DbAdapter, events?: EventBus<Record<string, (event: unknown) => void>>) {
    return {
        cwd,
        getDb: async () => db,
        agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as never,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
        ...(events === undefined ? {} : { events: () => events }),
    } as unknown as WorkflowAppServiceContext;
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('production workflow engine continuation composition (1555)', () => {
    test('real SQLite pause/resume invokes the post-CAS callback and preserves engine identity', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-factory-continuation-'));
        roots.push(cwd);
        const db = await createMigratedDb({ url: ':memory:' });
        const events = new EventBus<Record<string, (event: unknown) => void>>();
        const workflow = inputWorkflow();
        const definitionPath = join(cwd, '.spur', 'run', 'factory-input-roundtrip.json');
        mkdirSync(join(cwd, '.spur', 'run'), { recursive: true });
        writeFileSync(definitionPath, `${JSON.stringify(workflow)}\n`);
        const claims: WorkflowRunRecord[] = [];
        const engine = await new WorkflowEngineFactory(makeContext(cwd, db, events)).createEngineService({
            events,
            extensions: { workflow, file: definitionPath },
            definitionSource: { path: definitionPath, layer: 'project', workdir: cwd },
            onResumeClaim: async (claim) => {
                claims.push(claim);
            },
        });

        const first = await engine.run(workflow, {
            runId: 'factory-roundtrip',
            vars: { __hitlInput: '' },
        });
        expect(first.status).toBe('paused');

        const resumed = await engine.resumeRun(workflow, 'factory-roundtrip', {
            vars: { __hitlInput: 'main' },
            resumeOwner: { attemptId: 'factory-attempt-1' },
        });
        expect(resumed.status).toBe('done');
        expect(resumed.runId).toBe('factory-roundtrip');
        expect(claims).toHaveLength(1);
        expect(claims[0]?.id).toBe('factory-roundtrip');
        expect(claims[0]?.status).toBe('running');
        expect((await new RunDao(db).traceRowById('factory-roundtrip'))?.status).toBe('done');
    });

    test('1772 remediation preserves resolved shell and variable literals through the Fleet result file', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-remediate-'));
        roots.push(cwd);
        const db = await createMigratedDb({ url: ':memory:' });
        const extraFile = `.spur/run/extra-\${vars.wbs}.txt`;
        const seen: Array<string | undefined> = [];
        const agent = {
            runTraced: async (prompt: string | undefined) => {
                seen.push(prompt);
                writeFileSync(join(cwd, extraFile), 'proof');
                return { exitCode: 0, stdout: 'checked' };
            },
        } as unknown as AgentService;
        try {
            const service = new WorkflowAppService({ ...makeContext(cwd, db), agentService: () => agent });
            const input = `/sp:dev-fixall "\${spurBin:-spur} self exec check" --findings "\${vars.wbs} \${env.FIXTURE_UNSET}"`;
            const identity = { actionId: 'fix-1' };
            const answerFile = '.spur/run/remediation-answer.txt';
            await writeFleetWorkItem(
                cwd,
                'outer',
                'remediate',
                {
                    input,
                    role: 'coder',
                    routeStage: 'repair',
                    answerFile,
                    expectFile: answerFile,
                    expectFiles: [extraFile],
                },
                { wbs: '1772' },
                undefined,
                undefined,
                identity,
            );
            const result = await runFleetWorkItem({
                cwd,
                recipient: 'local-coder',
                key: 'outer/remediate/attempt/fix-1',
                messageId: 'message',
                flags: { agent: 'pi', 'run-id': 'repair-child' },
                service: agent,
                getDb: async () => db,
                memberWorkflow: service.memberContinuation(),
            });
            // The action appends a separate artifact instruction after the original line.
            expect(seen.map((prompt) => prompt?.split('\n')[0])).toEqual([input]);
            expect(result?.ok).toBe(true);
            const definition = JSON.parse(
                readFileSync(join(cwd, '.spur', 'run', 'repair-child', 'member-workflow.json'), 'utf8'),
            );
            validateWorkflowDef(definition);
            expect(JSON.stringify(definition.vars)).not.toContain('dev-fixall');
            expect((await readFleetWorkItemResult(cwd, 'outer', 'remediate', identity))?.ok).toBe(true);
            expect(readFileSync(join(cwd, answerFile), 'utf8').trim()).toBe('checked');
        } finally {
            db.close();
        }
    });

    test('memberContinuation runs a lane-backed child workflow and resumes it after service recreation', async () => {
        const project = mkdtempSync(join(tmpdir(), 'spur-member-continuation-'));
        roots.push(project);
        const lane = `${project}.spur-lanes/member-1`;
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        const getDb = async (): Promise<DbAdapter> => db;
        const literal = `review this branch \${vars.wbs}`;
        const seen: Array<string | undefined> = [];
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                seen.push(_prompt);
                invocations += 1;
                const cwd = String(flags.cwd ?? lane);
                const question = join(cwd, '.spur', 'run', 'member-child', 'member-question.md');
                mkdirSync(join(cwd, '.spur', 'run', 'member-child'), { recursive: true });
                if (invocations === 1) writeFileSync(question, 'Which branch?\n');
                else rmSync(question, { force: true });
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const makeService = (): WorkflowAppService =>
            new WorkflowAppService({
                cwd: project,
                getDb,
                agentService: () => memberAgent,
                ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as never,
                hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
            });
        const firstService = makeService();
        const first = await firstService.memberContinuation().runStage({
            runId: 'member-child',
            workdir: lane,
            state: 'review',
            messageId: 'message-1',
            memberId: 'project-coder',
            agent: 'claude',
            options: { input: literal, role: 'coder' },
            vars: { wbs: '1772' },
        });
        expect(first.run.status).toBe('paused');
        expect(first.prompt).toBe('Which branch?');

        const coordination = new CoordinationRunDao(db);
        await coordination.insertStart({
            specId: 'project-coder',
            agentKind: 'local',
            processId: null,
            runId: 'coordination-member-child',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: ['message-1'],
        });
        expect((await coordination.getByRunId('coordination-member-child'))?.status).toBe('running');

        const restartedService = makeService();
        const resumed = await restartedService.memberContinuation().continuePaused('member-child', {
            answerText: 'main',
            hitlVar: '__hitlInput',
        });
        expect(resumed.status).toBe('done');
        expect(invocations).toBe(2);
        expect(seen[0]).toBe(literal);
        expect(seen[1]).toContain(literal);
        expect(readFileSync(join(lane, '.spur', 'run', 'member-child', 'member-workflow.json'), 'utf8')).toContain(
            'spur-member-member-child',
        );
    });

    test('WorkflowAppService agent.run reaches the real fleet dispatch plane before refusing fallback', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-factory-fleet-plane-'));
        roots.push(cwd);
        const db = await createMigratedDb({ url: ':memory:' });
        const definition: WorkflowDef = {
            kind: 'state-machine',
            name: 'factory-fleet-plane',
            version: '1',
            initialState: 'dispatch',
            states: [
                {
                    id: 'dispatch',
                    onEnter: [
                        {
                            kind: 'agent.run',
                            options: {
                                role: 'coder',
                                input: 'exercise the local fleet plane',
                                timeoutMs: 10,
                                executorFallback: 'fail',
                            },
                        },
                    ],
                },
                { id: 'done' },
            ],
            transitions: [{ from: 'dispatch', to: 'done', guard: { kind: 'always' } }],
            terminalStates: ['done'],
        } as unknown as WorkflowDef;
        mkdirSync(join(cwd, '.spur', 'run'), { recursive: true });
        const definitionPath = join(cwd, '.spur', 'run', 'factory-fleet-plane.json');
        writeFileSync(definitionPath, `${JSON.stringify(definition)}\n`);
        const spurConfig = spurConfigSchema.parse({
            agent: {
                executors: [{ name: 'member-local', agent: 'claude', tier: 'standard' }],
                fleet: {
                    enabled: true,
                    members: [{ id: 'coder', role: 'coder', executor: 'member-local' }],
                },
            },
        });
        let traditionalCalls = 0;
        const fleetAgent = {
            runTraced: async () => {
                traditionalCalls += 1;
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const context = {
            ...makeContext(cwd, db),
            spurConfig,
            reloadAgentConfig: async () => spurConfig,
            agentService: () => fleetAgent,
        } as unknown as WorkflowAppServiceContext;
        const service = new WorkflowAppService(context);
        const result = await service.run(definitionPath, {
            runId: 'factory-fleet-plane',
            vars: { executor: 'fleet', executorFallback: 'fail' },
        });
        expect(result.status).toBe('failed');
        const messages = await new InboxService({ getDb: async () => db }).list(`${basename(cwd)}-coder`, 'in');
        expect(messages.messages).toHaveLength(1);
        const promptPath = join(cwd, '.spur', 'run', 'factory-fleet-plane', 'prompts');
        expect(readdirSync(promptPath).length).toBeGreaterThan(0);
        const action = (await new ActionRunDao(db).actionRowsByRunId('factory-fleet-plane')).find(
            (row) => row.kind === 'agent.run',
        );
        expect(action).toBeDefined();
        expect(traditionalCalls).toBe(0);
        expect(JSON.parse(action?.result_json ?? '{}')).toMatchObject({ ok: false });
    });

    test('WorkflowAppService fleet answer uses the factory local continuation receiver', async () => {
        const parent = mkdtempSync(join(tmpdir(), 'spur-factory-fleet-answer-'));
        const cwd = join(parent, 'project');
        roots.push(parent);
        mkdirSync(cwd, { recursive: true });
        const lane = `${cwd}.spur-lanes/member-1`;
        mkdirSync(join(lane, '.spur', 'run'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        let invocations = 0;
        const memberAgent = {
            runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                invocations += 1;
                const workdir = String(flags.cwd ?? lane);
                const question = join(workdir, '.spur', 'run', 'member-run', 'member-question.md');
                mkdirSync(join(workdir, '.spur', 'run', 'member-run'), { recursive: true });
                if (invocations === 1) writeFileSync(question, 'Which branch?\n');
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
        let service: WorkflowAppService | undefined;
        const localContinuation = createA2aLocalContinuationReceiver({
            fs: createNodeFileSystem(cwd),
            runDir: join(cwd, '.spur', 'run'),
            getDb: async () => db,
            workflow: {
                continuePaused: async (runId, options) => {
                    if (service === undefined) throw new Error('service not initialized');
                    return service.continuePaused(runId, options);
                },
                continueMember: async (runId, options) => {
                    if (service === undefined) throw new Error('service not initialized');
                    return service.memberContinuation().continuePaused(runId, options);
                },
                pendingGate: async (runId) => {
                    if (service === undefined) throw new Error('service not initialized');
                    return service.memberContinuation().pendingGate(runId);
                },
                workspacePath: async (runId) => {
                    if (service === undefined) throw new Error('service not initialized');
                    return service.memberContinuation().workspacePath(runId);
                },
            },
        });
        const context = {
            ...makeContext(cwd, db),
            spurConfig,
            reloadAgentConfig: async () => spurConfig,
            agentService: () => memberAgent,
            a2aContinueTask: localContinuation,
        } as unknown as WorkflowAppServiceContext;
        service = new WorkflowAppService(context);
        const memberId = 'project-coder';
        const member = await service.memberContinuation().runStage({
            runId: 'member-run',
            workdir: lane,
            state: 'dispatch',
            messageId: 'factory-fleet-answer',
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
            `prompt artifact: ${join(cwd, '.spur', 'run', 'outer-run', 'prompts', 'dispatch.md')}`,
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
                requestKey: 'factory-fleet-answer/original',
            })
        ).message;
        const contextId = original.contextId as string;
        await new CoordinationRunDao(db).insertStart({
            specId: memberId,
            agentKind: 'member-local',
            processId: null,
            runId: 'outer-run',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
        });
        mkdirSync(join(cwd, '.spur', 'run', 'outer-run'), { recursive: true });
        writeFileSync(
            join(cwd, '.spur', 'run', 'outer-run', 'input-required.json'),
            `${JSON.stringify({
                prompt: 'Which branch?',
                contextId,
                taskId: original.id,
                memberId,
                round: 1,
                runId: 'outer-run',
                workflowRunId: 'member-run',
                workflowState: 'dispatch',
            })}\n`,
        );
        const definition: WorkflowDef = {
            kind: 'state-machine',
            name: 'factory-fleet-answer',
            version: '1',
            initialState: 'dispatch',
            states: [
                {
                    id: 'dispatch',
                    onEnter: [
                        { kind: 'agent.run', options: { role: 'coder', input: 'review the branch', timeoutMs: 10 } },
                    ],
                },
                { id: 'done' },
            ],
            transitions: [{ from: 'dispatch', to: 'done', guard: { kind: 'always' } }],
            terminalStates: ['done'],
        } as unknown as WorkflowDef;
        const definitionPath = join(cwd, '.spur', 'run', 'factory-fleet-answer.json');
        writeFileSync(definitionPath, `${JSON.stringify(definition)}\n`);

        const result = await service.run(definitionPath, {
            runId: 'outer-run',
            vars: { executor: 'fleet', __hitlInput: 'main' },
        });
        expect(result.status).toBe('done');
        expect(invocations).toBe(2);
        expect((await new CoordinationRunDao(db).getByRunId('outer-run'))?.status).toBe('exited');
        expect((await new RunDao(db).traceRowById('member-run'))?.status).toBe('done');
        expect(
            (await inbox.thread(original.id)).some((row) => row.inReplyTo === original.id && row.fromId === memberId),
        ).toBe(true);
        const action = (await new ActionRunDao(db).actionRowsByRunId('outer-run'))[0];
        expect(action?.result_json).toContain('"surface":"fleet"');
        expect(action?.result_json).not.toContain('fallbackReason');
    });
});

// Composition failures must stay visible, and skill-based remote selection must use the real card.
for (const mode of ['doctor-failure', 'remote-skill'] as const) {
    test(`public workflow fleet composition: ${mode}`, async () => {
        const parent = mkdtempSync(join(tmpdir(), 'spur-factory-admission-'));
        roots.push(parent);
        const cwd = join(parent, 'project');
        mkdirSync(join(cwd, '.spur', 'run'), { recursive: true });
        let cards = 0;
        let sends = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch(request) {
                const path = new URL(request.url).pathname;
                if (path === '/.well-known/agent-card.json') {
                    cards += 1;
                    return Response.json({
                        supportedInterfaces: [{ protocolVersion: '1.0' }],
                        skills: [{ id: 'coder' }],
                    });
                }
                if (path === '/message:send') {
                    sends += 1;
                    return Response.json({ task: { id: 'skill-task', contextId: 'skill-context' } });
                }
                return Response.json({
                    id: 'skill-task',
                    contextId: 'skill-context',
                    status: { state: 'TASK_STATE_COMPLETED' },
                    artifacts: [{ parts: [{ text: 'skill output' }] }],
                });
            },
        });
        const probe =
            mode === 'doctor-failure'
                ? spyOn(DoctorRunner.prototype, 'runAll').mockRejectedValue(new Error('factory doctor unavailable'))
                : undefined;
        try {
            const config = spurConfigSchema.parse({
                agent: {
                    executors: [{ name: 'writer', agent: 'claude' }],
                    fleet: {
                        enabled: true,
                        autoSynthesizeFromDoctor: true,
                        members:
                            mode === 'doctor-failure'
                                ? []
                                : [{ id: 'remote', role: 'reviewer', a2a: `http://127.0.0.1:${server.port}` }],
                    },
                },
            });
            const db = await createMigratedDb({ url: ':memory:' });
            const warnings: string[] = [];
            const service = new WorkflowAppService({
                ...makeContext(cwd, db),
                spurConfig: config,
                reloadAgentConfig: async () => config,
                warn: (message: string) => warnings.push(message),
            });
            const path = join(cwd, '.spur', 'run', 'admission.json');
            writeFileSync(
                path,
                JSON.stringify({
                    kind: 'state-machine',
                    name: 'admission',
                    version: '1',
                    initialState: 'dispatch',
                    states: [
                        {
                            id: 'dispatch',
                            onEnter: [
                                { kind: 'agent.run', options: { role: 'coder', input: 'implement', timeoutMs: 2000 } },
                            ],
                        },
                        { id: 'done' },
                    ],
                    transitions: [{ from: 'dispatch', to: 'done', guard: { kind: 'always' } }],
                    terminalStates: ['done'],
                }),
            );
            const result = await service.run(path, {
                runId: mode,
                vars: { executor: 'fleet', executorFallback: 'fail' },
            });
            expect(result.status).toBe(mode === 'doctor-failure' ? 'failed' : 'done');
            if (mode === 'doctor-failure') {
                expect(probe).toHaveBeenCalled();
                expect(warnings.join('\n')).toContain('factory doctor unavailable');
                expect(sends).toBe(0);
            } else {
                expect(cards).toBeGreaterThan(0);
                expect(sends).toBe(1);
                const resultFiles = readdirSync(join(cwd, '.spur', 'run'))
                    .map((runId) => join(cwd, '.spur', 'run', runId, 'a2a-result.md'))
                    .filter((file) => existsSync(file));
                expect(resultFiles).toHaveLength(1);
                expect(readFileSync(resultFiles[0] as string, 'utf8')).toContain('skill output');
            }
        } finally {
            probe?.mockRestore();
            server.stop(true);
        }
    });
}
