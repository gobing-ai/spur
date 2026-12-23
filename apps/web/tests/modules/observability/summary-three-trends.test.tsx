import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type {
    ObservabilitySummaryResponse,
    OperationalA2aSummary,
    OperationalMcpSummary,
    OperationalWorkflowSummary,
} from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import ToolUsingTab from '../../../src/modules/history/ToolUsingTab';
import ObservabilityShell from '../../../src/modules/observability/ObservabilityShell';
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
                success: 2,
                failed: 1,
                refused: 0,
                byTool: { sp_task_show: 3 },
                total: 3,
            },
            {
                timestamp: '2026-11-17T10:01:00.000Z',
                success: 1,
                failed: 0,
                refused: 1,
                byTool: { sp_task_show: 2 },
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

function a2aResponse(overrides: Partial<OperationalA2aSummary> = {}): OperationalA2aSummary {
    return {
        window: WINDOW,
        totals: {
            inbound: {
                success: 2,
                failed: 0,
                refused: 1,
                cancelled: 0,
                unknown: 0,
                total: 3,
                avgDurationMs: 20,
                p95DurationMs: 50,
                durationUnmeasured: 0,
            },
            outbound: {
                success: 0,
                failed: 1,
                refused: 0,
                cancelled: 0,
                unknown: 0,
                total: 1,
                avgDurationMs: 10,
                p95DurationMs: 10,
                durationUnmeasured: 0,
            },
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byOperation: { 'inbound/send': 3, 'outbound/send': 1 },
                inbound: { success: 2, failed: 0, refused: 1, cancelled: 0, unknown: 0, total: 3 },
                outbound: { success: 0, failed: 1, refused: 0, cancelled: 0, unknown: 0, total: 1 },
            },
        ],
        rows: [],
        legacy: { messageReceived: 0, taskCancelled: 0 },
        coverage: { label: 'Coverage: A2A request counts cover directional telemetry only', notes: [] },
        inbox: { queued: 1, claimed: 0, delivered: 4, failed: 2, total: 7 },
        recordedSince: '2026-11-01T00:00:00.000Z',
        retention: { label: 'Retention: counts reflect retained system_events ledger rows only', notes: [] },
        ...overrides,
    };
}

function emptyA2aResponse(): OperationalA2aSummary {
    const counts = { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0 };
    return a2aResponse({
        totals: {
            inbound: { ...counts, avgDurationMs: null, p95DurationMs: null, durationUnmeasured: 0 },
            outbound: { ...counts, avgDurationMs: null, p95DurationMs: null, durationUnmeasured: 0 },
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byOperation: {},
                inbound: counts,
                outbound: counts,
            },
        ],
    });
}

function workflowResponse(overrides: Partial<OperationalWorkflowSummary> = {}): OperationalWorkflowSummary {
    return {
        window: WINDOW,
        totals: {
            done: 4,
            failed: 2,
            cancelled: 1,
            nonterminal: 3,
            total: 10,
            nonterminalStates: { running: 1, paused: 1, interrupted: 1, pending: 0, unknown: 0 },
            avgDurationMs: 42,
            p95DurationMs: 250,
            durationUnmeasured: 3,
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byWorkflow: { 'task-pipeline': 4, 'wrapup-pipeline': 1 },
                done: 3,
                failed: 1,
                cancelled: 0,
                nonterminal: 1,
                total: 5,
            },
            {
                timestamp: '2026-11-17T10:01:00.000Z',
                byWorkflow: { 'task-pipeline': 5 },
                done: 1,
                failed: 1,
                cancelled: 1,
                nonterminal: 2,
                total: 5,
            },
        ],
        workflows: [],
        recentRuns: [],
        coverage: {
            label: 'Coverage: workflow volume counts come from durable runs rows (one per run id, current status)',
            notes: ['Workflow lifecycle events are not counted as run volume.'],
        },
        recordedSince: '2026-11-01T00:00:00.000Z',
        retention: {
            label: 'Retention: counts reflect durable runs rows retained in the local project database',
            notes: ['Duration is completed_at minus started_at only for terminal rows.'],
        },
        ...overrides,
    };
}

function emptyWorkflowResponse(): OperationalWorkflowSummary {
    return workflowResponse({
        totals: {
            done: 0,
            failed: 0,
            cancelled: 0,
            nonterminal: 0,
            total: 0,
            nonterminalStates: { running: 0, paused: 0, interrupted: 0, pending: 0, unknown: 0 },
            avgDurationMs: null,
            p95DurationMs: null,
            durationUnmeasured: 0,
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byWorkflow: {},
                done: 0,
                failed: 0,
                cancelled: 0,
                nonterminal: 0,
                total: 0,
            },
        ],
    });
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

interface RecordedRequest {
    path: string;
    params: URLSearchParams;
}

