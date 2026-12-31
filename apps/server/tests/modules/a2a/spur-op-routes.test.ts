/**
 * G84 task 1580 — a SpurOp travels as a typed A2A data part (AC1/AC2/AC3).
 *
 * The failure modes come first (task Plan step 1): an unregistered pair, an undeclared flag, a
 * pipeline-internal row dispatchable over the wire, a reused message id whose op changed, a text-only
 * send that should be unchanged, and a body that must be the registry rendering rather than the
 * sender's text.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorizeManagedAccess, issueCaller, registerSystemEventTap } from '@gobing-ai/spur-app';
import { removeEnvVar, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import { SystemEventDao } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import { a2aModule } from '../../../src/modules/a2a';

const TOKEN = 'test-token-value-1234';
const MEMBER = 'proj-coder';
const MEDIA = 'application/vnd.spur.op+json';

interface Harness {
    app: Hono;
    inbox: { list(to: string, direction: 'in'): Promise<{ messages: Array<{ body: string; op: string | null }> }> };
    logs: string[];
    close(): Promise<void>;
}

let tempDir: string;
let harness: Harness;

async function makeHarness(
    options: {
        policyRef?: string;
        policy?: Record<string, unknown>;
        hiddenMember?: string;
        extraMembers?: readonly string[];
        pullMember?: string;
    } = {},
): Promise<Harness> {
    const { createMigratedDb } = await import('@gobing-ai/spur-domain');
    const { InboxService } = await import('@gobing-ai/spur-app');
    const db = await createMigratedDb({ url: ':memory:' });
    const inbox = new InboxService({ getDb: async () => db });
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const tap = registerSystemEventTap(
        bus,
        new SystemEventDao(db as never),
        { warn: () => {}, debug: () => {} },
        {
            diagnosticEnabled: false,
        },
    );
    const logs: string[] = [];
    const members = [
        {
            instanceId: MEMBER,
            localId: 'coder',
            executor: 'claude',
            enabled: true,
            ...(options.policyRef === undefined ? {} : { policyRef: options.policyRef }),
        },
        ...(options.extraMembers ?? []).map((instanceId, index) => ({
            instanceId,
            localId: `extra-${index}`,
            executor: 'claude',
            enabled: true,
            ...(options.policyRef === undefined ? {} : { policyRef: options.policyRef }),
        })),
        ...(options.pullMember === undefined
            ? []
            : [
                  {
                      instanceId: options.pullMember,
                      localId: 'kirin',
                      executor: '',
                      enabled: true,
                      remote: true,
                      pull: true,
                      ...(options.policyRef === undefined ? {} : { policyRef: options.policyRef }),
                  },
              ]),
        ...(options.hiddenMember === undefined
            ? []
            : [
                  {
                      instanceId: options.hiddenMember,
                      localId: 'secret',
                      executor: 'claude',
                      enabled: true,
                      ...(options.policyRef === undefined ? {} : { policyRef: options.policyRef }),
                  },
              ]),
    ];
    const ctx = {
        cwd: tempDir,
        fs: createNodeFileSystem(),
        ...(options.policy === undefined
            ? {}
            : {
                  reloadAgentConfig: async () =>
                      spurConfigSchema.parse({
                          agent: {
                              fleet: {
                                  enabled: true,
                                  members: [{ id: 'coder', role: 'coder' }],
                                  policies: { [options.policyRef ?? 'p1']: options.policy },
                              },
                          },
                      }),
              }),
        runDir: join(tempDir, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        fleetService: () => ({ memberAddresses: async () => members }),
        env: { SPUR_A2A_TOKEN: TOKEN },
        eventBus: () => ({ emit: (name: string, payload: unknown) => bus.emit(name, payload) }),
        logger: {
            debug: () => {},
            info: (message: string) => logs.push(String(message)),
            warn: () => {},
            error: () => {},
        },
        bootConfig: () => ({ auth: { tokenEnv: 'SPUR_A2A_TOKEN' }, a2a: { enabled: true } }),
    } as unknown as ServerContext;
    const app = new Hono();
    a2aModule.mount(app, ctx);
    return {
        app,
        inbox: { list: (to: string, direction: 'in') => inbox.list(to, direction) },
        logs,
        close: async () => {
            tap.unsubscribe();
            await db.close();
        },
    };
}

function sendUrl(): string {
    return `http://localhost/a2a/members/${MEMBER}/message:send`;
}

function taskUrl(id: string): string {
    return `http://localhost/a2a/members/${MEMBER}/tasks/${id}`;
}

function op(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { schema: 'spur.op/v1', type: 'task', id: '1234', action: 'run', ...overrides };
}

async function post(messageId: string, parts: unknown[], extra: Record<string, unknown> = {}): Promise<Response> {
    const message = { messageId, role: 'ROLE_USER', parts, ...extra };
    return harness.app.request(sendUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ message }),
    });
}

function opPart(data: Record<string, unknown>): Record<string, unknown> {
    return { data, mediaType: MEDIA };
}

beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'spur-a2a-op-'));
    harness = await makeHarness();
});

afterEach(async () => {
    await harness.close();
    rmSync(tempDir, { recursive: true, force: true });
});

describe('1580 — a SpurOp is accepted, rendered and projected (AC1, AC3)', () => {
    test('a registered op is enqueued with the registry-rendered body and echoed as a data part', async () => {
        // A corpus row: a `code` row is refused for an unfenced member (1581 R5, AC5), and this
        // suite pins the accept/render/projection path rather than the mutation guard.
        const res = await post('m-op-1', [{ text: 'please run this' }, opPart(op({ action: 'review' }))]);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            task: { id: string; history: Array<{ parts: Array<Record<string, unknown>> }>; metadata?: unknown };
        };
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(1);
        // The sender's text is display only: execution reads the row's rendering.
        expect(messages[0]?.body).toBe('/sp:dev-review --tasks 1234 --auto');
        expect(JSON.parse(messages[0]?.op ?? 'null')).toMatchObject({ schema: 'spur.op/v1', id: '1234' });
        // The projection is persisted truth, not just the send answer: a later read repeats it.
        const read = await harness.app.request(taskUrl(body.task.id), {
            headers: { Authorization: `Bearer ${TOKEN}` },
        });
        expect(read.status).toBe(200);
        const task = (await read.json()) as {
            history: Array<{ parts: Array<Record<string, unknown>> }>;
            metadata?: unknown;
        };
        const parts = task.history[0]?.parts ?? [];
        expect(
            parts.some((part) => part.mediaType === MEDIA && (part.data as { type?: string })?.type === 'task'),
        ).toBe(true);
        expect(task.metadata).toMatchObject({ op: { type: 'task', id: '1234', action: 'review' } });
    });

    test('a text part is optional beside a valid op', async () => {
        const res = await post('m-op-notext', [opPart(op({ action: 'verify' }))]);
        expect(res.status).toBe(200);
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages[0]?.body).toBe('/sp:dev-verify 1234 --auto');
    });

    test('a code row is refused for an unfenced member (1581 R5)', async () => {
        // The wire is cross-machine: a code-shaped row needs a fenced tree, so task.run is refused
        // here and its byte-exact rendering is pinned by the spur-op unit suite instead.
        const res = await post('m-op-code', [opPart(op({ action: 'run' }))]);
        expect(res.status).toBe(400);
        expect((await harness.inbox.list(MEMBER, 'in')).messages).toHaveLength(0);
    });
});

describe('1580 — refusals write nothing (AC2)', () => {
    test('an unregistered pair is refused with 400 and enqueues nothing', async () => {
        const res = await post('m-op-unknown', [opPart(op({ action: 'deploy' }))]);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { message: string } };
        expect(body.error.message).toContain('op.unregistered');
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(0);
    });

    test('an undeclared flag is refused with 400 and enqueues nothing', async () => {
        const res = await post('m-op-flag', [opPart(op({ payload: { flags: { force: true } } }))]);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { message: string } };
        expect(body.error.message).toContain('op.invalid');
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(0);
    });

    test('a pipeline-internal row is refused over HTTP even when registered', async () => {
        const res = await post('m-op-stage', [
            opPart({ schema: 'spur.op/v1', type: 'stage', id: 's1', action: 'run' }),
        ]);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { details: Array<{ reason: string }> } };
        expect(body.error.details[0]?.reason).toBe('OP_INTERNAL');
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(0);
    });

    test('a reused message id with a different op is a conflict, not a silent dedupe', async () => {
        expect((await post('m-op-replay', [opPart(op({ action: 'review' }))])).status).toBe(200);
        const res = await post('m-op-replay', [opPart(op({ action: 'verify' }))]);
        expect(res.status).toBe(409);
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(1);
    });

    test('an op beside a task continuation answer is refused, not silently ignored', async () => {
        // A continuation resumes existing work; a typed op names new work.
        const res = await post('m-op-continue', [opPart(op({ action: 'verify' }))], {
            taskId: 'unknown-task',
            contextId: 'ctx',
        });
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { message: string } };
        expect(body.error.message).toContain('continuation');
    });

    test('a malformed op envelope is refused rather than coerced', async () => {
        const res = await post('m-op-malformed', [opPart({ schema: 'spur.op/v1', type: 'task', action: 'run' })]);
        expect(res.status).toBe(400);
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages).toHaveLength(0);
    });
});

describe('1580 — text-only sends are unchanged (R5)', () => {
    test('a text message still enqueues its own body and carries no op', async () => {
        const res = await post('m-text', [{ text: 'deploy the docs site' }]);
        expect(res.status).toBe(200);
        const { messages } = await harness.inbox.list(MEMBER, 'in');
        expect(messages[0]?.body).toBe('deploy the docs site');
        expect(messages[0]?.op).toBeNull();
        const body = (await res.json()) as { task: { history: Array<{ parts: Array<Record<string, unknown>> }> } };
        expect(body.task.history[0]?.parts).toEqual([{ text: 'deploy the docs site' }]);
    });

    test('a message with neither text nor op is still INVALID_ARGUMENT', async () => {
        const res = await post('m-empty', []);
        expect(res.status).toBe(400);
    });
});

describe('G95 1750 — managed sender, destination and delegation policy (R1, R2)', () => {
    const CALLERS = () => join(tempDir, 'callers.json');
    const scoped = (callerId: string) => issueCaller({ callerId, scopes: ['a2a:send'], registryPath: CALLERS() }).token;

    async function postAs(
        app: Hono,
        member: string,
        token: string,
        message: Record<string, unknown>,
    ): Promise<Response> {
        return app.request(`http://localhost/a2a/members/${member}/message:send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ message }),
        });
    }

    const POLICY = {
        callers: ['caller-1'],
        destinations: [MEMBER, 'proj-chief'],
        intents: ['request'],
        operations: ['task.review', 'text.request'],
        approvedOperations: ['task.verify'],
        artifacts: [],
        maxDepth: 1,
    };

    async function managedHarness(): Promise<Harness> {
        await harness.close();
        harness = await makeHarness({
            policyRef: 'p1',
            policy: POLICY,
            hiddenMember: 'proj-secret',
            extraMembers: ['proj-chief'],
        });
        return harness;
    }

    test('R1: forged identities and unauthorized destinations create no assignment and leak no member', async () => {
        setEnvVar('SPUR_CALLERS_FILE', CALLERS());
        try {
            const h = await managedHarness();
            const allowed = scoped('caller-1');
            const stranger = scoped('caller-2');

            // Allowed control: an authorized caller reaches its own chief.
            const ok = await postAs(h.app, MEMBER, allowed, {
                messageId: 'm-ok',
                role: 'ROLE_USER',
                parts: [{ text: 'hello' }],
            });
            expect(ok.status).toBe(200);
            expect((await h.inbox.list(MEMBER, 'in')).messages).toHaveLength(1);
            const { task } = (await ok.json()) as { task: { id: string } };
            const url = `http://localhost/a2a/members/${MEMBER}/tasks/${task.id}`;
            expect((await h.app.request(url, { headers: { Authorization: `Bearer ${allowed}` } })).status).toBe(200);
            const headers = { Authorization: `Bearer ${stranger}` };
            expect((await h.app.request(url, { headers })).status).toBe(404);
            expect((await h.app.request(`${url}:cancel`, { method: 'POST', headers })).status).toBe(404);

            // A caller outside the policy creates no assignment and records an audit row.
            const strangerRes = await postAs(h.app, MEMBER, stranger, {
                messageId: 'm-stranger',
                role: 'ROLE_USER',
                parts: [{ text: 'hi' }],
            });
            expect(((await strangerRes.json()) as { task: unknown }).task).toBeNull();

            // Cross-destination: the hidden member is refused without naming it or the chief.
            const denied = await postAs(h.app, 'proj-secret', allowed, {
                messageId: 'm-cross',
                role: 'ROLE_USER',
                parts: [{ text: 'read' }],
            });
            const deniedBody = await denied.text();
            expect(deniedBody).not.toContain('proj-coder');
            expect((JSON.parse(deniedBody) as { task: unknown }).task).toBeNull();
            expect((await h.inbox.list('proj-secret', 'in')).messages).toHaveLength(0);
            expect((await h.inbox.list(MEMBER, 'in')).messages).toHaveLength(1);

            // Typed operations are policy-checked; free text never grants typed authority.
            const typedDenied = await postAs(h.app, MEMBER, allowed, {
                messageId: 'm-typed',
                role: 'ROLE_USER',
                parts: [
                    { data: { schema: 'spur.op/v1', type: 'task', id: '1234', action: 'verify' }, mediaType: MEDIA },
                ],
            });
            expect(((await typedDenied.json()) as { task: unknown }).task).toBeNull();
            expect((await h.inbox.list(MEMBER, 'in')).messages).toHaveLength(1);
            expect(h.logs.some((line) => line.includes('reason=destination-denied'))).toBe(true);
            expect(h.logs.some((line) => line.includes('reason=missing-principal'))).toBe(true);
            expect(h.logs.some((line) => line.includes('reason=operation-denied'))).toBe(true);
        } finally {
            removeEnvVar('SPUR_CALLERS_FILE');
        }
    });

    test('R2: delegation limits, approval fencing and child-hop restrictions', async () => {
        setEnvVar('SPUR_CALLERS_FILE', CALLERS());
        try {
            const h = await managedHarness();
            const allowed = scoped('caller-1');
            const first = await postAs(h.app, MEMBER, allowed, {
                messageId: 'm-root',
                role: 'ROLE_USER',
                parts: [{ text: 'root work' }],
            });
            const root = (await first.json()) as { task: { id: string; contextId: string } };
            const child = await postAs(h.app, MEMBER, allowed, {
                messageId: 'm-child',
                role: 'ROLE_USER',
                parts: [{ text: 'child work' }],
                contextId: root.task.contextId,
                parentAssignmentId: root.task.id,
            });
            expect(child.status).toBe(200);
            const childTask = (await child.json()) as { task: { id: string } };
            // A grandchild repeats the member, which the policy rejects before any write.
            const grandchild = await postAs(h.app, MEMBER, allowed, {
                messageId: 'm-grandchild',
                role: 'ROLE_USER',
                parts: [{ text: 'another hop' }],
                contextId: root.task.contextId,
                parentAssignmentId: childTask.task.id,
            });
            expect(((await grandchild.json()) as { task: unknown }).task).toBeNull();
            expect((await h.inbox.list(MEMBER, 'in')).messages).toHaveLength(2);
            expect(h.logs.some((line) => line.includes('reason=delegation-cycle'))).toBe(true);

            // Pure guard cases: delegation chain, depth boundary and approval fencing.
            const policy = {
                callers: ['caller-1'],
                destinations: [MEMBER],
                intents: ['request' as const],
                operations: ['task.verify'],
                approvedOperations: ['task.verify'],
                artifacts: [] as Array<'read' | 'write'>,
                maxDepth: 1,
            };
            const base = {
                principal: 'caller-1',
                claimedSender: 'caller-1',
                destination: MEMBER,
                intent: 'request' as const,
                policyRef: 'p1',
                policy,
            };
            expect(
                authorizeManagedAccess({
                    ...base,
                    parents: [{ assignmentId: 'a1', member: 'proj-other', requester: 'caller-9' }],
                }),
            ).toMatchObject({ allowed: false, reason: 'delegation-not-granted' });
            expect(
                authorizeManagedAccess({
                    ...base,
                    parents: [
                        { assignmentId: 'a1', member: 'proj-a', requester: 'caller-1' },
                        { assignmentId: 'a2', member: 'proj-b', requester: 'caller-1' },
                    ],
                }),
            ).toMatchObject({ allowed: false, reason: 'delegation-depth' });
            expect(
                authorizeManagedAccess({
                    ...base,
                    parents: [
                        { assignmentId: 'a1', member: MEMBER, requester: 'caller-1' },
                        { assignmentId: 'a2', member: MEMBER, requester: 'caller-1' },
                    ],
                }),
            ).toMatchObject({ allowed: false, reason: 'delegation-cycle' });
            expect(authorizeManagedAccess({ ...base, operation: 'task.verify' })).toMatchObject({
                allowed: false,
                reason: 'approval-required',
            });
            expect(authorizeManagedAccess({ ...base, operation: 'task.verify', approved: true })).toEqual({
                allowed: true,
            });
        } finally {
            removeEnvVar('SPUR_CALLERS_FILE');
        }
    });

    // Failure modes: prose reaches a leader that may only take typed work; a wildcard grants more
    // than its author meant; a pull coder is refused although its policy names the operation; a
    // pull member without that exact grant takes code; publication is queued with no decision.
    const PULL = 'proj-kirin';
    const op = (action: string) => ({
        data: { schema: 'spur.op/v1', type: 'task', id: '1234', action },
        mediaType: MEDIA,
    });

    let token: string | undefined;
    beforeEach(() => {
        token = undefined;
    });

    async function sendUnder(operations: string[] | null, parts: unknown[]): Promise<{ status: number; rows: number }> {
        setEnvVar('SPUR_CALLERS_FILE', CALLERS());
        try {
            await harness.close();
            harness = await makeHarness({
                pullMember: PULL,
                ...(operations === null
                    ? {}
                    : {
                          policyRef: 'p1',
                          policy: { ...POLICY, destinations: [PULL], operations, approvedOperations: [] },
                      }),
            });
            token ??= scoped('caller-1');
            const res = await postAs(harness.app, PULL, token, {
                messageId: 'm-1',
                role: 'ROLE_USER',
                parts,
            });
            return { status: res.status, rows: (await harness.inbox.list(PULL, 'in')).messages.length };
        } finally {
            removeEnvVar('SPUR_CALLERS_FILE');
        }
    }

    test('a plain-text request needs the exact text.request grant', async () => {
        const text = [{ text: 'implement and commit this' }];
        for (const operations of [[], ['task.review'], ['*'], ['text.*']]) {
            expect(await sendUnder(operations, text)).toEqual({ status: 200, rows: 0 });
        }
        expect(await sendUnder(['text.request'], text)).toEqual({ status: 200, rows: 1 });
        expect(await sendUnder(null, text)).toEqual({ status: 200, rows: 1 });
    });

    test('a pull member takes code work only when its policy names the operation', async () => {
        for (const operations of [null, [], ['*'], ['task.*'], ['task.review']]) {
            expect(await sendUnder(operations, [op('run')])).toEqual({ status: 400, rows: 0 });
        }
        expect(await sendUnder(['task.run'], [op('run')])).toEqual({ status: 200, rows: 1 });
    });

    test('publication is typed and never queued without an approved decision', async () => {
        for (const operations of [null, [], ['*'], ['task.publish']]) {
            expect(await sendUnder(operations, [op('publish')])).toEqual({ status: 200, rows: 0 });
        }
    });
});
