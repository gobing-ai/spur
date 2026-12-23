import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { OperationalA2aOutcomeCounts, OperationalA2aSummary } from '@gobing-ai/spur-contracts';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import A2aTab, { a2aVolume, formatA2aLatency } from '../../../src/modules/observability/A2aTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

const WINDOW = {
    since: '2026-11-17T10:00:00.000Z',
    until: '2026-11-17T10:05:00.000Z',
    bucketMs: 60_000,
};

function counts(overrides: Partial<OperationalA2aOutcomeCounts> = {}): OperationalA2aOutcomeCounts {
    return { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0, ...overrides };
}

function summaryFixture(overrides: Partial<OperationalA2aSummary> = {}): OperationalA2aSummary {
    return {
        window: WINDOW,
        totals: {
            inbound: {
                ...counts({ success: 2, failed: 1, refused: 1, total: 4 }),
                avgDurationMs: 40,
                p95DurationMs: 200,
                durationUnmeasured: 0,
            },
            outbound: {
                ...counts({ success: 1, cancelled: 1, total: 2 }),
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 2,
            },
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byOperation: { 'inbound/send': 2, 'outbound/send': 1 },
                inbound: counts({ success: 2, total: 2 }),
                outbound: counts({ success: 1, total: 1 }),
            },
            {
                timestamp: '2026-11-17T10:01:00.000Z',
                byOperation: { 'inbound/send': 2, 'outbound/cancel': 1 },
                inbound: counts({ failed: 1, refused: 1, total: 2 }),
                outbound: counts({ cancelled: 1, total: 1 }),
            },
        ],
        rows: [
            {
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                member: 'proj-coder',
                reason: null,
                total: 2,
                avgDurationMs: 20,
                p95DurationMs: 30,
                durationUnmeasured: 0,
                lastRecordedAt: '2026-11-17T10:03:00.000Z',
            },
            {
                direction: 'outbound',
                operation: 'subscribe',
                outcome: 'cancelled',
                member: null,
                reason: null,
                total: 1,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 1,
                lastRecordedAt: null,
            },
        ],
        legacy: { messageReceived: 2, taskCancelled: 1 },
        coverage: {
            label: 'Coverage: A2A request counts cover directional a2a.request.completed telemetry only',
            notes: [
                'A2A request counts cover only directional a2a.request.completed rows; earlier a2a.message.received and a2a.task.cancelled rows are partial legacy coverage and are not request counts.',
            ],
        },
        inbox: { queued: 1, claimed: 0, delivered: 4, failed: 2, total: 7 },
        recordedSince: '2026-11-01T00:00:00.000Z',
        retention: {
            label: 'Retention: counts reflect retained system_events ledger rows only (default cap 10,000 rows per prefix)',
            notes: [
                'Rows without a measured duration are counted in outcomes but excluded from average and p95 latency.',
            ],
        },
        ...overrides,
    };
}

function mockJsonFetch(requests: string[], response: () => Response): typeof fetch {
    return Object.assign(
        async (input: string | URL | Request) => {
            const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            requests.push(rawUrl);
            return response();
        },
        { preconnect: () => {} },
    ) as unknown as typeof fetch;
}

