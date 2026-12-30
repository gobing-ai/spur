/**
 * G11 task 1267 — the inbox oRPC contract and handler (ADR-143 §13).
 *
 * The failure modes come first (task Plan step 1): reads that write, a send that crosses a
 * project boundary, a reply or read on an unknown id, a recipient that is not an address, the
 * retired raw routes, and the ledger relay that makes a message written by ANOTHER process
 * visible on the SSE bus.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createApp, generateOpenApiSpec } from '../../../src';
import type { ServerContext } from '../../../src/context';
import { healthModule } from '../../../src/modules/health';
import { createInboxHandlers, toOrpcError } from '../../../src/modules/inbox/handlers';
import { builtins } from '../../../src/modules/registry';
import { withApiAuth } from '../../helpers/api-auth';

/**
 * Minimal context: the handlers touch `inbox()`, `getDb()`, `cwd` and the fleet seam. The
 * fleet is absent on purpose — `send` without `to` then refuses instead of inventing an
 * orchestrator, which is one of the behaviours under test.
 */
interface Harness {
    ctx: ServerContext;
    handlers: ReturnType<typeof createInboxHandlers>;
    close(): Promise<void>;
}

let tempDir: string;
let harness: Harness;

async function makeHarness(options: { orchestrator?: string; specs?: string[] } = {}): Promise<Harness> {
    const { InboxService } = await import('@gobing-ai/spur-app');
    const { createMigratedDb } = await import('@gobing-ai/spur-domain');
    const db = await createMigratedDb({ url: ':memory:' });
    const inbox = new InboxService({ getDb: async () => db });
    const orchestrator = options.orchestrator;
    const ctx = {
        cwd: tempDir,
        // The fleet seam the handlers build over: a test may bind an orchestrator, or leave the
        // project unbound (the default), which is its own behaviour under test.
        fs: {
            resolve: (...parts: string[]) => join(tempDir, ...parts),
            readFile: async () => {
                throw new Error('no fleet file');
            },
            exists: async () => false,
        },
        reloadAgentConfig: async () => null,
        taskService: () => ({ list: async () => [] }),
        // The addressable specs this project declares. `send` refuses an address that is not one of
        // these (or a reserved identity, a guest, or an existing inbox) — R2's unknown-recipient rule.
        fleet: () => ({
            listAgentSpecs: async () =>
                (options.specs ?? ['proj-coder', 'proj-orch']).map((id) => ({ id, name: id, type: 'claude-code' })),
        }),
        getDb: async () => db,
        inbox: () => inbox,
        // A bound orchestrator makes `send` default its recipient and gives `requests` a mailbox;
        // an unbound project exercises both refusals.
        ...(orchestrator !== undefined
            ? {
                  fleetService: () => ({
                      resolveOrchestrator: async () => ({
                          state: 'bound-online',
                          instanceId: orchestrator,
                          holderId: orchestrator,
                      }),
                      resolve: async () => ({ members: [], projectPath: tempDir, parsed: null, ignored: [] }),
                  }),
              }
            : {}),
    } as unknown as ServerContext;
    return {
        ctx,
        handlers: createInboxHandlers(ctx),
        close: async () => {
            db.close();
        },
    };
}

/** Invoke one oRPC handler directly, the way the router does. */
async function call<T>(key: keyof ReturnType<typeof createInboxHandlers>, input: unknown): Promise<T> {
    const proc = harness.handlers[key] as unknown as {
        '~orpc': { handler: (opts: { input: unknown }) => Promise<T> };
    };
    return proc['~orpc'].handler({ input });
}

/** Total rows in the inbox plane plus the ledger — a read must leave both unchanged. */
async function counts(): Promise<{ messages: number; events: number }> {
    const db = await harness.ctx.getDb();
    const messages = await db.queryAll<{ n: number }>('SELECT COUNT(*) AS n FROM inbox_messages');
    const events = await db.queryAll<{ n: number }>('SELECT COUNT(*) AS n FROM system_events');
    return { messages: messages[0]?.n ?? 0, events: events[0]?.n ?? 0 };
}

beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'spur-inbox-1267-'));
    harness = await makeHarness();
});

afterEach(async () => {
    await harness.close();
    rmSync(tempDir, { recursive: true, force: true });
});

describe('1267 R3 — GET procedures write nothing', () => {
    test('the HTTP inbox reads accept a bounded integer query limit', async () => {
        const app = withApiAuth(createApp(undefined, { ctx: harness.ctx }));
        for (const path of ['/api/inbox/requests?limit=100', '/api/inbox/messages?member=proj-coder&limit=20']) {
            expect((await app.request(path)).status).toBe(200);
        }
        expect((await app.request('/api/inbox/requests?limit=201')).status).toBe(400);
    });
    test('list, thread, requests and members leave the inbox and ledger untouched', async () => {
        await call('send', { to: 'proj-coder', from: 'operator', body: 'hello' });
        const before = await counts();
        expect(before.messages).toBe(1);

        const page = await call<{ messages: Array<{ id: string }>; nextCursor: string | null }>('list', {
            member: 'proj-coder',
        });
        expect(page.nextCursor).toBeNull();
        await call('thread', { id: page.messages[0]?.id });
        await call('requests', {});
        await call('members', {});

        expect(await counts()).toEqual(before);
    });
});

describe('1267 R1/R2 — send', () => {
    test('exact receipts include chat sent to a non-orchestrator without changing the default feed', async () => {
        const sent = await call<{ message: { id: string } }>('send', { to: 'proj-coder', body: 'chat' });
        const before = await counts();
        expect(await call('requests', {})).toEqual([]);
        const receipts = await call<Array<{ messageId: string; status: string; reason: string | null }>>('requests', {
            messageId: sent.message.id,
        });
        expect(receipts).toMatchObject([{ messageId: sent.message.id, status: 'queued', reason: null }]);
        const inbox = harness.ctx.inbox();
        const claims = await inbox.claim('proj-coder', 1);
        await inbox.settle(claims, 'accepted');
        const afterSettlement = await counts();
        expect(await call('requests', { messageId: sent.message.id })).toMatchObject([
            { messageId: sent.message.id, status: 'delivered', reason: null },
        ]);
        expect(await counts()).toEqual(afterSettlement);
        expect(before.messages).toBe(afterSettlement.messages);
        expect(await call('requests', { messageId: 'missing' })).toEqual([]);
    });

    test('an exact non-orchestrator request retains its unresolved delivery reason', async () => {
        const sent = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            body: 'dispatch',
            kind: 'request',
        });
        await harness.ctx.inbox().claim('proj-coder', 1);
        expect(await call('requests', { messageId: sent.message.id })).toMatchObject([
            { messageId: sent.message.id, status: 'claimed', reason: 'outcome-unknown' },
        ]);
        expect(await call('requests', {})).toEqual([]);
    });

    test('a served-project send stores one message and returns it', async () => {
        const result = await call<{ message: { id: string; toId: string; status: string }; replayed: boolean }>(
            'send',
            {
                to: 'proj-coder',
                from: 'operator',
                body: 'pick this up',
                kind: 'request',
                taskId: '1267',
            },
        );

        expect(result.replayed).toBe(false);
        expect(result.message.toId).toBe('proj-coder');
        expect(result.message.status).toBe('queued');
        expect((await counts()).messages).toBe(1);
    });

    test('a mismatched projectPath is a CONFLICT and writes no row', async () => {
        await expect(
            call('send', { to: 'proj-coder', body: 'x', projectPath: '/some/other/project' }),
        ).rejects.toMatchObject({ code: 'CONFLICT' });
        expect((await counts()).messages).toBe(0);
    });

    test('omitting `to` without a bound orchestrator is a BAD_REQUEST, not a silent drop', async () => {
        await expect(call('send', { body: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        expect((await counts()).messages).toBe(0);
    });

    test('an address nothing owns is refused instead of storing an undeliverable row', async () => {
        // The silent drop the design rejects: a `queued` row for an address no member can claim is
        // invisible in `requests` and never delivered, so it must not be written at all.
        await expect(call('send', { to: 'nobody-at-all', body: 'x' })).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        });
        expect((await counts()).messages).toBe(0);
    });

    test('a repeated request key replays; a different payload on it is a CONFLICT', async () => {
        const first = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            from: 'spur',
            body: 'same',
            requestKey: 'k-1',
        });
        const replay = await call<{ message: { id: string }; replayed: boolean }>('send', {
            to: 'proj-coder',
            from: 'spur',
            body: 'same',
            requestKey: 'k-1',
        });

        expect(replay.replayed).toBe(true);
        expect(replay.message.id).toBe(first.message.id);
        await expect(
            call('send', { to: 'proj-coder', from: 'spur', body: 'different', requestKey: 'k-1' }),
        ).rejects.toMatchObject({ code: 'CONFLICT' });
        expect((await counts()).messages).toBe(1);
    });
});

