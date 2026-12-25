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
import { registerSystemEventTap } from '@gobing-ai/spur-app';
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
    close(): Promise<void>;
}

let tempDir: string;
let harness: Harness;

async function makeHarness(): Promise<Harness> {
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
    const ctx = {
        cwd: tempDir,
        fs: createNodeFileSystem(),
        runDir: join(tempDir, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        fleetService: () => ({
            memberAddresses: async () => [{ instanceId: MEMBER, localId: 'coder', executor: 'claude', enabled: true }],
        }),
        env: { SPUR_A2A_TOKEN: TOKEN },
        eventBus: () => ({ emit: (name: string, payload: unknown) => bus.emit(name, payload) }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        bootConfig: () => ({ auth: { tokenEnv: 'SPUR_A2A_TOKEN' }, a2a: { enabled: true } }),
    } as unknown as ServerContext;
    const app = new Hono();
    a2aModule.mount(app, ctx);
    return {
        app,
        inbox: { list: (to: string, direction: 'in') => inbox.list(to, direction) },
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
