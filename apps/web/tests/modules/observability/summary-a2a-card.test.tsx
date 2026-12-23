import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type {
    ObservabilitySummaryResponse,
    OperationalA2aOutcomeCounts,
    OperationalA2aSummary,
} from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import SummaryTab from '../../../src/modules/observability/SummaryTab';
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

function summaryResponse(): ObservabilitySummaryResponse {
    return {
        window: {
            since: '2026-11-17T10:00:00.000Z',
            until: '2026-11-17T10:05:00.000Z',
            range: '4h',
        },
        kpis: {
            totalEvents: 7,
            activeJobs: 0,
            completedJobs: 0,
            failedJobs: 0,
            successRatePct: 0,
            errorEventCount: 0,
            warningEventCount: 0,
        },
        eventVolumeBuckets: [],
        decisionVolumeBuckets: [],
        topEventTypes: [],
        recentErrors: [],
    };
}

function mcpResponse(): unknown {
    return {
        window: WINDOW,
        totals: {
            success: 0,
            failed: 0,
            refused: 0,
            total: 0,
            avgDurationMs: null,
            p95DurationMs: null,
            durationUnmeasured: 0,
        },
        buckets: [],
        tools: [],
        recordedSince: '2026-11-01T00:00:00.000Z',
        unattributedFailures: [],
        retention: { label: 'Retention: counts reflect retained system_events ledger rows only', notes: [] },
    };
}

function counts(overrides: Partial<OperationalA2aOutcomeCounts> = {}): OperationalA2aOutcomeCounts {
    return { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0, ...overrides };
}

function a2aResponse(overrides: Partial<OperationalA2aSummary> = {}): OperationalA2aSummary {
    return {
        window: WINDOW,
        totals: {
            inbound: {
                ...counts({ success: 2, refused: 1, total: 3 }),
                avgDurationMs: 20,
                p95DurationMs: 50,
                durationUnmeasured: 0,
            },
            outbound: {
                ...counts({ success: 1, total: 1 }),
                avgDurationMs: 10,
                p95DurationMs: 10,
                durationUnmeasured: 0,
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
                byOperation: { 'inbound/send': 1 },
                inbound: counts({ refused: 1, total: 1 }),
                outbound: counts(),
            },
        ],
        rows: [],
        legacy: { messageReceived: 0, taskCancelled: 0 },
        coverage: {
            label: 'Coverage: A2A request counts cover directional a2a.request.completed telemetry only',
            notes: [],
        },
        inbox: { queued: 1, claimed: 0, delivered: 4, failed: 2, total: 7 },
        recordedSince: '2026-11-01T00:00:00.000Z',
        retention: { label: 'Retention: counts reflect retained system_events ledger rows only', notes: [] },
        ...overrides,
    };
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

describe('SummaryTab A2A volume card (1667 R2/R3)', () => {
    test('shares the summary window, renders the dense directional chart and navigates to the A2A tab', async () => {
        const requests: Array<{ path: string; params: URLSearchParams }> = [];
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    requests.push({ path: url.pathname, params: url.searchParams });
                    if (url.pathname.endsWith('/observability/a2a')) return jsonResponse(a2aResponse());
                    if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
                    if (url.pathname.endsWith('/observability/summary')) return jsonResponse(summaryResponse());
                    return new Response('not found', { status: 404 });
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const navigations: unknown[] = [];
        const view = render(
            <SummaryTab
                timeRange="4h"
                onNavigate={(intent) => {
                    navigations.push(intent);
                }}
            />,
        );

        await waitFor(() => {
            expect(view.getByTestId('summary-a2a-volume-chart')).toBeTruthy();
        });

        const summaryRequest = requests.find(
            (entry) => entry.path.endsWith('/observability/summary') && entry.params.get('period') !== 'previous',
        );
        const a2aRequest = requests.find((entry) => entry.path.endsWith('/observability/a2a'));
        expect(summaryRequest).toBeDefined();
        expect(a2aRequest).toBeDefined();
        expect(a2aRequest?.params.get('since')).toBe(summaryRequest?.params.get('since'));
        expect(a2aRequest?.params.get('until')).toBe(summaryRequest?.params.get('until'));
        expect(a2aRequest?.params.get('until')).toBeTruthy();

        expect(view.getByTestId('summary-operational-trends')).toBeTruthy();
        expect(view.getByTestId('summary-mcp-card')).toBeTruthy();
        expect(view.container.querySelector('[data-testid="summary-a2a-volume-chart"] svg')).not.toBeNull();

        fireEvent.click(view.getByTestId('summary-a2a-open-tab'));
        expect(navigations).toEqual([{ tab: 'a2a' }]);
    });

    test('an A2A request failure is shown inside the card and never breaks the summary', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/a2a')) {
                        return new Response('a2a plane down', { status: 503, statusText: 'Service Unavailable' });
                    }
                    if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
                    return jsonResponse(summaryResponse());
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-a2a-error')).toBeTruthy();
        });
        expect(view.getByTestId('summary-a2a-error').textContent).toContain('HTTP 503');
        expect(view.queryByTestId('observability-summary-error')).toBeNull();
        expect(view.getByTestId('kpi-card-total-events').textContent).toContain('7');
        expect(view.queryByTestId('summary-a2a-volume-chart')).toBeNull();
    });

    test('zero A2A totals render the honest empty card state', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/a2a')) {
                        return jsonResponse(
                            a2aResponse({
                                totals: {
                                    inbound: {
                                        ...counts(),
                                        avgDurationMs: null,
                                        p95DurationMs: null,
                                        durationUnmeasured: 0,
                                    },
                                    outbound: {
                                        ...counts(),
                                        avgDurationMs: null,
                                        p95DurationMs: null,
                                        durationUnmeasured: 0,
                                    },
                                },
                                buckets: [
                                    {
                                        timestamp: '2026-11-17T10:00:00.000Z',
                                        byOperation: {},
                                        inbound: counts(),
                                        outbound: counts(),
                                    },
                                ],
                            }),
                        );
                    }
                    if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
                    return jsonResponse(summaryResponse());
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-a2a-empty')).toBeTruthy();
        });
        expect(view.getByTestId('summary-a2a-empty').textContent).toContain('No A2A requests recorded');
        expect(view.queryByTestId('summary-a2a-volume-chart')).toBeNull();
    });
});
