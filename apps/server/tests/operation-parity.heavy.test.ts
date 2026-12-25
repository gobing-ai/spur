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
    claimErrorApiCode,
    evaluateSpurOpDone,
    findOperation,
    loadSectionMatrix,
    OPERATION_CATALOG,
    PlanningWriteService,
    renderOperationCommand,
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
import { createTaskHandlers } from '../src/modules/task';
import { parseTaskActionJob, runTaskActionJob } from '../src/serve';
import { createSurfaceHarness, FEATURE_ID, type SurfaceHarness } from './helpers/operation-surfaces';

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
        bootConfig: () => ({ auth: { tokenEnv: 'SPUR_A2A_TOKEN' }, a2a: { enabled: true } }),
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
                expect(claimErrorApiCode(new TaskClaimError('already-claimed', 'x'))).toBe('CONFLICT');
                expect(claimErrorApiCode(new TaskClaimError('stale-claim', 'x'))).toBe('GUARD_DENIED');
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
        }
    });
});

/** One `(op, case)` run through one surface. `record` holds what the surface left in the stores. */
interface ParityRow {
    op: string;
    case: string;
    surface: string;
    /** Observed on disk, never copied from the catalog. */
    effect: string;
    refusalCode: string | null;
    record: Record<string, unknown> | null;
}

/** R2: the first difference between surfaces on one `(op, case)` fails, naming surface and field. */
function compareParityRows(rows: ParityRow[]): void {
    const bases = new Map<string, ParityRow>();
    for (const row of rows) {
        const key = `${row.op}/${row.case}`;
        const base = bases.get(key);
        if (base === undefined) {
            bases.set(key, row);
            continue;
        }
        for (const field of ['effect', 'refusalCode', 'record'] as const) {
            const [expected, actual] = [JSON.stringify(base[field]), JSON.stringify(row[field])];
            if (expected !== actual) {
                throw new Error(
                    `${key}: surface ${row.surface} differs from ${base.surface} in ${field}: ${actual} vs ${expected}`,
                );
            }
        }
    }
}

const DIRECT_SURFACES = ['cli', 'rest', 'mcp'] as const;

/** Send one transition through a real transport and return its refusal code, or null. */
async function transitionThrough(
    h: SurfaceHarness,
    noun: 'task' | 'feature',
    surface: (typeof DIRECT_SURFACES)[number],
    to: string,
): Promise<string | null> {
    const id = noun === 'task' ? WBS : FEATURE_ID;
    if (surface === 'cli') {
        const { code, stdout, stderr } = await h.cli([noun, 'update', id, to, '--json', '--json-envelope']);
        if (code === 0) return null;
        if (!stdout.trim().startsWith('{')) throw new Error(`the CLI reported no error envelope: ${stdout}${stderr}`);
        return (JSON.parse(stdout) as { error: { code: string } }).error.code;
    }
    if (surface === 'rest') {
        const { status, body } = await h.api('PATCH', `/${noun}s/${id}/status`, { toStatus: to });
        return status === 200 ? null : String((body.error as { code?: unknown } | undefined)?.code);
    }
    const { error } = await h.mcp(`sp_${noun}_transition`, { [noun === 'task' ? 'wbs' : 'id']: id, to });
    return error === undefined ? null : (/^the handler failed: ([\w-]+):/.exec(error)?.[1] ?? error);
}

/** The two surfaces that can claim a task. A claim is a leased `task.transition`, not a catalog operation. */
const CLAIM_SURFACES = ['cli', 'mcp'] as const;