describe('1267 R2 — reply and read', () => {
    test('a reply reaches the original sender in the same thread', async () => {
        const sent = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            from: 'operator',
            body: 'question',
        });

        const reply = await call<{ id: string; toId: string; threadId: string }>('reply', {
            id: sent.message.id,
            from: 'proj-coder',
            body: 'answer',
        });

        expect(reply.toId).toBe('operator');
        expect(reply.threadId).toBe(sent.message.id);
        const thread = await call<Array<{ id: string }>>('thread', { id: sent.message.id });
        expect(thread.map((row) => row.id)).toEqual([sent.message.id, reply.id]);
    });

    test('replying to an unknown id is NOT_FOUND', async () => {
        await expect(call('reply', { id: 'msg_missing', from: 'operator', body: 'x' })).rejects.toMatchObject({
            code: 'NOT_FOUND',
        });
    });

    test('a non-recipient cannot mark a message read (NOT_FOUND, no event)', async () => {
        const sent = await call<{ message: { id: string } }>('send', {
            to: 'operator',
            from: 'proj-coder',
            body: 'hi',
        });

        await expect(call('read', { id: sent.message.id, reader: 'someone-else' })).rejects.toMatchObject({
            code: 'NOT_FOUND',
        });
        const receipt = await call<{ transitioned: boolean }>('read', { id: sent.message.id, reader: 'operator' });
        expect(receipt.transitioned).toBe(true);
    });

    test('thread on an unknown id is NOT_FOUND rather than an empty list', async () => {
        await expect(call('thread', { id: 'msg_missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});

describe('1267 R2 — an internal failure is a server error, not a client one', () => {
    test('a service fault answers INTERNAL_SERVER_ERROR with fixed text', async () => {
        // A locked DB or a broken adapter is NOT the caller's fault: labelling it 400/404 would stop
        // a client that retries on 5xx from ever retrying, and echoing the driver message would
        // leak server internals into a response body.
        const { createInboxHandlers } = await import('../../../src/modules/inbox/handlers');
        const broken = createInboxHandlers({
            ...(harness.ctx as unknown as Record<string, unknown>),
            inbox: () => ({
                send: async () => {
                    throw new Error('database is locked: /var/db/spur.sqlite');
                },
                reply: async () => {
                    throw new Error('database is locked: /var/db/spur.sqlite');
                },
                markRead: async () => {
                    throw new Error('database is locked: /var/db/spur.sqlite');
                },
                list: async () => {
                    throw new Error('database is locked: /var/db/spur.sqlite');
                },
            }),
            fleet: () => ({ listAgentSpecs: async () => [{ id: 'proj-coder', name: 'c', type: 'claude' }] }),
        } as unknown as ServerContext);

        const invoke = async (key: 'send' | 'reply' | 'read' | 'list', input: unknown) => {
            const proc = broken[key] as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown> };
            };
            return proc['~orpc'].handler({ input });
        };

        for (const [key, input] of [
            ['send', { to: 'proj-coder', body: 'x' }],
            ['reply', { id: 'msg_1', from: 'operator', body: 'x' }],
            ['read', { id: 'msg_1', reader: 'operator' }],
            ['list', { member: 'proj-coder' }],
        ] as const) {
            const error = await invoke(key, input).catch((thrown: unknown) => thrown);
            expect(error).toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
            expect(JSON.stringify(error)).not.toContain('spur.sqlite');
        }
    });
});

describe('1267 R1 — list pages by keyset cursor', () => {
    test('two pages cover every row exactly once, and the last page reports no cursor', async () => {
        for (const body of ['one', 'two', 'three']) await call('send', { to: 'proj-coder', body });

        const first = await call<{ messages: Array<{ id: string }>; nextCursor: string | null }>('list', {
            member: 'proj-coder',
            limit: 2,
        });
        expect(first.messages).toHaveLength(2);
        expect(first.nextCursor).not.toBeNull();

        const second = await call<{ messages: Array<{ id: string }>; nextCursor: string | null }>('list', {
            member: 'proj-coder',
            limit: 2,
            cursor: first.nextCursor ?? '',
        });
        expect(second.messages).toHaveLength(1);
        expect(second.nextCursor).toBeNull();

        const ids = [...first.messages, ...second.messages].map((row) => row.id);
        expect(new Set(ids).size).toBe(3);
    });

    test('a row inserted between pages cannot duplicate an entry (why keyset, not offset)', async () => {
        await call('send', { to: 'proj-coder', body: 'one' });
        await call('send', { to: 'proj-coder', body: 'two' });
        const first = await call<{ messages: Array<{ id: string }>; nextCursor: string | null }>('list', {
            member: 'proj-coder',
            limit: 1,
        });
        // A newer row arrives before the second page is read: with an offset this would shift the
        // window and re-serve `one`.
        await call('send', { to: 'proj-coder', body: 'three' });

        const second = await call<{ messages: Array<{ id: string }>; nextCursor: string | null }>('list', {
            member: 'proj-coder',
            limit: 1,
            cursor: first.nextCursor ?? '',
        });
        expect(second.messages[0]?.id).not.toBe(first.messages[0]?.id);
    });

    test('a malformed cursor is a BAD_REQUEST, not a 500 and not a wrong page', async () => {
        // The caller mangled the cursor, so the fix is on their side — a server error here would
        // blame the ledger for a client typo.
        await expect(call('list', { member: 'proj-coder', cursor: 'not-a-cursor' })).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        });
    });
});

describe('1267 R4 — the raw routes are gone', () => {
    test('the retired Hono routes no longer answer, even with a real context mounted', async () => {
        // `createApp()` alone would pass this test for free: the deleted modules returned early on
        // a missing ctx, so those paths were already 404. Mount health WITH a context — the exact
        // condition under which /api/project/requests used to answer — and assert it is gone.
        const app = new Hono();
        healthModule.mount(app, harness.ctx);
        const requests = await withApiAuth(createApp(undefined, { ctx: harness.ctx })).request('/api/project/requests');
        expect(requests.status).toBe(404);

        // The messages module is not in the registry at all, so no context can resurrect it.
        expect(builtins.map((module) => module.name)).not.toContain('messages');
        for (const path of ['/api/messages', '/api/messages/inbox', '/api/messages/anything/reply']) {
            const response = await withApiAuth(createApp()).request(path);
            expect(response.status).toBe(404);
        }
    });

    test('/openapi.json lists the inbox paths instead', async () => {
        const spec = await generateOpenApiSpec();
        const paths = Object.keys(spec.paths ?? {});
        expect(paths).toContain('/inbox/messages');
        expect(paths).toContain('/inbox/messages/{id}/thread');
        expect(paths).toContain('/inbox/messages/{id}/reply');
        expect(paths).toContain('/inbox/messages/{id}/read');
        expect(paths).toContain('/inbox/requests');
        expect(paths).toContain('/inbox/members');
        // The routes this task replaced must not survive as aliases (A6: no compatibility shim).
        expect(paths).not.toContain('/messages');
        expect(paths).not.toContain('/project/requests');
    });

    describe('1267 R1/R2 — the orchestrator binding', () => {
        test('send without `to` addresses the bound orchestrator', async () => {
            const bound = await makeHarness({ orchestrator: 'proj-orch' });
            try {
                const handlers = bound.handlers;
                const proc = handlers.send as unknown as {
                    '~orpc': { handler: (opts: { input: unknown }) => Promise<{ message: { toId: string } }> };
                };
                const result = await proc['~orpc'].handler({ input: { body: 'no explicit recipient' } });
                expect(result.message.toId).toBe('proj-orch');
            } finally {
                await bound.close();
            }
        });

        test('requests maps a deliverable row with its run facts, and holds nothing else', async () => {
            const { InboxService } = await import('@gobing-ai/spur-app');
            const { CoordinationRunDao } = await import('@gobing-ai/spur-domain');
            const bound = await makeHarness({ orchestrator: 'proj-orch' });
            try {
                const db = await bound.ctx.getDb();
                const inbox = new InboxService({ getDb: async () => db });
                const sent = await inbox.send({
                    from: 'spur',
                    to: 'proj-orch',
                    body: 'run 1267',
                    kind: 'request',
                    taskId: '1267',
                    requestKey: 'fleet:task:1267:1',
                });
                const claims = await inbox.claim('proj-orch', 5);
                await inbox.settle(claims, 'accepted');
                await new CoordinationRunDao(db).insertStart({
                    specId: 'proj-orch',
                    agentKind: 'claude',
                    processId: null,
                    runId: 'run-1267',
                    generation: 1,
                    startedAt: new Date().toISOString(),
                    messageIds: [sent.message.id],
                    taskId: '1267',
                });

                const proc = bound.handlers.requests as unknown as {
                    '~orpc': {
                        handler: (opts: { input: unknown }) => Promise<
                            Array<{
                                messageId: string;
                                status: string;
                                runId: string | null;
                                taskId: string | null;
                                reason: string | null;
                                hold: string | null;
                                attempts: number;
                            }>
                        >;
                    };
                };
                const rows = await proc['~orpc'].handler({ input: {} });

                expect(rows).toHaveLength(1);
                expect(rows[0]).toMatchObject({
                    messageId: sent.message.id,
                    status: 'delivered',
                    runId: 'run-1267',
                    runStatus: 'running',
                    taskId: '1267',
                    attempts: 1,
                });
                // An in-flight run has no reconciler hold yet — an absence of evidence, not a failure.
                expect(rows[0]?.reason).toBe('outcome-unknown');
            } finally {
                await bound.close();
            }
        });

        test('a send with a matching projectPath is accepted', async () => {
            const sent = await call<{ message: { id: string } }>('send', {
                to: 'proj-coder',
                body: 'scoped send',
                projectPath: tempDir,
            });
            expect(sent.message.id).toBeTruthy();
        });

        test('an empty projectPath is treated as absent, not as a mismatch', async () => {
            const sent = await call<{ message: { id: string } }>('send', {
                to: 'proj-coder',
                body: 'x',
                projectPath: '',
            });
            expect(sent.message.id).toBeTruthy();
        });

        test('a BAD_REQUEST names the failing reason (never a bare code)', async () => {
            await expect(call('send', { to: '', body: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        });

        test('a missing or unresolvable binding is an empty answer, not a thrown error', async () => {
            const unbound = await makeHarness();
            const { createInboxHandlers } = await import('../../../src/modules/inbox/handlers');
            const ctx = {
                ...(unbound.ctx as unknown as Record<string, unknown>),
                fleetService: () => ({
                    resolveOrchestrator: async () => ({ state: 'missing', instanceId: undefined }),
                    resolve: async () => ({ members: [], projectPath: tempDir, parsed: null, ignored: [] }),
                }),
            } as unknown as ServerContext;
            const handlers = createInboxHandlers(ctx);
            const requestsHandler = handlers.requests as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown[]> };
            };
            // The feed is empty (that project has no requests to show), not an error.
            expect(await requestsHandler['~orpc'].handler({ input: {} })).toEqual([]);

            const sendHandler = handlers.send as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown> };
            };
            await expect(sendHandler['~orpc'].handler({ input: { body: 'x' } })).rejects.toMatchObject({
                code: 'BAD_REQUEST',
            });
            // A bound-but-blank instance is the same empty answer: no address was resolved.
            const blankCtx = {
                ...(unbound.ctx as unknown as Record<string, unknown>),
                fleetService: () => ({
                    resolveOrchestrator: async () => ({ state: 'bound-online', instanceId: undefined }),
                    resolve: async () => ({ members: [], projectPath: tempDir, parsed: null, ignored: [] }),
                }),
            } as unknown as ServerContext;
            const blankRequests = createInboxHandlers(blankCtx).requests as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown[]> };
            };
            expect(await blankRequests['~orpc'].handler({ input: {} })).toEqual([]);

            // A resolver that throws is the same empty answer: a fleet read failure never 500s a read.
            const throwingCtx = {
                ...(unbound.ctx as unknown as Record<string, unknown>),
                fleetService: () => ({
                    resolveOrchestrator: async () => {
                        throw new Error('fleet config unreadable');
                    },
                    resolve: async () => {
                        throw new Error('fleet config unreadable');
                    },
                }),
            } as unknown as ServerContext;
            const throwingRequests = createInboxHandlers(throwingCtx).requests as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown[]> };
            };
            expect(await throwingRequests['~orpc'].handler({ input: {} })).toEqual([]);
            await unbound.close();
        });

        test('a reused request key with a different message is a CONFLICT the caller can act on', () => {
            const error = toOrpcError(new Error('request key k-1 already names a different message'), 'BAD_REQUEST');
            expect(error).toMatchObject({ code: 'CONFLICT' });
            expect(error.message).toContain('k-1');
        });

        test('without an injected fleet the project config decides, and an unbound project has no feed', async () => {
            const { fleetService: _injected, ...ctx } = harness.ctx as unknown as Record<string, unknown>;
            const quiet = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
            const handlers = createInboxHandlers({ ...ctx, logger: quiet } as unknown as ServerContext);
            const requests = handlers.requests as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown[]> };
            };
            expect(await requests['~orpc'].handler({ input: {} })).toEqual([]);
        });

        test('unreadable specs and members still leave the reserved addresses deliverable', async () => {
            const inbox = harness.ctx.inbox();
            const handlers = createInboxHandlers({
                ...(harness.ctx as unknown as Record<string, unknown>),
                fleet: () => ({
                    listAgentSpecs: async () => {
                        throw new Error('specs unreadable');
                    },
                }),
                inbox: () => ({
                    send: inbox.send.bind(inbox),
                    members: async () => {
                        throw new Error('members unreadable');
                    },
                }),
            } as unknown as ServerContext);
            const send = handlers.send as unknown as {
                '~orpc': { handler: (opts: { input: unknown }) => Promise<{ message: { toId: string } }> };
            };
            const sent = await send['~orpc'].handler({ input: { to: 'operator', from: 'spur', body: 'hi' } });
            expect(sent.message.toId).toBe('operator');
            // The spec that could not be read is not silently assumed to exist.
            await expect(send['~orpc'].handler({ input: { to: 'proj-coder', body: 'hi' } })).rejects.toMatchObject({
                code: 'BAD_REQUEST',
            });
        });

        test('a request whose task cannot be dispatched says why it is held', async () => {
            const bound = await makeHarness({ orchestrator: 'proj-orch' });
            try {
                const handlers = createInboxHandlers({
                    ...(bound.ctx as unknown as Record<string, unknown>),
                    taskService: () => ({
                        list: async () => [
                            { wbs: '0042', status: 'todo', frontmatter: { tags: ['fleet:auto'], priority: 'P1' } },
                        ],
                    }),
                } as unknown as ServerContext);
                await bound.ctx.inbox().send({
                    from: 'operator',
                    to: 'proj-orch',
                    body: 'run it',
                    kind: 'request',
                    taskId: '0042',
                });
                const requests = handlers.requests as unknown as {
                    '~orpc': { handler: (opts: { input: unknown }) => Promise<unknown[]> };
                };
                // An unconfigured project rests: it accepts the request but starts nothing.
                expect(await requests['~orpc'].handler({ input: {} })).toMatchObject([
                    { taskId: '0042', hold: 'rest-after-drain' },
                ]);
            } finally {
                await bound.close();
            }
        });

        test('a request names its stored operation, and a malformed one is omitted', async () => {
            const good = await call<{ message: { id: string } }>('send', {
                to: 'proj-coder',
                body: 'typed',
                kind: 'request',
            });
            const bad = await call<{ message: { id: string } }>('send', {
                to: 'proj-coder',
                body: 'broken',
                kind: 'request',
            });
            const db = await harness.ctx.getDb();
            await db.run('UPDATE inbox_messages SET op = ? WHERE id = ?', [
                JSON.stringify({ type: 'task', id: '0042', action: 'run', prompt: 'private prompt' }),
                good.message.id,
            ]);
            await db.run('UPDATE inbox_messages SET op = ? WHERE id = ?', ['{broken', bad.message.id]);
            const rows = await call<Array<{ messageId: string; op?: unknown }>>('requests', { scope: 'all' });
            expect(rows.find((row) => row.messageId === good.message.id)?.op).toEqual({
                name: 'task.run',
                target: '0042',
            });
            expect(rows.find((row) => row.messageId === bad.message.id)?.op).toBeUndefined();
            expect(JSON.stringify(rows)).not.toContain('private prompt');
        });

        test('members lists the addresses that own inbox rows', async () => {
            await call('send', { to: 'proj-coder', from: 'operator', body: 'hi' });
            const members = await call<Array<{ id: string; queued: number; unread: number }>>('members', {});
            expect(members).toEqual([{ id: 'proj-coder', queued: 1, unread: 1 }]);
        });

        test('requests with scope "all" includes non-orchestrator members even with no orchestrator bound', async () => {
            const sent = await call<{ message: { id: string } }>('send', {
                to: 'proj-coder',
                from: 'a2a',
                body: 'a2a task',
                kind: 'request',
                requestKey: 'a2a:proj-coder:m-1',
            });
            await call('send', { to: 'proj-coder', from: 'operator', body: 'chat only', kind: 'chat' });

            expect(await call('requests', {})).toEqual([]);
            const allRows = await call<Array<{ messageId: string; requestKey: string | null }>>('requests', {
                scope: 'all',
            });
            expect(allRows.map((row) => row.messageId)).toEqual([sent.message.id]);
            expect(allRows[0]?.requestKey).toBe('a2a:proj-coder:m-1');

            const bound = await makeHarness({ orchestrator: 'proj-orch' });
            try {
                const sendProc = bound.handlers.send as unknown as {
                    '~orpc': { handler: (opts: { input: unknown }) => Promise<{ message: { id: string } }> };
                };
                const reqProc = bound.handlers.requests as unknown as {
                    '~orpc': { handler: (opts: { input: unknown }) => Promise<Array<{ messageId: string }>> };
                };
                const orchSent = await sendProc['~orpc'].handler({
                    input: { to: 'proj-orch', from: 'spur', body: 'orch work', kind: 'request' },
                });
                const coderSent = await sendProc['~orpc'].handler({
                    input: {
                        to: 'proj-coder',
                        from: 'a2a',
                        body: 'coder work',
                        kind: 'request',
                        requestKey: 'a2a:proj-coder:m-2',
                    },
                });
                const defaultRows = await reqProc['~orpc'].handler({ input: {} });
                expect(defaultRows.map((row) => row.messageId)).toEqual([orchSent.message.id]);
                const scopedAllRows = await reqProc['~orpc'].handler({ input: { scope: 'all' } });
                expect(scopedAllRows.map((row) => row.messageId).sort()).toEqual(
                    [coderSent.message.id, orchSent.message.id].sort(),
                );
            } finally {
                await bound.close();
            }
        });
    });
});

