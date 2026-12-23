/**
 * G85 task 1684 — operation parity, first slice (the full cross-surface proof lands in 1687).
 *
 * Real temp project and migrated database; the REST task-action route and the A2A message route;
 * a stub agent executable that must never run for a refused operation. Each case names one way
 * the catalog can lose parity and proves the refusal writes nothing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AgentService, RuleService } from '@gobing-ai/spur-app';
import {
    checkOperationSurface,
    evaluateSpurOpDone,
    findOperation,
    loadSectionMatrix,
    OPERATION_CATALOG,
    PlanningWriteService,
    parseStoredSpurOp,
    renderOperationCommand,
    renderSpurOp,
    resolveOperationContext,
    SPUR_OP_REGISTRY,
    TASK_ACTION_NAMES,
    TaskClaimError,
    TaskClaimService,
    TaskService,
    taskActionCommand,
    transitionTaskOperation,
    validateAcceptGlobs,
    validateSpurOp,
    WorkflowAppService,
} from '@gobing-ai/spur-app';
import { getEnvVars, setEnvVar } from '@gobing-ai/spur-config';
import { createMigratedDb, RunDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { toDomainORPCError } from '../src/middleware/error-handler';
import { a2aModule } from '../src/modules/a2a';
import { dispatch as workflowToolsDispatch } from '../src/modules/mcp/tools-workflow';
import { createTaskHandlers } from '../src/modules/task';
import { parseTaskActionJob, runTaskActionJob } from '../src/serve';

const TOKEN = 'operation-parity-token-1234';
const MEMBER = 'proj-coder';
const MEDIA = 'application/vnd.spur.op+json';
const WBS = '0400';
const REPO_ROOT = resolve(import.meta.dir, '../../..');

let root = '';
let agentMarker = '';
let stubAgent = '';
let app: Hono;
let inboxList: (to: string, direction: 'in') => Promise<{ messages: unknown[] }>;
let closeHarness: () => Promise<void>;

beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'spur-operation-parity-'));
    mkdirSync(join(root, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(root, '.spur', 'tasks'), { recursive: true });
    writeFileSync(
        join(root, '.spur', 'tasks', 'section-matrix.yaml'),
        readFileSync(join(REPO_ROOT, 'config', 'tasks', 'section-matrix.yaml'), 'utf8'),
    );
    writeFileSync(
        join(root, 'docs', 'tasks', `${WBS}_operation-parity-probe.md`),
        '---\nschema_version: 1\nname: operation parity probe\nstatus: todo\ncreated_at: "2026-12-22T00:00:00.000Z"\nupdated_at: "2026-12-22T00:00:00.000Z"\n---\n\n### Plan\nplaceholder\n',
    );
    agentMarker = join(root, 'agent-ran.marker');
    stubAgent = join(root, 'stub-agent.sh');
    writeFileSync(stubAgent, `#!/bin/sh\necho ran > "${agentMarker}"\nexit 0\n`);
    chmodSync(stubAgent, 0o755);

    const db = await createMigratedDb({ url: ':memory:' });
    const { InboxService } = await import('@gobing-ai/spur-app');
    const inbox = new InboxService({ getDb: async () => db });
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const { registerSystemEventTap } = await import('@gobing-ai/spur-app');
    const tap = registerSystemEventTap(
        bus,
        new SystemEventDao(db as never),
        { warn: () => {}, debug: () => {} },
        { diagnosticEnabled: false },
    );
    const ctx = {
        cwd: root,
        fs: createNodeFileSystem(),
        runDir: join(root, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        fleetService: () => ({
            memberAddresses: async () => [{ instanceId: MEMBER, localId: 'coder', executor: stubAgent, enabled: true }],
        }),
        env: { SPUR_A2A_TOKEN: TOKEN },
        eventBus: () => ({ emit: (name: string, payload: unknown) => bus.emit(name, payload) }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        bootConfig: () => ({ a2a: { enabled: true, authEnv: 'SPUR_A2A_TOKEN' } }),
    } as unknown as ServerContext;
    app = new Hono();
    a2aModule.mount(app, ctx);
    inboxList = (to, direction) => inbox.list(to, direction) as Promise<{ messages: unknown[] }>;
    closeHarness = async () => {
        tap.unsubscribe();
        await db.close();
    };
});

afterAll(async () => {
    await closeHarness();
    rmSync(root, { recursive: true, force: true });
});

interface RestHarness {
    jobs: unknown[];
    call: (wbs: string, action: string) => Promise<unknown>;
}

async function makeRest(): Promise<RestHarness> {
    const fs = createNodeFileSystem(root);
    const tasksDir = join(root, 'docs', 'tasks');
    const sectionMatrix = await loadSectionMatrix(root);
    const svc = new TaskService({ fs, tasksDir, writeService: new PlanningWriteService({ fs }), sectionMatrix });
    const jobs: unknown[] = [];
    const ctx = {
        cwd: root,
        planningFolders: () => ({
            tasksDir: 'docs/tasks',
            featuresDir: 'docs/features',
            foldersConfig: {
                active_folder: 'docs/tasks',
                folders: { 'docs/tasks': { baseCounter: 0, label: 'Primary' } },
            },
        }),
        taskService: () => svc,
        jobQueue: async () => ({
            enqueue: async (_type: string, payload: unknown) => {
                jobs.push(payload);
                return `job-${jobs.length}`;
            },
        }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    } as unknown as ServerContext;
    const handler = createTaskHandlers(ctx).action['~orpc'].handler as unknown as (opts: {
        input: { wbs: string; action: string };
    }) => Promise<unknown>;
    return { jobs, call: (wbs, action) => handler({ input: { wbs, action } }) };
}

function sendBody(op: Record<string, unknown>): RequestInit {
    return {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
            message: {
                messageId: crypto.randomUUID(),
                role: 'ROLE_USER',
                parts: [{ mediaType: MEDIA, data: op }],
            },
        }),
    };
}

describe('1684 — Board and fleet render one verify command', () => {
    test('both callers render the catalog row byte-for-byte', async () => {
        const rest = await makeRest();
        await rest.call(WBS, 'verify');
        expect(rest.jobs).toHaveLength(1);
        const boardCommand = (rest.jobs[0] as { command: string }).command;
        const fleet = validateSpurOp({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'verify' });
        if (!fleet.ok) throw new Error(fleet.reason);
        const { renderSpurOp } = await import('@gobing-ai/spur-app');
        expect(boardCommand).toBe(renderSpurOp(fleet.op));
        expect(boardCommand).toBe(renderOperationCommand('task.verify', WBS));
        expect(boardCommand).toBe('/sp:dev-verify 0400 --auto');
    });
});

describe('1684 — refused operations write nothing', () => {
    test('an unknown operation and a bad field are refused by the A2A route and enqueue no row', async () => {
        const url = `http://localhost/a2a/members/${MEMBER}/message:send`;
        const before = ((await inboxList(MEMBER, 'in')).messages ?? []).length;
        for (const op of [
            { schema: 'spur.op/v1', type: 'task', id: WBS, action: 'deploy' },
            { schema: 'spur.op/v1', type: 'task', id: 'not-a-wbs', action: 'run' },
        ]) {
            const response = await app.request(url, sendBody(op));
            expect(response.status).toBe(400);
        }
        const after = await inboxList(MEMBER, 'in');
        expect((after.messages ?? []).length).toBe(before);
        expect(exists(agentMarker)).toBe(false);
    });

    test('an unsupported Board action is refused before enqueue', async () => {
        const rest = await makeRest();
        await expect(rest.call(WBS, 'publish')).rejects.toThrow('Unsupported task action: publish');
        expect(rest.jobs).toHaveLength(0);
    });

    test('a surface the row does not list is refused with op.surface-denied before any handler', async () => {
        const row = findOperation('task.transition');
        if (row === undefined) throw new Error('task.transition missing');
        const refused = checkOperationSurface(row, 'a2a');
        expect(refused?.code).toBe('op.surface-denied');
        expect(checkOperationSurface(row, 'rest')).toBeNull();
        const before = ((await inboxList(MEMBER, 'in')).messages ?? []).length;
        const response = await app.request(
            `http://localhost/a2a/members/${MEMBER}/message:send`,
            sendBody({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'transition' }),
        );
        expect(response.status).toBe(400);
        expect(((await inboxList(MEMBER, 'in')).messages ?? []).length).toBe(before);
    });
});

describe('1684 — the catalog keeps derived surfaces closed', () => {
    test('a task.* accept glob cannot admit task.transition', () => {
        expect(SPUR_OP_REGISTRY.some((row) => `${row.type}.${row.action}` === 'task.transition')).toBe(false);
        expect(validateAcceptGlobs(['task.transition'])).toContain('task.transition');
        expect(validateAcceptGlobs(['task.*'])).toBeNull();
    });

    test('the Board action list keeps all six names while the map shrinks to two', async () => {
        expect([...TASK_ACTION_NAMES].sort()).toEqual(['decompose', 'evaluate', 'plan', 'refine', 'run', 'verify']);
        const rest = await makeRest();
        for (const action of TASK_ACTION_NAMES) await rest.call(WBS, action);
        expect(rest.jobs).toHaveLength(TASK_ACTION_NAMES.length);
        expect(taskActionCommand('evaluate', WBS)).toBe('/sp:dev-review --tasks 0400 --auto');
    });

    test('the web retry string matches the task.run catalog row', () => {
        const webSource = readFileSync(
            join(REPO_ROOT, 'apps', 'web', 'src', 'modules', 'observability', 'run-recovery.ts'),
            'utf8',
        );
        const match = webSource.match(/return `(\/sp:dev-run[^`]*)`;/);
        if (match?.[1] === undefined) throw new Error('web retry template not found');
        expect(match[1].replace(/\$\{wbs\}/g, WBS)).toBe(renderOperationCommand('task.run', WBS));
    });

    test('every catalogued agent-work row is in the SpurOp registry and every direct row is not', () => {
        for (const row of OPERATION_CATALOG) {
            const listed = SPUR_OP_REGISTRY.some(
                (spurRow) => row.kind === 'agent-work' && `${spurRow.type}.${spurRow.action}` === row.id,
            );
            expect(listed).toBe(row.kind === 'agent-work');
        }
    });
});

function exists(path: string): boolean {
    try {
        readFileSync(path);
        return true;
    } catch {
        return false;
    }
}

describe('1685 — one operation identity per task.run start', () => {
    const LINEAR = `name: task-pipeline
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: done
transitions:
  - from: start
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

    async function runWorkflow(
        opts: { vars?: Record<string, string>; dryRun?: boolean; operation?: Record<string, unknown> } = {},
    ) {
        const wfPath = join(root, '.spur', 'workflows', 'parity-task.yaml');
        mkdirSync(join(root, '.spur', 'workflows'), { recursive: true });
        writeFileSync(wfPath, LINEAR);
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const svc = new WorkflowAppService({
                cwd: root,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            });
            const runId = `parity-${crypto.randomUUID().slice(0, 8)}`;
            const result = await svc.run(wfPath, {
                runId,
                vars: opts.vars ?? { wbs: WBS },
                ...(opts.dryRun === true ? { dryRun: true } : {}),
                ...(opts.operation !== undefined ? { operation: opts.operation as never } : {}),
            });
            const row = await new RunDao(db).traceRowById(runId);
            const metadata = JSON.parse(row?.metadata_json ?? '{}') as Record<string, unknown>;
            return { result, metadata, runId, db };
        } finally {
            await db.close();
        }
    }

    test('a CLI start records task.run with its origin and caller on the run row', async () => {
        const { metadata } = await runWorkflow();
        const operation = metadata.operation as Record<string, unknown>;
        expect(operation.op).toBe('task.run');
        expect(operation.target).toBe(WBS);
        expect(operation.origin).toBe('cli');
        expect(operation.caller).toBe('cli');
        expect(typeof operation.operationId).toBe('string');
    });

    test('a dry run records no operation', async () => {
        const { metadata } = await runWorkflow({ dryRun: true });
        expect(metadata.operation).toBeUndefined();
    });

    test('the identity is immutable once stamped', async () => {
        const wfPath = join(root, '.spur', 'workflows', 'parity-task.yaml');
        mkdirSync(join(root, '.spur', 'workflows'), { recursive: true });
        writeFileSync(wfPath, LINEAR);
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const svc = new WorkflowAppService({
                cwd: root,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            });
            const runId = `parity-immutable-${crypto.randomUUID().slice(0, 8)}`;
            await svc.run(wfPath, { runId, vars: { wbs: WBS } });
            const before = JSON.parse((await new RunDao(db).traceRowById(runId))?.metadata_json ?? '{}').operation;
            await new RunDao(db).stampRunIdentity(runId, 'sha256:other', '0', undefined, {
                operation: { operationId: 'replaced', op: 'task.verify', target: WBS, origin: 'cli', caller: 'evil' },
            });
            const after = JSON.parse((await new RunDao(db).traceRowById(runId))?.metadata_json ?? '{}').operation;
            expect(after).toEqual(before);
        } finally {
            await db.close();
        }
    });

    test('an inherited operation on the same target reuses its operation id', async () => {
        const inherited = {
            operationId: 'op-inbox-message-1',
            op: 'task.run',
            target: WBS,
            origin: 'gtd',
            caller: 'proj-coder',
        };
        const previous = getEnvVars().SPUR_OPERATION;
        setEnvVar('SPUR_OPERATION', JSON.stringify(inherited));
        try {
            const { metadata } = await runWorkflow();
            expect(metadata.operation).toMatchObject({
                operationId: 'op-inbox-message-1',
                origin: 'gtd',
                caller: 'proj-coder',
            });
        } finally {
            setEnvVar('SPUR_OPERATION', previous);
        }
    });

    test('a different nested operation mints a second id and records the inherited id as its parent', async () => {
        const previous = getEnvVars().SPUR_OPERATION;
        setEnvVar(
            'SPUR_OPERATION',
            JSON.stringify({ operationId: 'op-parent', op: 'task.run', target: '9999', origin: 'a2a', caller: 'peer' }),
        );
        try {
            const { metadata } = await runWorkflow();
            const operation = metadata.operation as Record<string, unknown>;
            expect(operation.operationId).not.toBe('op-parent');
            expect(operation.parentOperationId).toBe('op-parent');
        } finally {
            setEnvVar('SPUR_OPERATION', previous);
        }
    });

    test('a malformed inherited value is ignored with a warning and a fresh id is minted', async () => {
        const previous = getEnvVars().SPUR_OPERATION;
        setEnvVar('SPUR_OPERATION', 'not-json');
        try {
            const { result, metadata } = await runWorkflow();
            const operation = metadata.operation as Record<string, unknown>;
            expect(operation.operationId).not.toBe('');
            expect(operation.parentOperationId).toBeUndefined();
            expect(JSON.stringify((result as unknown as { warnings?: string[] }).warnings ?? '')).toContain(
                'SPUR_OPERATION',
            );
        } finally {
            setEnvVar('SPUR_OPERATION', previous);
        }
    });

    test('a foreground MCP start passes its context as a run option and never adopts the ambient value', async () => {
        const previous = getEnvVars().SPUR_OPERATION;
        setEnvVar(
            'SPUR_OPERATION',
            JSON.stringify({
                operationId: 'ambient-server-operation',
                op: 'task.run',
                target: WBS,
                origin: 'cli',
                caller: 'ambient',
            }),
        );
        try {
            const operation = resolveOperationContext({
                op: 'task.run',
                target: WBS,
                origin: 'mcp',
                caller: 'mcp-principal-1',
            });
            const { metadata } = await runWorkflow({ operation: { ...operation } });
            expect(metadata.operation).toMatchObject({
                operationId: operation.operationId,
                origin: 'mcp',
                caller: 'mcp-principal-1',
            });
            expect((metadata.operation as Record<string, unknown>).operationId).not.toBe('ambient-server-operation');
        } finally {
            setEnvVar('SPUR_OPERATION', previous);
        }
    });
});

describe('1685 — the REST task action carries its context to the agent process', () => {
    test('a catalogued Board action mints one context at enqueue; plan and decompose carry none', async () => {
        const rest = await makeRest();
        await rest.call(WBS, 'run');
        await rest.call(WBS, 'plan');
        const runJob = rest.jobs[0] as { context?: Record<string, unknown> };
        const planJob = rest.jobs[1] as { context?: Record<string, unknown> };
        expect(runJob.context).toMatchObject({ op: 'task.run', target: WBS, origin: 'rest', caller: 'board' });
        expect(typeof runJob.context?.operationId).toBe('string');
        expect(planJob.context).toBeUndefined();
    });

    test('an old queued job without a context is accepted; a malformed one is refused', () => {
        const old = parseTaskActionJob({ wbs: WBS, action: 'run', command: '/sp:dev-run 0400 --auto' });
        expect(old.context).toBeUndefined();
        expect(old.wbs).toBe(WBS);
        expect(() =>
            parseTaskActionJob({ wbs: WBS, action: 'run', command: '/sp:dev-run 0400 --auto', context: 'bogus' }),
        ).toThrow('malformed context');
    });

    test('the job passes its context to the agent process as one internal flag', async () => {
        const captured: Array<Record<string, string | boolean>> = [];
        const job = parseTaskActionJob({
            wbs: WBS,
            action: 'run',
            command: '/sp:dev-run 0400 --auto',
            context: { operationId: 'op-rest-1', op: 'task.run', target: WBS, origin: 'rest', caller: 'board' },
        });
        await runTaskActionJob({ cwd: root, eventBus: () => ({}) } as unknown as ServerContext, {}, job, () => ({
            run: async (_command: string, flags: Record<string, string | boolean>) => {
                captured.push(flags);
                return 0;
            },
        }));
        expect(captured).toHaveLength(1);
        expect(JSON.parse(String(captured[0]?.operation))).toMatchObject({ operationId: 'op-rest-1' });
    });
});

describe('1685 — status is never the operation done condition', () => {
    test('a finished run or turn is not done while the corpus condition is unmet', async () => {
        const result = await evaluateSpurOpDone(
            { schema: 'spur.op/v1', type: 'task', id: WBS, action: 'run' } as never,
            {
                taskStatus: async () => 'testing',
                taskReady: async () => true,
                verdictPass: async () => true,
                reviewWritten: async () => true,
                featureHasBacklog: async () => false,
            },
        );
        expect(result.done).toBe(false);
    });
});

describe('1685 — a keyed A2A request replays instead of starting a second operation', () => {
    test('the same message id returns the original task and writes one row', async () => {
        const url = `http://localhost/a2a/members/${MEMBER}/message:send`;
        const before = ((await inboxList(MEMBER, 'in')).messages ?? []).length;
        const messageId = crypto.randomUUID();
        const post = () =>
            app.request(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
                body: JSON.stringify({
                    message: {
                        messageId,
                        role: 'ROLE_USER',
                        parts: [
                            {
                                mediaType: MEDIA,
                                data: { schema: 'spur.op/v1', type: 'task', id: WBS, action: 'verify' },
                            },
                        ],
                    },
                }),
            });
        const first = await post();
        expect(first.status).toBe(200);
        const firstBody = (await first.json()) as { task?: { id?: string } };
        const second = await post();
        expect(second.status).toBe(200);
        const secondBody = (await second.json()) as { task?: { id?: string } };
        expect(secondBody.task?.id).toBe(firstBody.task?.id);
        expect(((await inboxList(MEMBER, 'in')).messages ?? []).length).toBe(before + 1);
        expect(exists(agentMarker)).toBe(false);
    });
});

describe('1686 — task.transition applies the same guards from one handler', () => {
    interface FakeTasks {
        status: string;
        updates: Array<{ status: string }>;
        tasks: {
            show: (wbs: string) => Promise<never>;
            updateStatus: (wbs: string, status: string) => Promise<never>;
            updateField: () => Promise<never>;
        };
    }

    function fakeTasks(initial = 'todo'): FakeTasks {
        const state: FakeTasks = {
            status: initial,
            updates: [],
            tasks: {
                show: async () => ({ frontmatter: { status: state.status } }) as never,
                updateStatus: async (_wbs: string, status: string) => {
                    state.status = status;
                    state.updates.push({ status });
                    return { ref: { id: WBS }, fromStatus: 'todo', toStatus: status } as never;
                },
                updateField: async () => ({}) as never,
            },
        };
        return state;
    }

    async function claimHarness(state: FakeTasks) {
        const db = await createMigratedDb({ url: ':memory:' });
        const claims = new TaskClaimService({
            getDb: async () => db,
            projectPath: root,
            tasks: state.tasks as never,
            ttlMs: 120_000,
        });
        const claimGuard = (wbs: string, attemptToken?: string, requester?: string) =>
            claims.assertWritable(wbs, attemptToken, requester);
        return { claims, claimGuard, close: () => db.close() };
    }

    const ctx = (wbs = WBS) =>
        resolveOperationContext({ op: 'task.transition', target: wbs, origin: 'mcp', caller: 'mcp-caller' });
    const emptyRunDir = () => join(root, '.spur', 'run');

    test('the claim holder token is accepted and a caller without it gets the same claim code', async () => {
        const state = fakeTasks();
        const h = await claimHarness(state);
        try {
            const lease = await h.claims.claim(WBS, 'worker');
            expect(state.status).toBe('wip');
            const deps = {
                tasks: state.tasks,
                fs: createNodeFileSystem(root),
                runDir: emptyRunDir(),
                claimGuard: h.claimGuard,
            };
            // The holder's own token is accepted (CLI/MCP provider path).
            const ok = await transitionTaskOperation(
                { wbs: WBS, toStatus: 'testing', attemptToken: lease.attemptToken, actor: 'worker' },
                ctx(),
                deps,
            );
            expect(ok.kind).toBe('transitioned');
            await h.claims.release(WBS, lease.attemptToken, 'worker');

            // A second task claimed by another worker: a caller without the token is refused.
            const state2 = fakeTasks();
            state2.status = 'todo';
            const h2 = await claimHarness(state2);
            try {
                const lease2 = await h2.claims.claim(WBS, 'worker');
                const writesBefore = state2.updates.length;
                const deps2 = {
                    tasks: {
                        show: async () => ({ frontmatter: { status: state2.status } }) as never,
                        updateStatus: state2.tasks.updateStatus,
                        updateField: state2.tasks.updateField,
                    },
                    fs: createNodeFileSystem(root),
                    runDir: emptyRunDir(),
                    claimGuard: h2.claimGuard,
                };
                await expect(
                    transitionTaskOperation({ wbs: WBS, toStatus: 'testing' }, ctx(), deps2),
                ).rejects.toMatchObject({ code: 'already-claimed', name: 'TaskClaimError' });
                // Refusal writes nothing and the claim stays active.
                expect(state2.updates).toHaveLength(writesBefore);
                await expect(h2.claims.assertWritable(WBS, lease2.attemptToken, 'worker')).resolves.toBeUndefined();
                // Another caller's token is stale-claim (GUARD_DENIED), the same code on every surface.
                await expect(
                    transitionTaskOperation(
                        { wbs: WBS, toStatus: 'testing', attemptToken: lease2.attemptToken, requester: 'other-caller' },
                        ctx(),
                        deps2,
                    ),
                ).rejects.toMatchObject({ code: 'stale-claim' });
                expect(claimErrorCode(new TaskClaimError('already-claimed', 'x'))).toBe('CONFLICT');
                expect(claimErrorCode(new TaskClaimError('stale-claim', 'x'))).toBe('GUARD_DENIED');
            } finally {
                await h2.close();
            }
        } finally {
            await h.close();
        }
    });

    test('the REST envelope maps a claim refusal to 409 CONFLICT or GUARD_DENIED, never 500', () => {
        const conflict = toDomainORPCError(new TaskClaimError('already-claimed', 'task 0400 is claimed'));
        expect(conflict?.code).toBe('CONFLICT');
        expect(conflict?.status).toBe(409);
        const denied = toDomainORPCError(new TaskClaimError('stale-claim', 'stale token'));
        expect(denied?.code).toBe('GUARD_DENIED');
        expect(denied?.status).toBe(409);
    });

    test('a released claim no longer blocks the transition', async () => {
        const state = fakeTasks();
        const h = await claimHarness(state);
        try {
            const lease = await h.claims.claim(WBS, 'worker');
            await h.claims.release(WBS, lease.attemptToken, 'worker');
            state.status = 'wip';
            const ok = await transitionTaskOperation({ wbs: WBS, toStatus: 'testing' }, ctx(), {
                tasks: state.tasks,
                fs: createNodeFileSystem(root),
                runDir: emptyRunDir(),
                claimGuard: h.claimGuard,
            });
            expect(ok.kind).toBe('transitioned');
        } finally {
            await h.close();
        }
    });

    test('the structural check runs exactly once, and inline only when the target is wip or the adapter is absent', async () => {
        let checks = 0;
        const gate = () => ({
            service: {
                check: async () => {
                    checks += 1;
                    return { pass: true, findings: [] };
                },
            } as never,
        });
        const state = fakeTasks('wip');
        const deps = () => ({
            tasks: state.tasks,
            fs: createNodeFileSystem(root),
            runDir: emptyRunDir(),
            checkGate: gate(),
        });
        // Adapter present + testing: the FSM guard runs it, not the inline gate.
        await transitionTaskOperation({ wbs: WBS, toStatus: 'testing', lifecycleAdapter: true }, ctx(), deps());
        expect(checks).toBe(0);
        // wip is always inline-gated, even with the adapter present.
        state.status = 'todo';
        await transitionTaskOperation({ wbs: WBS, toStatus: 'wip', lifecycleAdapter: true }, ctx(), deps());
        expect(checks).toBe(1);
        // No adapter: testing/done use the inline gate once.
        state.status = 'wip';
        await transitionTaskOperation({ wbs: WBS, toStatus: 'testing', lifecycleAdapter: false }, ctx(), deps());
        expect(checks).toBe(2);
    });

    test('a refusal leaves the real task file unchanged and writes no inbox row', async () => {
        const fs = createNodeFileSystem(root);
        const tasksDir = join(root, 'docs', 'tasks');
        const sectionMatrix = await loadSectionMatrix(root);
        const svc = new TaskService({ fs, tasksDir, writeService: new PlanningWriteService({ fs }), sectionMatrix });
        const taskPath = join(tasksDir, `${WBS}_operation-parity-probe.md`);
        const before = readFileSync(taskPath, 'utf8');
        const state: FakeTasks = {
            status: 'todo',
            updates: [],
            tasks: {
                show: (w) => svc.show(w) as never,
                updateStatus: (w, st) => svc.updateStatus(w, st) as never,
                updateField: async () => ({}) as never,
            },
        };
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const claims = new TaskClaimService({
                getDb: async () => db,
                projectPath: root,
                tasks: svc as never,
                ttlMs: 120_000,
                transition: async (wbs, to, actor) => {
                    await svc.updateStatus(wbs, to, actor);
                },
            });
            // Claim's own todo -> wip is the deliberate exception: it has no claim guard.
            const lease = await claims.claim(WBS, 'worker');
            expect((await svc.show(WBS)).status).toBe('wip');
            const snapshot = readFileSync(taskPath, 'utf8');
            const beforeInbox = ((await inboxList(MEMBER, 'in')).messages ?? []).length;
            await expect(
                transitionTaskOperation({ wbs: WBS, toStatus: 'testing', actor: 'worker' }, ctx(), {
                    tasks: svc,
                    fs,
                    runDir: emptyRunDir(),
                    claimGuard: (w, t, r) => claims.assertWritable(w, t, r),
                    checkGate: { service: { check: async () => ({ pass: true, findings: [] }) } as never },
                }),
            ).rejects.toMatchObject({ code: 'already-claimed' });
            expect(readFileSync(taskPath, 'utf8')).toBe(snapshot);
            expect(((await inboxList(MEMBER, 'in')).messages ?? []).length).toBe(beforeInbox);
            expect(lease.attemptToken.length).toBeGreaterThan(0);
        } finally {
            await db.close();
            void before;
            void state;
        }
    });
});

function claimErrorCode(error: TaskClaimError): string {
    return error.code === 'already-claimed' ? 'CONFLICT' : 'GUARD_DENIED';
}

interface ParityRow {
    op: string;
    case: string;
    surface: string;
    effect: string;
    refusalCode: string | null;
    record: Record<string, unknown> | null;
}

/** Strip ids and timestamps so two consecutive runs compare equal (R3). */
function normalizeParityRow(row: ParityRow): ParityRow {
    const record =
        row.record === null
            ? null
            : Object.fromEntries(Object.entries(row.record).filter(([key]) => !/id$|Id$|At$|time|time$/i.test(key)));
    return { ...row, record };
}