function defaultFetch(requests: RecordedRequest[]): typeof fetch {
    return Object.assign(
        async (input: string | URL | Request) => {
            const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            const url = new URL(rawUrl, 'http://localhost');
            requests.push({ path: url.pathname, params: url.searchParams });
            if (url.pathname.endsWith('/observability/summary')) return jsonResponse(summaryResponse());
            if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
            if (url.pathname.endsWith('/observability/a2a')) return jsonResponse(a2aResponse());
            if (url.pathname.endsWith('/observability/workflow')) return jsonResponse(workflowResponse());
            return new Response('not found', { status: 404 });
        },
        { preconnect: () => {} },
    ) as unknown as typeof fetch;
}

function currentWindowRequests(requests: RecordedRequest[], suffix: string): RecordedRequest[] {
    return requests.filter((entry) => entry.path.endsWith(suffix) && entry.params.get('period') !== 'previous');
}

describe('Summary operational trends: MCP + A2A + Workflow (1668 R2/R4)', () => {
    test('renders all three trend cards from one shared window and each navigates to its tab', async () => {
        const requests: RecordedRequest[] = [];
        setFetchForTesting(defaultFetch(requests));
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
            expect(view.getByTestId('summary-a2a-volume-chart')).toBeTruthy();
            expect(view.getByTestId('summary-workflow-volume-chart')).toBeTruthy();
        });
        // Lanes: Workflow spans both columns, then MCP and A2A take one column each.
        const lanes = view.getByTestId('summary-operational-trends');
        expect(lanes.classList.contains('xl:grid-cols-2')).toBe(true);
        expect(
            [...lanes.children].map((card) => [
                card.getAttribute('data-testid'),
                card.classList.contains('xl:col-span-2'),
            ]),
        ).toEqual([
            ['summary-workflow-card', true],
            ['summary-mcp-card', false],
            ['summary-a2a-card', false],
        ]);
        expect(view.getByTestId('summary-workflow-card').textContent).toContain('Workflow Volume Over Time');
        // Bars are split by name; the legend names each part next to the rate line.
        expect(view.getByTestId('summary-workflow-card').textContent).toContain('wrapup-pipeline');
        expect(view.getByTestId('summary-mcp-card').textContent).toContain('sp_task_show');
        expect(view.getByTestId('summary-a2a-card').textContent).toContain('inbound/send');
        expect(view.getByTestId('summary-a2a-card').textContent).toContain('outbound/send');
        for (const surface of ['mcp', 'a2a', 'workflow']) {
            expect(view.getByTestId(`summary-${surface}-card`).textContent).toContain('Success Rate');
            expect(view.getByTestId(`summary-${surface}-volume-chart`).querySelector('svg')?.textContent).toContain(
                '%',
            );
        }

        const summaryRequest = currentWindowRequests(requests, '/observability/summary')[0];
        expect(summaryRequest).toBeDefined();
        for (const suffix of ['/observability/mcp', '/observability/a2a', '/observability/workflow']) {
            const trendRequest = currentWindowRequests(requests, suffix)[0];
            expect(trendRequest).toBeDefined();
            expect(trendRequest?.params.get('since')).toBe(summaryRequest?.params.get('since'));
            expect(trendRequest?.params.get('until')).toBe(summaryRequest?.params.get('until'));
            expect(trendRequest?.params.get('until')).toBeTruthy();
        }

        fireEvent.click(view.getByTestId('summary-mcp-open-tab'));
        fireEvent.click(view.getByTestId('summary-a2a-open-tab'));
        fireEvent.click(view.getByTestId('summary-workflow-open-tab'));
        expect(navigations).toEqual([{ tab: 'mcp' }, { tab: 'a2a' }, { tab: 'workflow' }]);
    });

    test('changing the shared time range refetches all three trends with the new window', async () => {
        const requests: RecordedRequest[] = [];
        setFetchForTesting(defaultFetch(requests));
        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-mcp-volume-chart')).toBeTruthy();
            expect(view.getByTestId('summary-a2a-volume-chart')).toBeTruthy();
            expect(view.getByTestId('summary-workflow-volume-chart')).toBeTruthy();
        });

        view.rerender(<SummaryTab timeRange="1h" />);
        await waitFor(() => {
            expect(currentWindowRequests(requests, '/observability/workflow')).toHaveLength(2);
            expect(currentWindowRequests(requests, '/observability/summary')).toHaveLength(2);
            expect(currentWindowRequests(requests, '/observability/mcp')).toHaveLength(2);
            expect(currentWindowRequests(requests, '/observability/a2a')).toHaveLength(2);
        });

        const summarySince = currentWindowRequests(requests, '/observability/summary').map((entry) =>
            entry.params.get('since'),
        );
        expect(summarySince[0]).toBeTruthy();
        expect(summarySince[1]).toBeTruthy();
        // The 1h window starts strictly later than the 4h window.
        expect(Date.parse(summarySince[1] ?? '')).toBeGreaterThan(Date.parse(summarySince[0] ?? ''));

        for (const suffix of ['/observability/mcp', '/observability/a2a', '/observability/workflow']) {
            const windows = currentWindowRequests(requests, suffix);
            expect(windows).toHaveLength(2);
            expect(windows[1]?.params.get('since')).toBe(summarySince[1]);
            expect(windows[1]?.params.get('until')).toBe(
                currentWindowRequests(requests, '/observability/summary')[1]?.params.get('until'),
            );
        }
    });

    test('each card keeps its own failure and empty state without breaking the other trends', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/summary')) return jsonResponse(summaryResponse());
                    if (url.pathname.endsWith('/observability/mcp')) {
                        return new Response('mcp plane down', { status: 503, statusText: 'Service Unavailable' });
                    }
                    if (url.pathname.endsWith('/observability/a2a')) return jsonResponse(emptyA2aResponse());
                    if (url.pathname.endsWith('/observability/workflow')) return jsonResponse(workflowResponse());
                    return new Response('not found', { status: 404 });
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-mcp-error')).toBeTruthy();
            expect(view.getByTestId('summary-a2a-empty')).toBeTruthy();
            expect(view.getByTestId('summary-workflow-volume-chart')).toBeTruthy();
        });
        expect(view.getByTestId('summary-mcp-error').textContent).toContain('HTTP 503');
        expect(view.queryByTestId('summary-mcp-volume-chart')).toBeNull();
        expect(view.queryByTestId('summary-a2a-volume-chart')).toBeNull();
        expect(view.queryByTestId('observability-summary-error')).toBeNull();
    });

    test('a workflow card failure leaves the MCP and A2A trends rendered', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/summary')) return jsonResponse(summaryResponse());
                    if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
                    if (url.pathname.endsWith('/observability/a2a')) return jsonResponse(a2aResponse());
                    if (url.pathname.endsWith('/observability/workflow')) {
                        return new Response('runs plane down', { status: 500, statusText: 'Internal Server Error' });
                    }
                    return new Response('not found', { status: 404 });
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-workflow-error')).toBeTruthy();
            expect(view.getByTestId('summary-mcp-volume-chart')).toBeTruthy();
            expect(view.getByTestId('summary-a2a-volume-chart')).toBeTruthy();
        });
        expect(view.getByTestId('summary-workflow-error').textContent).toContain('HTTP 500');
        expect(view.queryByTestId('summary-workflow-volume-chart')).toBeNull();
        expect(view.queryByTestId('observability-summary-error')).toBeNull();
    });

    test('zero workflow totals render the honest workflow card empty state', async () => {
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    const url = new URL(rawUrl, 'http://localhost');
                    if (url.pathname.endsWith('/observability/summary')) return jsonResponse(summaryResponse());
                    if (url.pathname.endsWith('/observability/mcp')) return jsonResponse(mcpResponse());
                    if (url.pathname.endsWith('/observability/a2a')) return jsonResponse(a2aResponse());
                    if (url.pathname.endsWith('/observability/workflow')) return jsonResponse(emptyWorkflowResponse());
                    return new Response('not found', { status: 404 });
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );

        const view = render(<SummaryTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('summary-workflow-empty')).toBeTruthy();
        });
        expect(view.getByTestId('summary-workflow-empty').textContent).toContain(
            'No workflow runs recorded in this time range.',
        );
        expect(view.queryByTestId('summary-workflow-volume-chart')).toBeNull();
    });

    test('the shell opens the MCP, A2A and Workflow tabs from the tab query parameter', async () => {
        const cases: Array<{ tab: string; testId: string }> = [
            { tab: 'mcp', testId: 'observability-mcp-tab' },
            { tab: 'a2a', testId: 'observability-a2a-tab' },
            { tab: 'workflow', testId: 'observability-workflow-tab' },
        ];
        for (const entry of cases) {
            const requests: RecordedRequest[] = [];
            setFetchForTesting(defaultFetch(requests));
            const view = render(
                <MemoryRouter initialEntries={[`/board/observability?tab=${entry.tab}`]}>
                    <ObservabilityShell />
                </MemoryRouter>,
            );
            await waitFor(() => {
                expect(view.getByTestId(entry.testId)).toBeTruthy();
            });
            expect(view.container.querySelector(`#observability-tab-panel-${entry.tab}`)).toBeTruthy();
            cleanup();
            resetFetchForTesting();
        }
    });

    test('Histories Tool Using keeps its link to the operational MCP tab', () => {
        const view = render(
            <MemoryRouter initialEntries={['/board/history']}>
                <ToolUsingTab />
            </MemoryRouter>,
        );
        const link = view.getByTestId('history-tool-using-mcp-link');
        expect(link.getAttribute('href')).toBe('/board/observability?tab=mcp');
    });
});
