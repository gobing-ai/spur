import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import TraceTab from '../../../src/modules/observability/TraceTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

function traceBody(runId: string): unknown {
    return {
        rootRunId: runId,
        requestedRunId: runId,
        nodes: [{ runId, kind: 'workflow', status: 'done', parentRunId: null }],
    };
}

function mockTraceFetch(requests: string[], runId: string): void {
    setFetchForTesting(
        Object.assign(
            async (input: string | URL | Request) => {
                const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                requests.push(rawUrl);
                return new Response(JSON.stringify(traceBody(runId)), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            },
            { preconnect: () => {} },
        ) as unknown as typeof fetch,
    );
}

describe('TraceTab exact-run navigation (1668 R2/R3)', () => {
    test('a trace navIntent runId selects that exact run the same way the runId search param does', async () => {
        const requests: string[] = [];
        mockTraceFetch(requests, 'run-intent-1');
        const view = render(
            <MemoryRouter initialEntries={['/board/observability?tab=trace']}>
                <TraceTab timeRange="4h" navIntent={{ tab: 'trace', runId: 'run-intent-1' }} />
            </MemoryRouter>,
        );
        await waitFor(() => {
            expect(view.getByTestId('trace-exact-run-nodes')).toBeTruthy();
        });
        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/agent-trace/run-intent-1');
        expect(view.container.querySelector('[data-trace-exact-run="run-intent-1"]')).toBeTruthy();
        expect(view.container.querySelector('[data-trace-node="run-intent-1"]')).toBeTruthy();
        expect(view.getByTestId('trace-exact-run-nodes').textContent).toContain('run-intent-1');
    });

    test('the existing ?runId= search param still selects the exact run', async () => {
        const requests: string[] = [];
        mockTraceFetch(requests, 'run-url-1');
        const view = render(
            <MemoryRouter initialEntries={['/board/observability?tab=trace&runId=run-url-1']}>
                <TraceTab timeRange="4h" />
            </MemoryRouter>,
        );
        await waitFor(() => {
            expect(view.getByTestId('trace-exact-run-nodes')).toBeTruthy();
        });
        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/agent-trace/run-url-1');
        expect(view.container.querySelector('[data-trace-exact-run="run-url-1"]')).toBeTruthy();
    });
});