describe('A2aTab (1667 R3/R4)', () => {
    test('cooperation sequence follows the shell range and diagnostics reads only after opening', async () => {
        const requests: string[] = [];
        const auth = { envName: 'TOKEN', tokenPresent: true };
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const url = input instanceof Request ? input.url : String(input);
                    requests.push(url);
                    const path = new URL(url).pathname;
                    if (path.endsWith('/integrations/status'))
                        return Response.json({
                            generatedAt: WINDOW.since,
                            gateway: { served: false },
                            mcp: {
                                enabled: false,
                                path: '/mcp',
                                url: null,
                                auth,
                                protocolVersion: '2026-07-28',
                                tools: [],
                                resources: [],
                            },
                            a2a: { enabled: true, basePath: '/a2a', auth, members: [] },
                        });
                    if (path.endsWith('/a2a/timeline')) {
                        const params = new URL(url).searchParams;
                        if (params.get('kind') === 'request') {
                            return params.has('cursor')
                                ? Response.json({ messages: [{ id: 'in-range' }], nextCursor: null })
                                : Response.json({ messages: [], nextCursor: 'next' });
                        }
                        return Response.json({ messages: [], nextCursor: null });
                    }
                    if (path.endsWith('/a2a/requests'))
                        return Response.json([
                            {
                                messageId: 'in-range',
                                requestKey: 'a2a:new',
                                status: 'delivered',
                                runId: null,
                                taskId: null,
                                outcome: null,
                            },
                            {
                                messageId: 'out-of-range',
                                requestKey: 'a2a:old',
                                status: 'delivered',
                                runId: null,
                                taskId: null,
                                outcome: null,
                            },
                        ]);
                    if (path.endsWith('/events/history')) return Response.json({ events: [] });
                    if (path.endsWith('/integrations/usage')) {
                        if (!new URL(url).searchParams.has('since'))
                            return new Response('unavailable', { status: 500 });
                        return Response.json({
                            tools: [],
                            resources: [],
                            byActor: [],
                            authDenied: [{ surface: 'a2a', reason: 'missing', count: 2 }],
                            a2a: [{ member: 'coder', received: 3, replayed: 1, conflict: 0, cancelled: 0 }],
                            failureClusters: [],
                        });
                    }
                    return Response.json(summaryFixture());
                },
                { preconnect: () => {} },
            ) as typeof fetch,
        );
        const view = render(<A2aTab timeRange="4h" />);
        await view.findByTestId('integrations-a2a-sequence-empty');
        expect(view.getByText(/listener is enabled but no member declares an inbound surface/)).toBeTruthy();
        expect(view.getByText(/no member declares an inbound surface/)).toBeTruthy();
        const timeline = requests.find((url) => url.includes('/a2a/timeline'));
        expect(Number(new URL(timeline ?? '').searchParams.get('since'))).toBeGreaterThan(Date.now() - 5 * 3600_000);
        expect(requests.some((url) => url.includes('/integrations/usage'))).toBe(false);
        const details = view.getByText('Diagnostics').closest('details');
        if (!details) throw new Error('Missing diagnostics disclosure');
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle', { bubbles: true }));
        });
        await view.findByTestId('integrations-a2a-usage-members');
        expect(view.getByTestId('integrations-a2a-usage-denials').textContent).toContain('missing');
        expect(view.getByTestId('integrations-a2a-tasks').textContent).toContain('in-range');
        expect(view.getByTestId('integrations-a2a-tasks').textContent).not.toContain('out-of-range');
        expect(requests.some((url) => url.includes('/a2a/timeline') && url.includes('cursor=next'))).toBe(true);
        expect(requests.find((url) => url.includes('/integrations/usage'))).toContain('since=');
        expect(view.getByTestId('a2a-inbound-totals')).toBeTruthy();
        view.rerender(<A2aTab timeRange="all" />);
        await view.findByText('Failed to load A2A diagnostics');
        expect(view.getByTestId('integrations-a2a-sequence-empty')).toBeTruthy();
        expect(view.getByTestId('a2a-inbound-totals')).toBeTruthy();
    });

    test('renders loading skeleton, then direction totals, charts, coverage, legacy counts and detail rows', async () => {
        const requests: string[] = [];
        let resolveFetch: ((res: Response) => void) | undefined;
        const pending = new Promise<Response>((resolve) => {
            resolveFetch = resolve;
        });
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    requests.push(rawUrl);
                    return pending;
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<A2aTab timeRange="4h" />);
        expect(view.getByTestId('observability-a2a-loading')).toBeTruthy();

        resolveFetch?.(new Response(JSON.stringify(summaryFixture()), { status: 200 }));

        await waitFor(() => {
            expect(view.getByTestId('observability-a2a-totals')).toBeTruthy();
        });

        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/a2a');
        expect(url.searchParams.get('since')).toBeTruthy();
        expect(url.searchParams.get('until')).toBeTruthy();

        expect(view.getByTestId('a2a-inbound-success').textContent).toContain('2');
        expect(view.getByTestId('a2a-inbound-total').textContent).toContain('4');
        expect(view.getByTestId('a2a-inbound-avg').textContent).toContain('40ms');
        expect(view.getByTestId('a2a-inbound-p95').textContent).toContain('200ms');
        expect(view.getByTestId('a2a-outbound-cancelled').textContent).toContain('1');
        expect(view.getByTestId('a2a-outbound-avg').textContent).toContain('—');
        expect(view.getByTestId('a2a-outbound-p95').textContent).toContain('—');
        expect(view.getByTestId('a2a-outbound-unmeasured').textContent).toContain('2 unmeasured');

        fireEvent.focus(view.getByTestId('observability-a2a-coverage-info'));
        expect(view.getByTestId('observability-a2a-coverage').textContent).toContain('a2a.request.completed');
        fireEvent.focus(view.getByTestId('observability-a2a-coverage-info'));
        expect(view.getByTestId('observability-a2a-coverage').textContent).toContain('legacy coverage');
        expect(view.getByTestId('observability-a2a-retention').textContent).toContain('retained');
        expect(view.getByTestId('observability-a2a-retention').textContent).toContain('excluded from average and p95');
        expect(view.getByTestId('observability-a2a-legacy').textContent).toContain('Legacy partial coverage');
        expect(view.getByTestId('a2a-legacy-message-received').textContent).toContain('a2a.message.received 2');
        expect(view.getByTestId('a2a-legacy-task-cancelled').textContent).toContain('a2a.task.cancelled 1');

        expect(view.container.querySelector('[data-testid="observability-a2a-volume-chart"] svg')).not.toBeNull();

        const table = view.getByTestId('observability-a2a-detail-table');
        expect(table.textContent).toContain('proj-coder');
        expect(table.textContent).toContain('subscribe');
        const unmeasuredRow = view.getByTestId('a2a-row-outbound-subscribe-cancelled-unknown');
        expect(unmeasuredRow.textContent).toContain('—');
    });

    test('an explicit a2a row limit that removed rows in range is labelled partial (1681 R9)', async () => {
        const other = { source: 'events', name: 'task', limit: 10_000, oldestAt: new Date().toISOString() };
        const respond = (trimmed: unknown[]) =>
            setFetchForTesting(mockJsonFetch([], () => Response.json({ ...summaryFixture(), trimmed })));
        respond([other, { ...other, name: 'a2a', limit: 5 }]);
        const view = render(<A2aTab timeRange="all" />);
        await waitFor(() =>
            expect(view.getByTestId('observability-a2a-coverage-info').textContent).toContain('Partial data'),
        );
        fireEvent.focus(view.getByTestId('observability-a2a-coverage-info'));
        const panel = view.getByTestId('observability-a2a-coverage-panel').textContent ?? '';
        expect(panel).toContain('a2a: older rows removed');
        expect(panel).not.toContain('task: older rows removed');
    });

    test('all time range omits since so the domain resolves retained records', async () => {
        const requests: string[] = [];
        setFetchForTesting(
            mockJsonFetch(requests, () => new Response(JSON.stringify(summaryFixture()), { status: 200 })),
        );

        const view = render(<A2aTab timeRange="all" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-a2a-detail-table')).toBeTruthy();
        });
        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.searchParams.has('since')).toBe(false);
        expect(url.searchParams.get('until')).toBeTruthy();
    });

    test('shows a distinct error state when the request fails', async () => {
        setFetchForTesting(
            mockJsonFetch([], () => new Response('ledger unavailable', { status: 500, statusText: 'Server Error' })),
        );

        const view = render(<A2aTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-a2a-error')).toBeTruthy();
        });
        const text = view.getByTestId('observability-a2a-error').textContent ?? '';
        expect(text).toContain('Failed to load operational A2A metrics');
        expect(text).toContain('HTTP 500');
        expect(text).toContain('ledger unavailable');
        expect(view.queryByTestId('observability-a2a-totals')).toBeNull();
        expect(view.queryByTestId('observability-a2a-detail-table')).toBeNull();
    });

    test('empty totals render an honest empty state while keeping coverage, retention and legacy counts', async () => {
        const empty = summaryFixture({
            totals: {
                inbound: { ...counts(), avgDurationMs: null, p95DurationMs: null, durationUnmeasured: 0 },
                outbound: { ...counts(), avgDurationMs: null, p95DurationMs: null, durationUnmeasured: 0 },
            },
            buckets: [
                {
                    timestamp: '2026-11-17T10:00:00.000Z',
                    byOperation: {},
                    inbound: counts(),
                    outbound: counts(),
                },
            ],
            rows: [],
            legacy: { messageReceived: 0, taskCancelled: 0 },
        });
        setFetchForTesting(mockJsonFetch([], () => new Response(JSON.stringify(empty), { status: 200 })));

        const view = render(<A2aTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-a2a-empty')).toBeTruthy();
        });
        expect(view.getByTestId('observability-a2a-empty').textContent).toContain('No A2A requests recorded');
        fireEvent.focus(view.getByTestId('observability-a2a-coverage-info'));
        expect(view.getByTestId('observability-a2a-coverage').textContent).toContain('a2a.request.completed');
        expect(view.getByTestId('observability-a2a-retention').textContent).toContain('Retention:');
        expect(view.getByTestId('a2a-legacy-message-received').textContent).toContain('0');
        expect(view.queryByTestId('observability-a2a-volume-chart')).toBeNull();
        expect(view.queryByTestId('observability-a2a-totals')).toBeNull();
        expect(view.getByTestId('a2a-inbox-failed').textContent).toBe('2');
        expect(view.getByTestId('a2a-inbox-total').textContent).toBe('7');
    });
});

