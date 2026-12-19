/**
 * Session-review fix for A86: the Settings → Decisions "View invocations" link deep-links the
 * Observability Decisions tab filtered by decision id, so the tab seeds its decision filter from
 * `?decision=`.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import ObservabilityShell from '../../../src/modules/observability/ObservabilityShell';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

describe('Decision invocations deep link', () => {
    test('DecisionsTab seeds the decision filter from ?decision=', async () => {
        const urls: string[] = [];
        const mockFetch = Object.assign(
            async (input: string | URL | Request) => {
                const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                if (url.includes('/observability/decisions')) urls.push(url);
                return new Response(
                    JSON.stringify({
                        rows: [],
                        summary: { count: 0, acceptedRate: 0, fallbackRate: 0, p95DurationMs: null },
                        facets: { decisionIds: ['pick-one'], makers: [] },
                        nextCursor: null,
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } },
                );
            },
            { preconnect: () => {} },
        ) as unknown as typeof fetch;
        setFetchForTesting(mockFetch);

        render(
            createElement(
                MemoryRouter,
                { initialEntries: ['/board/observability?tab=decisions&decision=pick-one'] },
                createElement(ObservabilityShell),
            ),
        );

        await waitFor(() => expect(urls.length).toBeGreaterThanOrEqual(1));
        expect(urls[0]).toContain('decision=pick-one');
        expect(urls[0]).not.toContain('since=');
    });
});