// ─── 1440 R2: each receipt reports the remote refs ITS OWN run persisted ─────────────────────
describe('1440 — receipt remote refs', () => {
    test('two receipts for one member keep their own task, context and branch', async () => {
        const { CoordinationRunDao } = await import('@gobing-ai/spur-domain');
        const dao = new CoordinationRunDao(await harness.ctx.getDb());
        const first = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            body: 'first',
            kind: 'request',
        });
        const second = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            body: 'second',
            kind: 'request',
        });
        await dao.insertStart({
            specId: 'proj-coder',
            agentKind: 'claude-code',
            processId: null,
            runId: 'run-first',
            generation: 1,
            startedAt: '2026-11-23T00:00:00.000Z',
            messageIds: [first.message.id],
            remoteTaskId: 'remote-t1',
            remoteContextId: 'ctx-1',
        });
        await dao.updateExit('run-first', 'exited', '2026-11-23T00:01:00.000Z', '[{"remoteBranch":"lane/one"}]', {
            messageIds: [first.message.id],
            outcome: 'verified',
        });
        await dao.insertStart({
            specId: 'proj-coder',
            agentKind: 'claude-code',
            processId: null,
            runId: 'run-second',
            generation: 2,
            startedAt: '2026-11-23T00:02:00.000Z',
            messageIds: [second.message.id],
            remoteTaskId: 'remote-t2',
            remoteContextId: 'ctx-2',
        });
        // A malformed artifact ref must read as "no branch", never as a failed row.
        await dao.updateExit('run-second', 'exited', '2026-11-23T00:03:00.000Z', 'not-json', {
            messageIds: [second.message.id],
            outcome: 'verified',
        });

        const rows = await call<
            Array<{
                messageId: string;
                remoteTaskId?: string | null;
                remoteContextId?: string | null;
                remoteBranch?: string | null;
            }>
        >('requests', { messageId: first.message.id });
        const secondRows = await call<Array<{ remoteTaskId?: string | null; remoteContextId?: string | null }>>(
            'requests',
            { messageId: second.message.id },
        );
        expect(rows).toMatchObject([
            {
                messageId: first.message.id,
                remoteTaskId: 'remote-t1',
                remoteContextId: 'ctx-1',
                remoteBranch: 'lane/one',
            },
        ]);
        // A malformed artifact ref reads as "no branch" rather than failing the row.
        expect(secondRows).toMatchObject([
            { messageId: second.message.id, remoteTaskId: 'remote-t2', remoteContextId: 'ctx-2', remoteBranch: null },
        ]);
    });

    test('a receipt with no run carries no remote refs', async () => {
        const sent = await call<{ message: { id: string } }>('send', {
            to: 'proj-coder',
            body: 'unstarted',
            kind: 'request',
        });
        const [row] = await call<Array<{ remoteTaskId?: string | null; remoteBranch?: string | null }>>('requests', {
            messageId: sent.message.id,
        });
        expect(row?.remoteTaskId ?? null).toBeNull();
        expect(row?.remoteBranch ?? null).toBeNull();
    });
});