/** Claim through a real transport; returns the refusal code, or null and the attempt token. */
async function claimThrough(
    h: SurfaceHarness,
    surface: (typeof CLAIM_SURFACES)[number],
): Promise<{ refusalCode: string | null; token?: string }> {
    if (surface === 'cli') {
        const { code, stdout, stderr } = await h.cli(['task', 'claim', WBS, '--json'], {
            SPUR_JSON_ENVELOPE: '1',
        });
        if (!stdout.trim().startsWith('{')) return { refusalCode: `no JSON: ${stderr.split('\n')[0]}` };
        const body = JSON.parse(stdout) as { error?: { code: string }; lease?: { attemptToken: string } };
        return code === 0
            ? { refusalCode: null, token: body.lease?.attemptToken }
            : { refusalCode: String(body.error?.code) };
    }
    const { error, result } = await h.mcp('sp_task_claim', { wbs: WBS });
    if (error !== undefined) return { refusalCode: /^the handler failed: ([\w-]+):/.exec(error)?.[1] ?? error };
    const { content } = result as { content: Array<{ text: string }> };
    return {
        refusalCode: null,
        token: (JSON.parse(content[0]?.text ?? '{}') as { attemptToken?: string }).attemptToken,
    };
}

async function collectParityRows(h: SurfaceHarness): Promise<ParityRow[]> {
    const rows: ParityRow[] = [];
    const finished = async () =>
        (await h.db.queryAll<{ n: number }>("SELECT count(*) AS n FROM coordination_runs WHERE status <> 'running'"))[0]
            ?.n ?? 0;
    const drain = async () => {
        const before = await finished();
        await h.loop('proj-coder', async () => (await finished()) > before);
    };
    const messageId = async (requestKey: string) =>
        (
            await h.db.queryAll<{ id: string }>(
                'SELECT id FROM inbox_messages WHERE request_key LIKE ? ORDER BY created_at DESC',
                requestKey,
            )
        )[0]?.id;

    // task.run: every surface has to end in the same recorded pipeline run and the same change on disk.
    const runs: Array<[surface: string, start: () => Promise<unknown>, messageKey?: string]> = [
        ['cli', () => h.cli(['workflow', 'run', 'task-pipeline', '--vars', JSON.stringify({ wbs: WBS }), '--json'])],
        [
            'rest',
            async () => {
                await h.api('POST', `/tasks/${WBS}/actions`, { action: 'run' });
                await h.runQueuedJob();
            },
        ],
        ['mcp', () => h.mcp('sp_workflow_run', { file: 'task-pipeline', vars: { wbs: WBS } })],
        [
            'a2a',
            async () => {
                const sent = await h.a2aSend({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'run' });
                expect(sent.status).toBe(200);
                await drain();
            },
            'a2a:%',
        ],
        [
            'gtd',
            async () => {
                // The planner's tick picks the tagged task and queues it; the coder then runs it.
                await h.loop('proj-planner', async () => (await messageId('fleet:task:%')) !== undefined);
                await drain();
            },
            'fleet:task:%',
        ],
    ];
    const operationIds = new Set<string>();
    for (const [surface, start, messageKey] of runs) {
        h.seed({ fleet: surface === 'gtd' });
        const outcome = await start();
        const recorded = h.operationRuns().filter((run) => run.operation.origin === surface);
        if (recorded.length !== 1) {
            throw new Error(`${surface}: ${recorded.length} recorded runs, expected 1: ${JSON.stringify(outcome)}`);
        }
        const [run] = recorded;
        const operation = run?.operation ?? {};
        // Agent-backed surfaces must use the project's configured agent (the stub), never one found on this machine.
        if (['rest', 'a2a', 'gtd'].includes(surface)) expect(h.prompts()).toHaveLength(1);
        // The queue-backed surfaces reuse the inbox message id, so the trace can join the two.
        if (messageKey !== undefined) expect(operation.operationId).toBe(await messageId(messageKey));
        operationIds.add(String(operation.operationId));
        rows.push({
            op: 'task.run',
            case: 'success',
            surface,
            effect: h.observedEffect(),
            refusalCode: null,
            record: { workflow: run?.workflow, status: run?.status, op: operation.op, target: operation.target },
        });
    }
    expect(operationIds.size).toBe(runs.length);

    // Direct transitions: one accepted move and the refusals a caller can hit.
    const transition = async (
        name: string,
        surface: (typeof DIRECT_SURFACES)[number],
        to: string,
        noun: 'task' | 'feature' = 'task',
    ) => {
        const before = (await h.events(`${noun}.transitioned`)).length;
        const refusalCode = await transitionThrough(h, noun, surface, to);
        const [event] = (await h.events(`${noun}.transitioned`)).slice(before);
        const operation = (event?.data as { operation?: Record<string, unknown> } | undefined)?.operation;
        if (event !== undefined) expect(operation?.origin).toBe(surface);
        rows.push({
            op: `${noun}.transition`,
            case: name,
            surface,
            effect: h.observedEffect(),
            refusalCode,
            record:
                event === undefined
                    ? null
                    : { from: event.from, to: event.to, op: operation?.op, target: operation?.target },
        });
    };
    for (const surface of DIRECT_SURFACES) {
        h.seed();
        await transition('success', surface, 'wip');
        h.seed({ status: 'testing' });
        await transition('done-without-verdict', surface, 'done');
        h.seed({ feature: 'backlog' });
        await transition('success', surface, 'active', 'feature');
        h.seed({ feature: 'backlog' });
        await transition('undeclared-edge', surface, 'done', 'feature');
        h.seed({ feature: 'verifying' });
        await transition('done-without-receipt', surface, 'done', 'feature');
    }
    h.seed();
    const claimed = await h.cli(['task', 'claim', WBS, '--json']);
    const token = (JSON.parse(claimed.stdout) as { lease: { attemptToken: string } }).lease.attemptToken;
    h.settle();
    for (const surface of DIRECT_SURFACES) await transition('claimed-by-another', surface, 'testing');
    // Every refusal left the claim alive: its holder can still give it back.
    expect((await h.cli(['task', 'release', WBS, '--attempt-token', token, '--json'])).code).toBe(0);

    // Claims: a ready task can be claimed and given back; an unready one stays as it was, with no claim.
    for (const surface of CLAIM_SURFACES) {
        for (const ready of [true, false]) {
            await h.db.run('DELETE FROM task_claims');
            h.seed({ ready });
            const { refusalCode, token: held } = await claimThrough(h, surface);
            const [claim] = await h.db.queryAll<{ state: string }>('SELECT state FROM task_claims');
            rows.push({
                op: 'task.claim',
                case: ready ? 'success' : 'unready',
                surface,
                effect: h.observedEffect(),
                refusalCode,
                record: { status: h.taskStatus(), claim: claim?.state ?? null },
            });
            if (held !== undefined) {
                expect((await h.cli(['task', 'release', WBS, '--attempt-token', held, '--json'])).code).toBe(0);
            }
        }
    }
    return rows;
}

