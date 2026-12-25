import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { signOutBoard } from '../../src/lib/board-session';
import { closeAllEventSources, trackEventSource, trackedEventSourceCount } from '../../src/lib/event-sources';
import { subscribePlanningConnection } from '../../src/lib/planning-events';
import {
    AUTH_CHECK_EVENT,
    AUTH_REQUIRED_EVENT,
    fetchWithTimeout,
    resetFetchForTesting,
    setFetchForTesting,
} from '../../src/lib/rpc-fetch';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';
import { FakePlanningSource } from './planning-source.fixture';

const originalEventSource = globalThis.EventSource;
registerHappyDom();
afterAll(teardownHappyDom);
afterEach(() => {
    resetFetchForTesting();
    closeAllEventSources();
    globalThis.EventSource = originalEventSource;
    FakePlanningSource.instances = [];
});

describe('shared 401 handling and sign-out teardown (G93 1706 R3)', () => {
    test('a 401 response closes tracked streams and notifies the auth gate; success does not', async () => {
        const events: number[] = [];
        const listener = () => events.push(1);
        window.addEventListener(AUTH_REQUIRED_EVENT, listener);
        const closed: string[] = [];
        const source = {
            close: () => closed.push('closed'),
        } as unknown as EventSource;
        trackEventSource(source);
        expect(trackedEventSourceCount()).toBe(1);

        setFetchForTesting((async () => new Response('ok', { status: 200 })) as unknown as typeof fetch);
        await fetchWithTimeout(new Request('http://localhost/api/project'));
        expect(events).toHaveLength(0);
        expect(trackedEventSourceCount()).toBe(1);

        setFetchForTesting((async () => new Response('', { status: 401 })) as unknown as typeof fetch);
        await fetchWithTimeout(new Request('http://localhost/api/project'));
        expect(events).toHaveLength(1);
        expect(closed).toEqual(['closed']);
        expect(trackedEventSourceCount()).toBe(0);
        window.removeEventListener(AUTH_REQUIRED_EVENT, listener);
    });

    test('sign-out closes tracked streams first, clears the cookie via DELETE, then shows sign-in', async () => {
        const order: string[] = [];
        const requests: Request[] = [];
        setFetchForTesting((async (input: RequestInfo | URL) => {
            const request = input as Request;
            requests.push(request);
            order.push(`${request.method} ${new URL(request.url).pathname}`);
            return new Response(null, { status: 204 });
        }) as unknown as typeof fetch);
        const closed: string[] = [];
        trackEventSource({
            close: () => {
                closed.push('closed');
                order.push('closed');
            },
        } as unknown as EventSource);
        window.addEventListener(AUTH_REQUIRED_EVENT, () => order.push('auth-required'));

        await signOutBoard();
        expect(closed).toEqual(['closed']);
        expect(requests).toHaveLength(1);
        expect(requests[0]?.method).toBe('DELETE');
        expect(requests[0]?.url).toEndWith('/api/session');
        expect(requests[0]?.credentials).toBe('same-origin');
        expect(order).toEqual(['closed', 'DELETE /api/session', 'auth-required']);
    });

    test('a planning stream error asks the auth gate to probe the session', () => {
        globalThis.EventSource = FakePlanningSource as unknown as typeof EventSource;
        const checks: number[] = [];
        const listener = () => checks.push(1);
        window.addEventListener(AUTH_CHECK_EVENT, listener);
        const unsubscribe = subscribePlanningConnection(() => undefined);
        try {
            FakePlanningSource.latest.onerror?.();
            expect(checks).toHaveLength(1);
        } finally {
            unsubscribe();
            window.removeEventListener(AUTH_CHECK_EVENT, listener);
        }
    });
});
