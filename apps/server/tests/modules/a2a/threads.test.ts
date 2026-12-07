import { describe, expect, test } from 'bun:test';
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