describe('1687 — every surface runs the operation for real and agrees', () => {
    let first: ParityRow[] = [];

    test('every operation agrees on every surface that offers it', async () => {
        const h = await createSurfaceHarness();
        try {
            first = await collectParityRows(h);
        } finally {
            await h.close();
        }
        // Written before the comparison, so a failing run leaves its evidence too.
        const runDir = join(REPO_ROOT, '.spur', 'run');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, 'operation-parity.json'),
            `${JSON.stringify({ schemaVersion: 'operation-parity/v2', rows: first }, null, 2)}\n`,
        );
        compareParityRows(first);
        const row = (op: string, name: string) => first.find((entry) => entry.op === op && entry.case === name);
        expect(first.filter((entry) => entry.op === 'task.run').map((entry) => entry.surface)).toEqual([
            // `pipeline` is a stage inside one of these runs, not another way to start one.
            ...(findOperation('task.run')?.surfaces ?? []).filter((surface) => surface !== 'pipeline'),
        ]);
        // Agreement alone could mean every surface is wrong in the same way.
        expect(row('task.run', 'success')).toMatchObject({
            effect: findOperation('task.run')?.effect,
            record: { status: 'done', op: 'task.run', target: WBS },
        });
        expect(row('task.transition', 'success')).toMatchObject({
            effect: findOperation('task.transition')?.effect,
            refusalCode: null,
            record: { from: 'todo', to: 'wip', op: 'task.transition', target: WBS },
        });
        expect(row('task.transition', 'done-without-verdict')).toMatchObject({
            effect: 'none',
            refusalCode: 'GUARD_DENIED',
            record: null,
        });
        expect(row('feature.transition', 'success')).toMatchObject({
            effect: findOperation('feature.transition')?.effect,
            refusalCode: null,
            record: { from: 'backlog', to: 'active', op: 'feature.transition', target: FEATURE_ID },
        });
        for (const name of ['undeclared-edge', 'done-without-receipt']) {
            expect(row('feature.transition', name)).toMatchObject({
                effect: 'none',
                refusalCode: 'GUARD_DENIED',
                record: null,
            });
        }
        expect(row('task.claim', 'success')).toMatchObject({
            effect: 'corpus',
            refusalCode: null,
            record: { status: 'wip', claim: 'active' },
        });
        expect(row('task.claim', 'unready')).toMatchObject({
            effect: 'none',
            refusalCode: 'GUARD_DENIED',
            record: { status: 'todo', claim: null },
        });
        // Every operation has to be compared on every surface it claims to cover.
        const compared = (op: string, name: string) =>
            first.filter((entry) => entry.op === op && entry.case === name).map((entry) => entry.surface);
        expect(compared('feature.transition', 'success')).toEqual([...DIRECT_SURFACES]);
        expect(compared('task.claim', 'unready')).toEqual([...CLAIM_SURFACES]);
        expect(row('task.transition', 'claimed-by-another')).toMatchObject({
            effect: 'none',
            refusalCode: 'CONFLICT',
            record: null,
        });
    }, 180_000);

    test('a second run in a fresh project gives the same rows', async () => {
        const h = await createSurfaceHarness();
        try {
            expect(await collectParityRows(h)).toEqual(first);
        } finally {
            await h.close();
        }
    }, 180_000);

    test('sync and reopen hops record their operation, and the one that started them as parent', async () => {
        const h = await createSurfaceHarness();
        const parent = { operationId: 'op-parent', op: 'task.run', target: WBS, origin: 'gtd', caller: 'gtd' };
        const env = { SPUR_OPERATION: JSON.stringify(parent) };
        const last = async () =>
            ((await h.events('feature.transitioned')).at(-1)?.data as Record<string, unknown> | undefined)?.operation;
        try {
            h.seed({ status: 'wip', feature: 'backlog' });
            expect((await h.api('POST', `/features/${FEATURE_ID}/sync`, { direction: 'pull' })).status).toBe(200);
            expect(await last()).toMatchObject({ op: 'feature.transition', target: FEATURE_ID, origin: 'rest' });

            h.seed({ status: 'wip', feature: 'backlog' });
            expect((await h.cli(['feature', 'sync', FEATURE_ID, '--json'], env)).code).toBe(0);
            expect(await last()).toMatchObject({ op: 'feature.transition', parentOperationId: 'op-parent' });

            h.seed({ feature: 'verifying' });
            expect((await h.cli(['task', 'update', WBS, '--feature', FEATURE_ID, '--json'], env)).code).toBe(0);
            expect(await last()).toMatchObject({ op: 'feature.transition', parentOperationId: 'op-parent' });
            expect(await h.events('feature.transitioned')).toHaveLength(3);
        } finally {
            await h.close();
        }
    }, 60_000);

    test.each(['effect', 'refusalCode', 'record'] as const)(
        'a different %s fails, naming the surface and field',
        (field) => {
            const changed = first.map((row) =>
                row.op === 'task.run' && row.surface === 'mcp'
                    ? { ...row, [field]: field === 'record' ? {} : 'other' }
                    : row,
            );
            expect(() => compareParityRows(changed)).toThrow(
                `task.run/success: surface mcp differs from cli in ${field}`,
            );
        },
    );
});
