import { describe, expect, test } from 'bun:test';
import { createA2aThreadHandlers } from '../../../src/modules/a2a/threads';
import { createRouter } from '../../../src/router';

/**
 * G82 1551 R10: the Board's operator conversation is an A2A `contextId` thread.
 *
 * The thread surface is a projection of the SAME private ledger (`inbox_messages`): these tests pin
 * the route wiring (one handler per operation, distinct paths from `inbox.*`) rather than the
 * service behaviour, which `inbox`/`a2a-task-service` suites already own.
 */

type Handler = (opts: { input: unknown }) => Promise<unknown>;

describe('A2A thread routes', () => {
    test('the router exposes threads.send, timeline and requests with their own paths', () => {
        const router = createRouter();
        expect(router.a2a.threads.send).toBeDefined();
        expect(router.a2a.timeline).toBeDefined();
        expect(router.a2a.requests).toBeDefined();
        const send = router.a2a.threads.send['~orpc'] as unknown as { route: { path: string; method: string } };
        const timeline = router.a2a.timeline['~orpc'] as unknown as { route: { path: string; method: string } };
        const requests = router.a2a.requests['~orpc'] as unknown as { route: { path: string; method: string } };
        // A2A vocabulary, never the inbox noun: the surface names what the operator is looking at.
        expect(send.route).toMatchObject({ method: 'POST', path: '/a2a/threads/messages' });
        expect(timeline.route).toMatchObject({ method: 'GET', path: '/a2a/timeline' });
        expect(requests.route).toMatchObject({ method: 'GET', path: '/a2a/requests' });
        // And the inbox routes still exist independently (one path per operation in OpenAPI).
        expect(router.inbox.timeline).toBeDefined();
    });

    test('without a configured context the thread surfaces fail through the stub guard', async () => {
        const router = createRouter();
        const handler = router.a2a.timeline['~orpc'].handler as unknown as Handler;
        // With no configured context the read fails rather than reaching a service: the transport
        // maps it onto its typed BAD_REQUEST envelope instead of inventing a page.
        await expect(handler({ input: {} })).rejects.toThrow('the inbox request failed');
    });
});

/** A minimal context: the thread handlers only touch `inbox()` for these paths. */
function stubThreadCtx() {
    const sent: Array<Record<string, unknown>> = [];
    const ctx = {
        cwd: process.cwd(),
        getDb: async () => {
            throw new Error('not used');
        },
        fleet: () => ({ listAgentSpecs: async () => [{ id: 'proj-coder' }] }),
        inbox: () => ({
            members: async () => [{ id: 'proj-coder' }],
            send: async (input: Record<string, unknown>) => {
                sent.push(input);
                return {
                    message: {
                        id: 'msg-1',
                        fromId: input.from ?? 'operator',
                        toId: input.to,
                        body: input.body,
                        kind: input.kind ?? 'chat',
                        status: 'queued',
                        attempts: 0,
                        error: null,
                        claimedAt: null,
                        deliveredAt: null,
                        readAt: null,
                        inReplyTo: null,
                        threadId: 'thread-1',
                        requestKey: input.requestKey ?? null,
                        taskId: input.taskId ?? null,
                        parentRunId: null,
                        createdAt: new Date(0).toISOString(),
                    },
                    replayed: false,
                };
            },
            timeline: async () => ({ messages: [], nextCursor: null }),
            requests: async () => [],
        }),
    };
    return { ctx, sent };
}

describe('A2A thread handlers run against the shared inbox reads', () => {
    test('a thread send writes one request row carrying the contextId', async () => {
        const { ctx, sent } = stubThreadCtx();
        const handlers = createA2aThreadHandlers(ctx as never);
        const handler = handlers.threads.send['~orpc'].handler as unknown as (opts: {
            input: Record<string, unknown>;
        }) => Promise<{ message: { id: string } }>;
        const result = await handler({ input: { to: 'proj-coder', body: 'hi', contextId: 'ctx-9' } });
        // The send echoes the inbox receipt shape: `{ message, replayed }`.
        expect(result.message.id).toBe('msg-1');
        expect(sent[0]).toMatchObject({ to: 'proj-coder', body: 'hi', kind: 'request', taskId: 'ctx-9' });
    });

    test('timeline and requests project the inbox page unchanged', async () => {
        const { ctx } = stubThreadCtx();
        const handlers = createA2aThreadHandlers(ctx as never);
        const timeline = handlers.timeline['~orpc'].handler as unknown as (opts: {
            input: Record<string, unknown>;
        }) => Promise<{ messages: unknown[]; nextCursor: string | null }>;
        const requests = handlers.requests['~orpc'].handler as unknown as (opts: {
            input: Record<string, unknown>;
        }) => Promise<unknown[]>;
        expect(await timeline({ input: {} })).toEqual({ messages: [], nextCursor: null });
        expect(await requests({ input: {} })).toEqual([]);
    });
});