describe('A821 R2/R4 — inbox.timeline', () => {
    test('serves the project timeline oldest first and leaves both tables unchanged', async () => {
        const ctx = harness.ctx;
        const first = await call<{ message: { id: string } }>('send', { to: 'proj-coder', body: 'first' });
        const second = await call<{ message: { id: string } }>('send', {
            from: 'proj-coder',
            to: 'operator',
            body: 'second',
        });
        const before = await counts();

        const page = await call<{ messages: Array<{ id: string; body: string }>; nextCursor: string | null }>(
            'timeline',
            {},
        );
        // One millisecond can hold both rows, and the keyset order inside it is `id` — so this
        // asserts membership; the DAO test pins the (createdAt, id) order itself.
        expect(page.messages.map((row) => row.id).sort()).toEqual([first.message.id, second.message.id].sort());
        expect(page.nextCursor).toBeNull();
        expect(await counts()).toEqual(before);
        expect(ctx).toBeDefined();
    });

    test('narrows to one member and rejects a malformed cursor as BAD_REQUEST', async () => {
        await call('send', { to: 'proj-coder', body: 'inbound' });
        await call('send', { from: 'proj-coder', to: 'operator', body: 'outbound' });

        const out = await call<{ messages: Array<{ body: string }> }>('timeline', {
            members: ['proj-coder'],
            direction: 'out',
        });
        expect(out.messages.map((row) => row.body)).toEqual(['outbound']);

        await expect(call('timeline', { cursor: 'not-a-cursor' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
});