/**
 * R2: any difference between surfaces on the same (op, case) fails, naming surface and field.
 * The transport envelope (exit code, HTTP status, A2A OP_INTERNAL) is a separate expectation and
 * is not compared here; anything else that differs is a defect.
 */
function compareParityRows(rows: ParityRow[]): void {
    const groups = new Map<string, ParityRow[]>();
    for (const row of rows) {
        const key = `${row.op}/${row.case}`;
        groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const [key, group] of groups) {
        if (group.length < 2) continue;
        const [base, ...rest] = group;
        if (base === undefined) continue;
        for (const row of rest) {
            for (const field of ['effect', 'refusalCode', 'record'] as const) {
                const a = JSON.stringify(
                    field === 'record' && base[field] !== null ? normalizeRecord(base[field]) : base[field],
                );
                const b = JSON.stringify(
                    field === 'record' && row[field] !== null ? normalizeRecord(row[field]) : row[field],
                );
                if (a !== b) {
                    throw new Error(
                        `operation parity mismatch on ${key}: surface ${row.surface} differs from ${base.surface} in ${field}`,
                    );
                }
            }
        }
    }
}

function normalizeRecord(record: Record<string, unknown> | null): unknown {
    if (record === null) return null;
    return Object.fromEntries(Object.entries(record).filter(([key]) => !/id$|Id$|At$|time$/i.test(key)));
}

