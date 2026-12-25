/**
 * G84 task 1581 — a receiver enforces its `accepts` allowlist and advertises it (AC4/AC5).
 *
 * The failure modes come first: a member that does not accept the row must refuse rather than
 * accept the work silently, a card must not advertise a skill the member would refuse, and a code
 * row must not reach an unfenced member over the wire.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A2aHttpClient, A2aMemberTransport, registerSystemEventTap, type SpurOp } from '@gobing-ai/spur-app';
import { CoordinationRunDao, SystemEventDao } from '@gobing-ai/spur-domain';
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
const PEER = {
    instanceId: 'proj-gamma',
    localId: 'gamma',
    executor: '',
    enabled: true,
    remote: true as const,
    role: 'reviewer' as const,
    a2a: 'https://peer.example/a2a/members/remote-reviewer/.well-known/agent-card.json',
    authEnv: 'SPUR_G84_PEER_TOKEN',
    capabilityState: 'unavailable' as const,
    writeCapable: false,
};

interface Harness {
    app: Hono;
    inbox: { list(to: string, direction: 'in'): Promise<{ messages: unknown[] }> };
    runPeer(taskId: string): Promise<Array<{ path: string; auth: string | null; body?: unknown }>>;
    corpus: { status: string; content: string; ready: boolean; backlog: boolean; unavailable: boolean };
    completed(op: SpurOp): Promise<() => Promise<{ opDone: string; opDoneDetail: string }>>;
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
    const roster = [
        { instanceId: 'proj-coder', localId: 'coder', executor: 'claude', enabled: true, role: 'coder' },
        {
            instanceId: VERIFY_ONLY,
            localId: 'alpha',
            executor: 'claude',
            enabled: true,
            role: 'reviewer',
            accepts: ['task.verify'],
        },
        { instanceId: 'proj-unavailable', localId: 'unavailable', executor: '', enabled: true, role: 'reviewer' },
        {
            instanceId: ALL_TASKS,
            localId: 'beta',
            executor: 'claude',
            enabled: true,
            role: 'reviewer',
            accepts: ['task.*'],
        },
        PEER,
    ];
    const corpus = { status: 'wip', content: '', ready: false, backlog: true, unavailable: false };
    let turnGeneration = 0;
    const ctx = {
        cwd: tempDir,
        fs: createNodeFileSystem(),
        runDir: join(tempDir, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        taskService: () => ({
            show: async () => {
                if (corpus.unavailable) throw new Error('task corpus unavailable');
                return { status: corpus.status, content: corpus.content, filePath: 'task.md' };
            },
            list: async () => {
                if (corpus.unavailable) throw new Error('feature corpus unavailable');
                return corpus.backlog ? [{ status: 'backlog' }] : [{ status: 'todo' }];
            },
        }),
        checkService: () => ({ check: async () => ({ pass: corpus.ready }) }),
        fleetService: () => ({
            memberAddresses: async () => roster,
            listFleetMembers: async () => roster,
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
        corpus,
        async completed(operation) {
            const { message } = await inbox.send({
                from: 'a2a',
                to: ALL_TASKS,
                kind: 'request',
                body: 'typed work',
                op: JSON.stringify(operation),
            });
            const at = new Date().toISOString();
            const runId = `run-${message.id}`;
            const runs = new CoordinationRunDao(db);
            await runs.insertStart({
                runId,
                specId: ALL_TASKS,
                agentKind: 'claude-code',
                processId: null,
                generation: ++turnGeneration,
                startedAt: at,
                messageIds: [message.id],
            });
            await runs.updateExit(runId, 'exited', at, '[]', { messageIds: [message.id], outcome: 'run-exit-only' });
            return async () => {
                const result = await app.request(`/a2a/members/${ALL_TASKS}/tasks/${message.id}`, {
                    headers: { Authorization: `Bearer ${TOKEN}` },
                });
                expect(result.status).toBe(200);
                return ((await result.json()) as { metadata: { opDone: string; opDoneDetail: string } }).metadata;
            };
        },
        async runPeer(taskId) {
            const calls: Awaited<ReturnType<Harness['runPeer']>> = [];
            const env = { SPUR_G84_PEER_TOKEN: 'peer-test-token' };
            const client = new A2aHttpClient({
                env,
                fetch: (async (input, init) => {
                    const request =
                        input instanceof Request ? new Request(input, init) : new Request(String(input), init);
                    const path = new URL(request.url).pathname;
                    const auth = request.headers.get('Authorization');
                    if (path.endsWith('message:send')) {
                        calls.push({ path, auth, body: await request.json() });
                        return Response.json({ task: { id: 'remote-task', contextId: 'remote-context' } });
                    }
                    calls.push({ path, auth });
                    if (path.endsWith('agent-card.json')) {
                        return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }] });
                    }
                    return Response.json({
                        id: 'remote-task',
                        contextId: 'remote-context',
                        status: { state: 'TASK_STATE_COMPLETED' },
                    });
                }) as typeof fetch,
            });
            const transport = new A2aMemberTransport({ cwd: tempDir, getDb: async () => db, client, env });
            expect((await transport.runMessage(PEER, taskId)).state).toBe('TASK_STATE_COMPLETED');
            return calls;
        },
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

async function post(member: string | null, messageId: string, body: Record<string, unknown>): Promise<Response> {
    return harness.app.request(member === null ? '/a2a/message:send' : sendUrl(member), {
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

describe('1581 — project-addressed operations resolve and pin before enqueue', () => {
    test('project send requires the configured bearer before resolving', async () => {
        expect((await harness.app.request('/a2a/message:send', { method: 'POST' })).status).toBe(401);
    });

    test('a pinned alias that refuses never reroutes', async () => {
        const refusal = await post(null, 'pinned-refusal', op('review', { to: 'alpha' }));
        expect(refusal.status).toBe(400);
        expect(await refusal.text()).toContain(VERIFY_ONLY);
        expect((await harness.inbox.list(VERIFY_ONLY, 'in')).messages).toHaveLength(0);
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(0);
    });

    test('untargeted review selects an accepting reviewer and identifies the skipped reviewer', async () => {
        const selected = await post(null, 'select-reviewer', op('review'));
        expect(selected.status).toBe(200);
        expect(await selected.json()).toMatchObject({
            routing: {
                member: ALL_TASKS,
                skipped: [
                    { member: VERIFY_ONLY, reason: 'does not accept task.review' },
                    { member: 'proj-unavailable', reason: 'no resolved executor or peer address' },
                ],
            },
        });
        expect((await harness.inbox.list(VERIFY_ONLY, 'in')).messages).toHaveLength(0);
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(1);
        expect((await post(null, 'select-reviewer', op('review'))).status).toBe(200);
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(1);
    });

    test('a missing pin or a pin that contradicts a member address is refused', async () => {
        expect((await post(null, 'unknown-pin', op('review', { to: 'unknown' }))).status).toBe(404);
        expect((await post(ALL_TASKS, 'wrong-pin', op('review', { to: 'alpha' }))).status).toBe(400);
        expect((await harness.inbox.list(ALL_TASKS, 'in')).messages).toHaveLength(0);
    });

    test('automatic code selection refuses an eligible coder without a worktree fence', async () => {
        const result = await post(null, 'unfenced', op('run'));
        expect(result.status).toBe(400);
        expect(await result.text()).toContain('proj-coder no fenced write lane');
        expect((await harness.inbox.list('proj-coder', 'in')).messages).toHaveLength(0);
    });

    test('a pinned peer uses its declared card URL and bearer environment', async () => {
        const sent = await post(null, 'peer-pin', op('verify', { to: 'gamma' }));
        expect(sent.status).toBe(200);
        const result = (await sent.json()) as { task: { id: string }; routing: { member: string } };
        expect(result.routing.member).toBe(PEER.instanceId);
        const calls = await harness.runPeer(result.task.id);
        expect(calls[0]).toEqual({ path: new URL(PEER.a2a).pathname, auth: null });
        expect(calls[1]).toMatchObject({
            path: '/a2a/members/remote-reviewer/message:send',
            auth: 'Bearer peer-test-token',
            body: {
                message: {
                    role: 'user',
                    parts: [{ text: '/sp:dev-verify 1234 --auto' }, { mediaType: MEDIA, data: op('verify') }],
                },
            },
        });
        expect((await harness.inbox.list(VERIFY_ONLY, 'in')).messages).toHaveLength(0);
    });
});

describe('1582 — GetTask reads the completion condition from the corpus', () => {
    test('task.run requires status done and a PASS from recorded Testing or the current artifact', async () => {
        const get = await harness.completed({ schema: 'spur.op/v1', type: 'task', id: '1234', action: 'run' });
        expect((await get()).opDone).toBe('turn-finished-not-done');
        harness.corpus.status = 'done';
        expect((await get()).opDone).toBe('turn-finished-not-done');
        harness.corpus.content = [
            '### Testing',
            '',
            '- Verdict: PASS',
            '',
            '| Requirement | Status | Evidence |',
            '| --- | --- | --- |',
            '| R1 | MET | passed |',
        ].join('\n');
        expect((await get()).opDone).toBe('done');

        const runDir = join(tempDir, '.spur', 'run');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(join(runDir, '1234-verdict.json'), JSON.stringify({ wbs: '1234', verdict: 'FAIL' }));
        expect((await get()).opDone).toBe('turn-finished-not-done');
        writeFileSync(join(runDir, '1234-verdict.json'), JSON.stringify({ wbs: '1234', verdict: 'PASS' }));
        expect((await get()).opDone).toBe('done');
        harness.corpus.unavailable = true;
        expect((await get()).opDoneDetail).toContain('status not found');
    });

    test('task.refine requires a structural check and task.review requires a written section', async () => {
        const refine = await harness.completed({ schema: 'spur.op/v1', type: 'task', id: '1234', action: 'refine' });
        const review = await harness.completed({ schema: 'spur.op/v1', type: 'task', id: '1234', action: 'review' });
        harness.corpus.content = '### Review\n<!-- placeholder -->\n### References';
        expect((await refine()).opDone).toBe('turn-finished-not-done');
        expect((await review()).opDone).toBe('turn-finished-not-done');
        harness.corpus.ready = true;
        harness.corpus.content = '### Review\nReview evidence';
        expect((await refine()).opDone).toBe('done');
        expect((await review()).opDone).toBe('done');
        harness.corpus.unavailable = true;
        expect((await refine()).opDone).toBe('turn-finished-not-done');
        expect((await review()).opDone).toBe('turn-finished-not-done');
    });

    test('feature.refine requires a readable corpus without backlog tasks', async () => {
        const get = await harness.completed({ schema: 'spur.op/v1', type: 'feature', id: 'G84', action: 'refine' });
        expect((await get()).opDone).toBe('turn-finished-not-done');
        harness.corpus.backlog = false;
        expect((await get()).opDone).toBe('done');
        harness.corpus.unavailable = true;
        expect(await get()).toMatchObject({
            opDone: 'turn-finished-not-done',
            opDoneDetail: expect.stringContaining('feature corpus unavailable'),
        });
    });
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