describe('A2aTab helpers', () => {
    test('formatA2aLatency keeps unmeasured values as an em dash, never 0', () => {
        expect(formatA2aLatency(0)).toBe('0ms');
        expect(formatA2aLatency(250)).toBe('250ms');
        expect(formatA2aLatency(null)).toBe('—');
        expect(formatA2aLatency(undefined)).toBe('—');
        expect(formatA2aLatency(Number.NaN)).toBe('—');
    });

    test('a2aVolume stacks both directions by operation; unknown outcomes leave the success rate', () => {
        const { series, chartBuckets } = a2aVolume([
            ...summaryFixture().buckets,
            {
                timestamp: '2026-11-17T10:02:00.000Z',
                byOperation: { 'inbound/send': 1 },
                inbound: counts({ unknown: 1, total: 1 }),
                outbound: counts(),
            },
        ]);
        expect(series.map((entry) => entry.id)).toEqual(['inbound/send', 'outbound/send', 'outbound/cancel']);
        expect(chartBuckets[0]?.v).toEqual({ 'inbound/send': 2, 'outbound/send': 1 });
        expect(chartBuckets[1]?.v).toEqual({ 'inbound/send': 2, 'outbound/cancel': 1 });
        expect(chartBuckets.map((bucket) => bucket.lineValue)).toEqual([100, 0, undefined]);
    });
});
