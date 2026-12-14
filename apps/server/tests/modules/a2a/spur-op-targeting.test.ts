/**
 * G84 task 1581 — a receiver enforces its `accepts` allowlist and advertises it (AC4/AC5).
 *
 * The failure modes come first: a member that does not accept the row must refuse rather than
 * accept the work silently, a card must not advertise a skill the member would refuse, and a code
 * row must not reach an unfenced member over the wire.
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
const MEDIA = 'application/vnd.spur.op+json';
/** Accepts read-only corpus work only. */
const VERIFY_ONLY = 'proj-alpha';
/** Accepts every task row. */
const ALL_TASKS = 'proj-beta';

interface Harness {
    app: Hono;
    inbox: { list(to: string, direction: 'in'): Promise<{ messages: unknown[] }> };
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
            memberAddresses: async () => [
                {
                    instanceId: VERIFY_ONLY,
                    localId: 'alpha',
                    executor: 'claude',
                    enabled: true,
                    accepts: ['task.verify'],
                },
                { instanceId: ALL_TASKS, localId: 'beta', executor: 'claude', enabled: true, accepts: ['task.*'] },
                {
                    instanceId: 'proj-gamma',
                    localId: 'gamma',
                    executor: 'claude',
                    enabled: true,
                    // A peer on another machine, addressed through its existing card field.
                    a2a: 'https://peer.example/a2a/members/proj-gamma',
                },
            ],
        }),
        env: { SPUR_A2A_TOKEN: TOKEN },
        eventBus: () => ({ emit: (name: string, payload: unknown) => bus.emit(name, payload) }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        bootConfig: () => ({ a2a: { enabled: true, authEnv: 'SPUR_A2A_TOKEN' } }),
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

function cardUrl(member: string): string {
    return `http://localhost/a2a/members/${member}/.well-known/agent-card.json`;
}

function sendUrl(member: string): string {
    return `http://localhost/a2a/members/${member}/message:send`;
}

function op(action: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { schema: 'spur.op/v1', type: 'task', id: '1234', action, ...overrides };
}

async function post(member: string, messageId: string, body: Record<string, unknown>): Promise<Response> {
    return harness.app.request(sendUrl(member), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
            message: { messageId, role: 'ROLE_USER', parts: [{ text: 'dispatch' }, { data: body, mediaType: MEDIA }] },
        }),
    });
}

beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'spur-a2a-target-'));
    harness = await makeHarness();
});

afterEach(async () => {
    await harness.close();
    rmSync(tempDir, { recursive: true, force: true });
});

describe('1581 — the receiver enforces its allowlist (AC4)', () => {
    test('a member that excludes the row refuses it and enqueues nothing', async () => {
        const res = await post(VERIFY_ONLY, 'm-target-1', op('run'));
        expect(res.status).toBe(400);
        const error = (await res.json()) as { error: { details: Array<{ reason: string }> } };
        expect(error.error.details[0]?.reason).toBe('OP_NOT_ACCEPTED');
        expect((await harness.inbox.list(VERIFY_ONLY, 'in')).messages).toHaveLength(0);
        // AC1: a refused target never reroutes — no other member was even considered.
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(0);
    });

    test('the same member accepts a row it declares', async () => {
        const res = await post(VERIFY_ONLY, 'm-target-2', op('verify'));
        expect(res.status).toBe(200);
        const body = (await res.json()) as { task: { id: string } | null };
        expect(body.task?.id).toBeTruthy();
    });

    test('the card advertises one skill per accepted, non-internal row', async () => {
        const beta = (await (await harness.app.request(cardUrl(ALL_TASKS))).json()) as {
            skills: Array<{ id: string }>;
        };
        const ids = beta.skills.map((skill) => skill.id);
        expect(ids).toContain('spur.op:task.run');
        // `task.*` is a task-wide glob, not a catch-all: a feature row stays unadvertised.
        expect(ids).not.toContain('spur.op:feature.refine');
        // `stage.run` is pipeline-internal: it is never advertised for remote dispatch.
        expect(ids).not.toContain('spur.op:stage.run');

        const alpha = (await (await harness.app.request(cardUrl(VERIFY_ONLY))).json()) as {
            skills: Array<{ id: string }>;
        };
        const alphaIds = alpha.skills.map((skill) => skill.id);
        expect(alphaIds).toContain('spur.op:task.verify');
        expect(alphaIds).not.toContain('spur.op:task.run');
    });

    test('a member with no allowlist advertises every non-internal row', async () => {
        const gamma = (await (await harness.app.request(cardUrl('proj-gamma'))).json()) as {
            skills: Array<{ id: string }>;
        };
        const ids = gamma.skills.map((skill) => skill.id);
        expect(ids).toContain('spur.op:task.run');
        expect(ids).not.toContain('spur.op:stage.run');
    });
});

describe('1581 — a code row never reaches an unfenced member over the wire (AC5)', () => {
    test('task.run is refused by the mutation reason, and a corpus row is accepted', async () => {
        const refused = await post(ALL_TASKS, 'm-target-code', op('run'));
        expect(refused.status).toBe(400);
        const error = (await refused.json()) as { error: { details: Array<{ reason: string }> } };
        expect(error.error.details[0]?.reason).toBe('OP_NOT_WRITABLE');
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(0);

        const accepted = await post(ALL_TASKS, 'm-target-corpus', op('verify'));
        expect(accepted.status).toBe(200);
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(1);
    });

    test('a remote peer is addressed through its declared card and stays read-only for code', async () => {
        // The peer resolves (its card URL is declared), so the refusal is the mutation guard, not
        // an unknown member — which is exactly the "read-only until remote write landing" rule.
        const refused = await post('proj-gamma', 'm-target-peer', op('run'));
        expect(refused.status).toBe(400);
        const accepted = await post('proj-gamma', 'm-target-peer-verify', op('verify'));
        expect(accepted.status).toBe(200);
    });
});