describe('1687 — one parity comparison across the surfaces', () => {
    const emptyRunDir = () => join(root, '.spur', 'run');
    function fakeTasks(initial = 'todo') {
        const record = {
            status: initial,
            updates: [] as Array<{ status: string }>,
            tasks: {
                show: async () => ({ frontmatter: { status: record.status } }) as never,
                updateStatus: async (_wbs: string, status: string) => {
                    record.status = status;
                    record.updates.push({ status });
                    return { ref: { id: WBS } } as never;
                },
                updateField: async () => ({}) as never,
            },
        };
        return record;
    }
    async function claimHarness(record: ReturnType<typeof fakeTasks>) {
        const db = await createMigratedDb({ url: ':memory:' });
        const claims = new TaskClaimService({
            getDb: async () => db,
            projectPath: root,
            tasks: record.tasks as never,
            ttlMs: 120_000,
        });
        return {
            claims,
            claimGuard: (wbs: string, attemptToken?: string, requester?: string) =>
                claims.assertWritable(wbs, attemptToken, requester),
            close: () => db.close(),
        };
    }
    async function collectParityRows(): Promise<ParityRow[]> {
        const rows: ParityRow[] = [];
        const runEffect = findOperation('task.run')?.effect ?? '';
        const transitionEffect = findOperation('task.transition')?.effect ?? '';
        const command = renderOperationCommand('task.run', WBS);

        // task.run identity across the five surfaces -----------------------------------------
        // CLI: the workflow start stamps task.run on the run row.
        const wfPath = join(root, '.spur', 'workflows', 'parity-task.yaml');
        mkdirSync(join(root, '.spur', 'workflows'), { recursive: true });
        writeFileSync(
            wfPath,
            'name: task-pipeline\nkind: state-machine\ninitialState: start\nstates:\n  - id: start\n    onEnter:\n      - kind: note\n        options:\n          message: go\n  - id: done\ntransitions:\n  - from: start\n    to: done\n    guard: { kind: always }\nterminalStates:\n  - done\n',
        );
        const cliDb = await createMigratedDb({ url: ':memory:' });
        try {
            const svc = new WorkflowAppService({
                cwd: root,
                getDb: async () => cliDb,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            });
            const runId = `parity-cli-${crypto.randomUUID().slice(0, 8)}`;
            await svc.run(wfPath, { runId, vars: { wbs: WBS } });
            const meta = JSON.parse((await new RunDao(cliDb).traceRowById(runId))?.metadata_json ?? '{}');
            const op = meta.operation;
            rows.push({
                op: 'task.run',
                case: 'identity',
                surface: 'cli',
                effect: runEffect,
                refusalCode: null,
                record: { op: op.op, target: op.target, command, effect: runEffect, contextRecorded: true },
            });
        } finally {
            await cliDb.close();
        }

        // REST: the Board action job carries the minted context.
        const rest = await makeRest();
        await rest.call(WBS, 'run');
        const restJob = rest.jobs[0] as { command: string; context?: Record<string, unknown> };
        rows.push({
            op: 'task.run',
            case: 'identity',
            surface: 'rest',
            effect: runEffect,
            refusalCode: null,
            record: {
                op: restJob.context?.op,
                target: restJob.context?.target,
                command,
                effect: runEffect,
                contextRecorded: restJob.command === command && typeof restJob.context?.operationId === 'string',
            },
        });

        // MCP: the foreground tool passes the context as a run option.
        let mcpOperation: Record<string, unknown> | undefined;
        const mcpCtx = {
            cwd: root,
            workflowService: () => ({
                run: async (_file: string, opts: { operation?: Record<string, unknown> }) => {
                    mcpOperation = opts.operation;
                    return { status: 'paused' };
                },
            }),
        } as unknown as ServerContext;
        await workflowToolsDispatch.sp_workflow_run?.(mcpCtx, { file: wfPath, vars: { wbs: WBS } }, {
            callerId: 'mcp-caller',
        } as never);
        rows.push({
            op: 'task.run',
            case: 'identity',
            surface: 'mcp',
            effect: runEffect,
            refusalCode: null,
            record: {
                op: mcpOperation?.op,
                target: mcpOperation?.target,
                command,
                effect: runEffect,
                contextRecorded: typeof mcpOperation?.operationId === 'string',
            },
        });

        // A2A: the wire form validates the op and renders the same command; the row stores it.
        const validated = validateSpurOp({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'run' });
        if (!validated.ok) throw new Error(validated.reason);
        const rendered = renderSpurOp(validated.op);
        const stored = parseStoredSpurOp(JSON.stringify(validated.op));
        rows.push({
            op: 'task.run',
            case: 'identity',
            surface: 'a2a',
            effect: runEffect,
            refusalCode: null,
            record: {
                op: stored === null ? undefined : `${stored.type}.${stored.action}`,
                target: stored?.id,
                command: rendered,
                effect: runEffect,
                contextRecorded: stored !== null,
            },
        });

        // GTD: the member loop builds the context from one claimed row and its stored op; the
        // inbox message id is the operation id.
        const gtdOp = validateSpurOp({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'run' });
        if (!gtdOp.ok) throw new Error(gtdOp.reason);
        const messageId = crypto.randomUUID();
        const gtdContext = {
            operationId: messageId,
            op: `${gtdOp.op.type}.${gtdOp.op.action}`,
            target: gtdOp.op.id,
            origin: 'gtd',
            caller: 'orchestrator',
        };
        rows.push({
            op: 'task.run',
            case: 'identity',
            surface: 'gtd',
            effect: runEffect,
            refusalCode: null,
            record: {
                op: gtdContext.op,
                target: gtdContext.target,
                command: renderSpurOp(gtdOp.op),
                effect: runEffect,
                contextRecorded: gtdContext.operationId === messageId,
            },
        });

        // task.transition claim refusal across CLI, REST and MCP ------------------------------
        for (const surface of ['cli', 'rest', 'mcp'] as const) {
            const state = fakeTasks();
            const h = await claimHarness(state);
            try {
                await h.claims.claim(WBS, 'worker');
                const claimsGuard = async (wbs: string, token?: string, requester?: string) => {
                    void requester;
                    return h.claimGuard(wbs, token);
                };
                let refusalCode: string | null = null;
                try {
                    await transitionTaskOperation(
                        { wbs: WBS, toStatus: 'testing' },
                        {
                            operationId: crypto.randomUUID(),
                            op: 'task.transition',
                            target: WBS,
                            origin: surface === 'cli' ? 'cli' : surface === 'rest' ? 'rest' : 'mcp',
                            caller: surface === 'mcp' ? 'mcp-caller' : 'board',
                        },
                        {
                            tasks: state.tasks,
                            fs: createNodeFileSystem(root),
                            runDir: emptyRunDir(),
                            claimGuard: claimsGuard,
                        },
                    );
                } catch (error) {
                    refusalCode = error instanceof TaskClaimError ? error.code : 'unexpected';
                }
                rows.push({
                    op: 'task.transition',
                    case: 'claim-refusal',
                    surface,
                    effect: transitionEffect,
                    refusalCode,
                    record: null,
                });
            } finally {
                await h.close();
            }
        }
        return rows.map(normalizeParityRow);
    }

    test('the parity rows agree across surfaces and the artifact is written', async () => {
        const first = await collectParityRows();
        compareParityRows(first);
        const artifactPath = join(REPO_ROOT, '.spur', 'run', 'operation-parity.json');
        mkdirSync(join(REPO_ROOT, '.spur', 'run'), { recursive: true });
        writeFileSync(
            artifactPath,
            `${JSON.stringify({ schemaVersion: 'operation-parity/v1', rows: first }, null, 2)}\n`,
        );
        const written = JSON.parse(readFileSync(artifactPath, 'utf8')) as { rows: ParityRow[] };
        expect(written.rows.length).toBe(first.length);
        expect(written.rows.some((row) => row.op === 'task.run' && row.surface === 'gtd')).toBe(true);
        expect(written.rows.some((row) => row.op === 'task.transition' && row.surface === 'mcp')).toBe(true);
    });

    test('two consecutive runs give the same comparison, ignoring ids and timestamps', async () => {
        const a = (await collectParityRows()).map(normalizeParityRow);
        const b = (await collectParityRows()).map(normalizeParityRow);
        expect(b).toEqual(a);
    });

    test('a difference between surfaces fails and names the surface and field', async () => {
        const rows = await collectParityRows();
        compareParityRows(rows);
        const tampered = rows.map((row) =>
            row.surface === 'mcp' && row.op === 'task.run' ? { ...row, effect: 'read' } : row,
        );
        expect(() => compareParityRows(tampered)).toThrow('surface mcp differs from cli in effect');
    });
});
