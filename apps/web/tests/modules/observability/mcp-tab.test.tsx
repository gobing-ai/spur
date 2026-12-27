import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { OperationalMcpSummary } from '@gobing-ai/spur-contracts';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import McpTab, { formatMcpLatency, mcpVolume } from '../../../src/modules/observability/McpTab';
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

function summaryFixture(overrides: Partial<OperationalMcpSummary> = {}): OperationalMcpSummary {
    return {
        window: WINDOW,
        totals: {
            success: 3,
            failed: 1,
            refused: 1,
            total: 5,
            avgDurationMs: 40,
            p95DurationMs: 200,
            durationUnmeasured: 1,
        },
        buckets: [
            {
                timestamp: '2026-11-17T10:00:00.000Z',
                byTool: { sp_task_show: 2, sp_task_list: 1 },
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
        tools: [
            {
                tool: 'sp_task_show',
                success: 3,
                failed: 1,
                refused: 0,
                total: 4,
                avgDurationMs: 40,
                p95DurationMs: 200,
                durationUnmeasured: 0,
                lastCalledAt: '2026-11-17T10:03:00.000Z',
            },
            {
                tool: 'sp_task_update',
                success: 0,
                failed: 0,
                refused: 1,
                total: 1,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 1,
                lastCalledAt: null,
            },
        ],
        recordedSince: '2026-11-01T00:00:00.000Z',
        unattributedFailures: [],
        retention: {
            label: 'Retention: counts reflect retained system_events ledger rows only (default cap 10,000 rows per prefix)',
            notes: [
                'MCP counts reflect only retained system_events ledger rows; older rows may have been pruned by the per-prefix cap.',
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

describe('McpTab (1666 R3/R4)', () => {
    test.each([true, false])('joins catalog rows even when calls are absent (%s)', async (hasCalls) => {
        const auth = { envName: 'TOKEN', tokenPresent: true };
        const tool = (name: string) => ({
            name,
            origin: 'built-in',
            description: name,
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
            inputSchema: { type: 'object' },
        });
        setFetchForTesting(
            Object.assign(
                async (input: Request | string | URL) => {
                    const url = input instanceof Request ? input.url : String(input);
                    if (url.includes('/integrations/status'))
                        return Response.json({
                            generatedAt: WINDOW.since,
                            gateway: { served: false },
                            mcp: {
                                enabled: true,
                                path: '/mcp',
                                url: null,
                                auth,
                                protocolVersion: '2026-07-28',
                                tools: [tool('sp_task_show'), tool('uncalled')],
                                resources: [{ uriTemplate: 'spur://tasks/{wbs}', description: 'Task' }],
                                exposureIssues: [
                                    {
                                        tool: 'duplicate',
                                        file: 'duplicate.yaml',
                                        reason: 'duplicate',
                                        remedy: 'Rename the workflow',
                                    },
                                ],
                            },
                            a2a: { enabled: false, basePath: '/a2a', auth, members: [] },
                        });
                    if (url.includes('/integrations/usage'))
                        return Response.json({
                            tools: [],
                            a2a: [],
                            authDenied: [],
                            failureClusters: [],
                            resources: [{ uri: 'spur://tasks/1698', reads: 3, failures: 1 }],
                            byActor: [{ actor: 'coder', calls: 4, failures: 1 }],
                        });
                    if (url.includes('/events/history')) return Response.json({ events: [] });
                    const summary = summaryFixture();
                    return Response.json(
                        hasCalls ? summary : { ...summary, tools: [], totals: { ...summary.totals, total: 0 } },
                    );
                },
                { preconnect: () => {} },
            ) as typeof fetch,
        );
        const view = render(<McpTab timeRange="4h" />);
        const row = await view.findByTestId('mcp-tool-row-uncalled');
        expect(row.textContent).toContain('built-in');
        expect(row.textContent).toContain('read');
        expect(row.textContent).toContain('—');
        expect(row.querySelector('[data-testid="mcp-tool-name"]')?.getAttribute('title')).toContain('"type": "object"');
        expect(view.getByText('Exposure findings')).toBeTruthy();
        expect(view.getByText(/duplicate.yaml.*Rename the workflow/)).toBeTruthy();
        expect(view.getByTestId('mcp-tool-row-sp_task_show').textContent).not.toContain('Unadvertised');
        if (hasCalls) expect(view.getByTestId('mcp-tool-row-sp_task_update').textContent).toContain('Unadvertised');
        const details = view.getByText('Diagnostics').closest('details');
        if (!details) throw new Error('Missing diagnostics disclosure');
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle', { bubbles: true }));
        });
        await view.findByText('Calls by actor');
        expect(view.getByText('coder')).toBeTruthy();
        expect(view.getByTestId('integrations-mcp-resources').textContent).toContain('spur://tasks/{wbs}');
        expect(view.getByTestId('integrations-mcp-usage-resources').textContent).toContain('spur://tasks/1698');
    });

    test('renders loading skeleton, then outcome summary, dense chart, retention and tool detail', async () => {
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

        const view = render(<McpTab timeRange="4h" />);
        expect(view.getByTestId('observability-mcp-loading')).toBeTruthy();

        resolveFetch?.(new Response(JSON.stringify(summaryFixture()), { status: 200 }));

        await waitFor(() => {
            expect(view.getByTestId('observability-mcp-outcomes')).toBeTruthy();
        });

        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/mcp');
        expect(url.searchParams.get('since')).toBeTruthy();
        expect(url.searchParams.get('until')).toBeTruthy();

        expect(view.getByTestId('mcp-total-success').textContent).toBe('3');
        expect(view.getByTestId('mcp-total-failed').textContent).toBe('1');
        expect(view.getByTestId('mcp-total-refused').textContent).toBe('1');
        expect(view.getByTestId('mcp-total-all').textContent).toBe('5');
        expect(view.getByTestId('mcp-avg-duration').textContent).toBe('40ms');
        expect(view.getByTestId('mcp-p95-duration').textContent).toBe('200ms');

        fireEvent.focus(view.getByTestId('observability-mcp-coverage-info'));
        expect(view.getByTestId('observability-mcp-retention').textContent).toContain('retained');
        fireEvent.focus(view.getByTestId('observability-mcp-coverage-info'));
        expect(view.getByTestId('observability-mcp-retention').textContent).toContain('excluded from average and p95');
        expect(view.getByTestId('observability-mcp-volume-chart')).toBeTruthy();
        expect(view.container.querySelector('[data-testid="observability-mcp-volume-chart"] svg')).not.toBeNull();

        const table = view.getByTestId('observability-mcp-tool-table');
        expect(table.textContent).toContain('sp_task_show');
        expect(table.textContent).toContain('sp_task_update');
        const unmeasuredRow = view.getByTestId('mcp-tool-row-sp_task_update');
        expect(unmeasuredRow.textContent).toContain('sp_task_update');
        expect(unmeasuredRow.textContent).toContain('—');
    });

    test('an explicit mcp row limit that removed rows in range is labelled partial (1681 R9)', async () => {
        const other = { source: 'events', name: 'task', limit: 10_000, oldestAt: new Date().toISOString() };
        const respond = (trimmed: unknown[]) =>
            setFetchForTesting(mockJsonFetch([], () => Response.json({ ...summaryFixture(), trimmed })));
        respond([other, { ...other, name: 'mcp', limit: 5 }]);
        const view = render(<McpTab timeRange="all" />);
        await waitFor(() =>
            expect(view.getByTestId('observability-mcp-coverage-info').textContent).toContain('Partial data'),
        );
        fireEvent.focus(view.getByTestId('observability-mcp-coverage-info'));
        const panel = view.getByTestId('observability-mcp-coverage-panel').textContent ?? '';
        expect(panel).toContain('mcp: older rows removed');
        expect(panel).not.toContain('task: older rows removed');
    });

    test('all time range omits since so the domain resolves retained records', async () => {
        const requests: string[] = [];
        setFetchForTesting(
            mockJsonFetch(requests, () => new Response(JSON.stringify(summaryFixture()), { status: 200 })),
        );

        const view = render(<McpTab timeRange="all" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-mcp-tool-table')).toBeTruthy();
        });
        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.searchParams.has('since')).toBe(false);
        expect(url.searchParams.get('until')).toBeTruthy();
    });

    test('shows a distinct error state when the request fails', async () => {
        setFetchForTesting(
            mockJsonFetch([], () => new Response('ledger unavailable', { status: 500, statusText: 'Server Error' })),
        );

        const view = render(<McpTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-mcp-error')).toBeTruthy();
        });
        const text = view.getByTestId('observability-mcp-error').textContent ?? '';
        expect(text).toContain('Failed to load operational MCP metrics');
        expect(text).toContain('HTTP 500');
        expect(text).toContain('ledger unavailable');
        expect(view.queryByTestId('observability-mcp-outcomes')).toBeNull();
        expect(view.queryByTestId('observability-mcp-tool-table')).toBeNull();
    });

    test('catalog failure preserves calls without unadvertised marks; diagnostics loads on first open', async () => {
        const requests: string[] = [];
        setFetchForTesting(
            Object.assign(
                async (input: Request | URL | string) => {
                    const url = input instanceof Request ? input.url : String(input);
                    requests.push(url);
                    if (url.includes('/integrations/')) return new Response('unavailable', { status: 500 });
                    return Response.json(summaryFixture());
                },
                { preconnect: () => {} },
            ) as typeof fetch,
        );
        const view = render(<McpTab timeRange="4h" />);
        await view.findByText('Failed to load MCP catalog');
        expect(view.getByTestId('mcp-tool-row-sp_task_show').textContent).not.toContain('Unadvertised');
        expect(view.getByTestId('observability-mcp-outcomes')).toBeTruthy();
        expect(requests.some((url) => url.includes('/integrations/usage'))).toBe(false);
        const details = view.getByText('Diagnostics').closest('details');
        if (!details) throw new Error('Missing diagnostics disclosure');
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle', { bubbles: true }));
        });
        await view.findByText('Failed to load MCP diagnostics');
        expect(requests.find((url) => url.includes('/integrations/usage'))).toContain('since=');
        expect(view.getByTestId('observability-mcp-outcomes')).toBeTruthy();
    });

    test('empty totals render an honest empty state with retention and no fabricated chart', async () => {
        const empty = summaryFixture({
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
            tools: [],
            unattributedFailures: [
                { source: 'gateway', tool: 'sp_task_list', reason: 'unknown-project', total: 4, lastAt: WINDOW.since },
            ],
        });
        setFetchForTesting(mockJsonFetch([], () => new Response(JSON.stringify(empty), { status: 200 })));

        const view = render(<McpTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-mcp-empty')).toBeTruthy();
        });
        expect(view.getByTestId('observability-mcp-empty').textContent).toContain('No MCP tool calls recorded');
        fireEvent.focus(view.getByTestId('observability-mcp-coverage-info'));
        expect(view.getByTestId('observability-mcp-retention').textContent).toContain('Retention:');
        expect(view.queryByTestId('observability-mcp-volume-chart')).toBeNull();
        const machineWide = view.getByTestId('observability-mcp-unattributed').textContent ?? '';
        expect(machineWide).toContain('unknown-project');
        expect(machineWide).toContain('sp_task_list');
        expect(view.queryByTestId('observability-mcp-outcomes')).toBeNull();
    });
});

describe('McpTab helpers', () => {
    test('formatMcpLatency keeps unmeasured values as an em dash, never 0', () => {
        expect(formatMcpLatency(0)).toBe('0ms');
        expect(formatMcpLatency(250)).toBe('250ms');
        expect(formatMcpLatency(null)).toBe('—');
        expect(formatMcpLatency(undefined)).toBe('—');
        expect(formatMcpLatency(Number.NaN)).toBe('—');
    });

    test('mcpVolume stacks calls by tool and draws the success rate, with no rate for an idle bucket', () => {
        const { series, chartBuckets: buckets } = mcpVolume([
            ...summaryFixture().buckets,
            { timestamp: '2026-11-17T10:02:00.000Z', success: 0, failed: 0, refused: 0, byTool: {}, total: 0 },
        ]);
        expect(buckets).toHaveLength(3);
        expect(buckets[0]?.v).toEqual({ sp_task_show: 2, sp_task_list: 1 });
        expect(buckets[1]?.v).toEqual({ sp_task_show: 2 });
        expect(buckets.map((bucket) => bucket.lineValue)).toEqual([(2 / 3) * 100, 50, undefined]);
        expect(series.map((entry) => entry.id)).toEqual(['sp_task_show', 'sp_task_list']);
    });
});
