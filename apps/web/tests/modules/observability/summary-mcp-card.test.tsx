import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { ObservabilitySummaryResponse, OperationalMcpSummary } from '@gobing-ai/spur-contracts';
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

function mcpResponse(overrides: Partial<OperationalMcpSummary> = {}): OperationalMcpSummary {
    return {
        window: WINDOW,
        totals: {
            success: 3,
            failed: 1,
            refused: 1,
            total: 5,
            avgDurationMs: 20,
            p95DurationMs: 50,
            durationUnmeasured: 0,
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byTool: { sp_task_show: 3 },
                success: 2,
                failed: 1,
                refused: 0,
                total: 3,
            },
            {
                timestamp: '2026-11-17T10:01:00.000Z',
                byTool: { sp_task_show: 2 },
                success: 1,
                failed: 0,
                refused: 1,
                total: 2,
            },
        ],
        tools: [],
        recordedSince: '2026-11-01T00:00:00.000Z',
        unattributedFailures: [],
        retention: {
            label: 'Retention: counts reflect retained system_events ledger rows only',
            notes: ['Rows without a measured duration are excluded from latency.'],
        },
        ...overrides,
    };
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

describe('SummaryTab MCP volume card (1666 R2/R3)', () => {
    test('shares the summary window, renders the dense outcome chart and navigates to the MCP tab', async () => {
        const requests: Array<{ path: string; params: URLSearchParams }> = [];
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    requests.push({ path: url.pathname, params: url.searchParams });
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
            expect(view.getByTestId('summary-mcp-volume-chart')).toBeTruthy();
        });

        const summaryRequest = requests.find(
            (entry) => entry.path.endsWith('/observability/summary') && entry.params.get('period') !== 'previous',
        );
        const mcpRequest = requests.find((entry) => entry.path.endsWith('/observability/mcp'));
        expect(summaryRequest).toBeDefined();
        expect(mcpRequest).toBeDefined();
        // Same window: since and until match the summary request exactly.
        expect(mcpRequest?.params.get('since')).toBe(summaryRequest?.params.get('since'));
        expect(mcpRequest?.params.get('until')).toBe(summaryRequest?.params.get('until'));
        expect(mcpRequest?.params.get('until')).toBeTruthy();

        fireEvent.click(view.getByTestId('summary-mcp-open-tab'));
        expect(navigations).toEqual([{ tab: 'mcp' }]);
    });

    test('an MCP request failure is shown inside the card and never breaks the summary', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/mcp')) {
                        return new Response('mcp plane down', { status: 503, statusText: 'Service Unavailable' });
                    }
                    return jsonResponse(summaryResponse());
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-mcp-error')).toBeTruthy();
        });
        expect(view.getByTestId('summary-mcp-error').textContent).toContain('HTTP 503');
        expect(view.queryByTestId('observability-summary-error')).toBeNull();
        expect(view.getByTestId('kpi-card-total-events').textContent).toContain('7');
        expect(view.queryByTestId('summary-mcp-volume-chart')).toBeNull();
    });

    test('zero MCP totals render the honest empty card state', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/mcp')) {
                        return jsonResponse(
                            mcpResponse({
                                totals: {
                                    success: 0,
                                    failed: 0,
                                    refused: 0,
                                    total: 0,
                                    avgDurationMs: null,
                                    p95DurationMs: null,
                                    durationUnmeasured: 0,
                                },
                                buckets: [
                                    {
                                        timestamp: '2026-11-17T10:00:00.000Z',
                                        byTool: {},
                                        success: 0,
                                        failed: 0,
                                        refused: 0,
                                        total: 0,
                                    },
                                ],
                            }),
                        );
                    }
                    return jsonResponse(summaryResponse());
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-mcp-empty')).toBeTruthy();
        });
        expect(view.getByTestId('summary-mcp-empty').textContent).toContain('No MCP tool calls recorded');
        expect(view.queryByTestId('summary-mcp-volume-chart')).toBeNull();
    });
});
