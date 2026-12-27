import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { OperationalWorkflowSummary } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import WorkflowTab, {
    formatWorkflowLatency,
    shortWorkflowRunId,
    workflowVolume,
} from '../../../src/modules/observability/WorkflowTab';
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

function workflowFixture(overrides: Partial<OperationalWorkflowSummary> = {}): OperationalWorkflowSummary {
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
        workflows: [
            {
                workflowName: 'task-pipeline',
                done: 3,
                failed: 1,
                cancelled: 0,
                nonterminal: 1,
                total: 5,
                avgDurationMs: 42,
                p95DurationMs: 250,
                durationUnmeasured: 1,
                lastStartedAt: '2026-11-17T10:03:00.000Z',
            },
            {
                workflowName: 'unknown',
                done: 0,
                failed: 0,
                cancelled: 0,
                nonterminal: 2,
                total: 2,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 2,
                lastStartedAt: null,
            },
        ],
        recentRuns: [
            {
                id: 'run-1234567890abcdef',
                workflowName: 'task-pipeline',
                relatedTo: 'task:1669',
                status: 'done',
                outcome: 'success',
                startedAt: '2026-11-17T10:03:00.000Z',
                completedAt: '2026-11-17T10:03:01.500Z',
                durationMs: 1500,
            },
            {
                id: 'run-abcdef1234567890',
                workflowName: 'task-pipeline',
                relatedTo: null,
                status: 'running',
                outcome: 'nonterminal',
                startedAt: '2026-11-17T10:04:00.000Z',
                completedAt: null,
                durationMs: null,
            },
        ],
        coverage: {
            label: 'Coverage: workflow volume counts come from durable runs rows (one per run id, current status)',
            notes: ['Workflow lifecycle events remain for diagnostics and are not counted as run volume.'],
        },
        recordedSince: '2026-11-01T00:00:00.000Z',
        retention: {
            label: 'Retention: counts reflect durable runs rows retained in the local project database',
            notes: ['Duration is completed_at minus started_at only for terminal rows.'],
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

describe('WorkflowTab (1668 R2/R3/R4)', () => {
    test('renders loading skeleton, then totals, nonterminal breakdown, chart, workflow and recent-run tables', async () => {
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

        const view = render(<WorkflowTab timeRange="4h" />);
        expect(view.getByTestId('observability-workflow-loading')).toBeTruthy();

        resolveFetch?.(jsonResponse(workflowFixture()));

        await waitFor(() => {
            expect(view.getByTestId('observability-workflow-outcomes')).toBeTruthy();
        });

        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/workflow');
        expect(url.searchParams.get('since')).toBeTruthy();
        expect(url.searchParams.get('until')).toBeTruthy();

        expect(view.getByTestId('workflow-total-done').textContent).toContain('4');
        expect(view.getByTestId('workflow-total-failed').textContent).toContain('2');
        expect(view.getByTestId('workflow-total-cancelled').textContent).toContain('1');
        expect(view.getByTestId('workflow-total-nonterminal').textContent).toContain('3');
        expect(view.getByTestId('workflow-total-all').textContent).toContain('10');
        expect(view.getByTestId('workflow-avg-duration').textContent).toBe('42ms');
        expect(view.getByTestId('workflow-p95-duration').textContent).toBe('250ms');
        expect(view.getByTestId('workflow-unmeasured').textContent).toContain('3');

        const states = view.getByTestId('workflow-nonterminal-states').textContent ?? '';
        expect(states).toContain('running');
        expect(states).toContain('paused');
        expect(states).toContain('interrupted');
        expect(states).toContain('pending');
        expect(states).toContain('unknown');
        expect(view.getByTestId('workflow-nonterminal-running').textContent).toContain('1');
        expect(view.getByTestId('workflow-nonterminal-paused').textContent).toContain('1');
        expect(view.getByTestId('workflow-nonterminal-interrupted').textContent).toContain('1');

        expect(view.getByTestId('observability-workflow-volume-chart')).toBeTruthy();
        fireEvent.focus(view.getByTestId('observability-workflow-coverage-info'));
        expect(view.getByTestId('observability-workflow-coverage').textContent).toContain('durable runs');
        expect(view.getByTestId('observability-workflow-retention').textContent).toContain('completed_at');

        expect(view.getByTestId('observability-workflow-name-table').textContent).toContain('task-pipeline');
        expect(view.getByTestId('workflow-name-row-task-pipeline')).toBeTruthy();
        expect(view.getByTestId('workflow-name-row-unknown')).toBeTruthy();

        expect(view.getByTestId('observability-workflow-recent-runs').textContent).toContain('run-12345678');
        expect(view.getByTestId('workflow-recent-run-id-run-1234567890abcdef').textContent).toBe('run-12345678…');
        expect(view.getByTestId('workflow-recent-run-run-1234567890abcdef').textContent).toContain('1,500');
        expect(view.getByTestId('workflow-recent-run-run-abcdef1234567890').textContent).toContain('—');
        expect(view.getByTestId('workflow-recent-run-run-abcdef1234567890').textContent).toContain('nonterminal');
    });

    test('Trace action on a recent run emits the trace intent with the exact run id', async () => {
        setFetchForTesting(
            Object.assign(async () => jsonResponse(workflowFixture()), {
                preconnect: () => {},
            }) as unknown as typeof fetch,
        );
        const navigations: unknown[] = [];
        const view = render(
            <WorkflowTab
                timeRange="4h"
                onNavigate={(intent) => {
                    navigations.push(intent);
                }}
            />,
        );
        await waitFor(() => {
            expect(view.getByTestId('workflow-recent-run-trace-run-1234567890abcdef')).toBeTruthy();
        });

        const button = view.getByTestId('workflow-recent-run-trace-run-1234567890abcdef');
        expect(button.tagName).toBe('BUTTON');
        expect(button.getAttribute('type')).toBe('button');
        expect(
            button.closest('td') === view.getByTestId('workflow-recent-run-id-run-1234567890abcdef').closest('td'),
        ).toBe(true);
        // The action is an icon with a name, and it opens the docked detail in place.
        expect(button.textContent).toBe('');
        expect(button.querySelector('svg')).not.toBeNull();
        fireEvent.click(button);
        expect(navigations).toEqual([]);
        await waitFor(() => {
            expect(view.getByTestId('workflow-run-drawer').textContent).toContain('run-1234567890abcdef');
        });
        fireEvent.click(view.getByTestId('workflow-run-drawer-open-trace'));
        expect(navigations).toEqual([{ tab: 'trace', runId: 'run-1234567890abcdef' }]);
        fireEvent.click(view.getByTestId('close-workflow-run-drawer'));
        expect(view.queryByTestId('workflow-run-drawer')).toBeNull();

        const headers = [...view.getByTestId('observability-workflow-recent-runs').querySelectorAll('th')];
        expect(headers.map((th) => th.textContent)).toEqual([
            'Workflow',
            'Run',
            'Related to',
            'Status',
            'Outcome',
            'Started',
            'Duration (ms)',
        ]);
        expect(view.getByTestId('workflow-recent-run-related-run-1234567890abcdef').textContent).toBe('task 1669');
        expect(view.getByTestId('workflow-recent-run-related-run-abcdef1234567890').textContent).toBe('—');
    });

    test('renders an error state distinct from the empty state', async () => {
        setFetchForTesting(
            Object.assign(
                async () => new Response('runs plane down', { status: 503, statusText: 'Service Unavailable' }),
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );
        const view = render(<WorkflowTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-workflow-error')).toBeTruthy();
        });
        expect(view.getByTestId('observability-workflow-error').textContent).toContain('HTTP 503');
        expect(view.queryByTestId('observability-workflow-empty')).toBeNull();
        expect(view.queryByTestId('observability-workflow-outcomes')).toBeNull();
    });

    test('zero totals render the honest empty state with coverage and retention still visible', async () => {
        const empty: OperationalWorkflowSummary = workflowFixture({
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
            workflows: [],
            recentRuns: [],
        });
        setFetchForTesting(
            Object.assign(async () => jsonResponse(empty), { preconnect: () => {} }) as unknown as typeof fetch,
        );
        const view = render(<WorkflowTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-workflow-empty')).toBeTruthy();
        });
        expect(view.getByTestId('observability-workflow-empty').textContent).toContain(
            'No workflow runs recorded in this time range.',
        );
        expect(view.queryByTestId('observability-workflow-volume-chart')).toBeNull();
        expect(view.queryByTestId('observability-workflow-outcomes')).toBeNull();
        fireEvent.focus(view.getByTestId('observability-workflow-coverage-info'));
        expect(view.getByTestId('observability-workflow-coverage')).toBeTruthy();
        expect(view.getByTestId('observability-workflow-retention')).toBeTruthy();
    });

    test('unmeasured latency stays an em dash, never a fabricated 0', async () => {
        const fixture = workflowFixture({
            totals: {
                done: 0,
                failed: 0,
                cancelled: 0,
                nonterminal: 2,
                total: 2,
                nonterminalStates: { running: 2, paused: 0, interrupted: 0, pending: 0, unknown: 0 },
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 2,
            },
        });
        setFetchForTesting(
            Object.assign(async () => jsonResponse(fixture), { preconnect: () => {} }) as unknown as typeof fetch,
        );
        const view = render(<WorkflowTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('workflow-avg-duration')).toBeTruthy();
        });
        expect(view.getByTestId('workflow-avg-duration').textContent).toBe('—');
        expect(view.getByTestId('workflow-p95-duration').textContent).toBe('—');

        expect(formatWorkflowLatency(0)).toBe('0ms');
        expect(formatWorkflowLatency(42)).toBe('42ms');
        expect(formatWorkflowLatency(null)).toBe('—');
        expect(formatWorkflowLatency(undefined)).toBe('—');
        expect(formatWorkflowLatency(Number.NaN)).toBe('—');
    });

    test('all range omits since and helper functions map workflow buckets onto outcome series', async () => {
        const requests: string[] = [];
        setFetchForTesting(
            Object.assign(
                async (input: string | URL | Request) => {
                    const rawUrl =
                        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                    requests.push(rawUrl);
                    return jsonResponse(workflowFixture());
                },
                { preconnect: () => {} },
            ) as unknown as typeof fetch,
        );
        const view = render(<WorkflowTab timeRange="all" />);
        await waitFor(() => {
            expect(view.getByTestId('observability-workflow-outcomes')).toBeTruthy();
        });
        const url = new URL(requests[0] ?? '', 'http://localhost');
        expect(url.pathname).toBe('/api/observability/workflow');
        expect(url.searchParams.get('since')).toBeNull();
        expect(url.searchParams.get('until')).toBeTruthy();

        const { series, chartBuckets: buckets } = workflowVolume(workflowFixture().buckets);
        expect(buckets).toHaveLength(2);
        expect(buckets[0]?.v).toEqual({ 'task-pipeline': 4, 'wrapup-pipeline': 1 });
        expect(buckets[1]?.v).toEqual({ 'task-pipeline': 5 });
        // Runs still in flight are not failures: 3 of 4 finished, then 1 of 3.
        expect(buckets.map((bucket) => bucket.lineValue)).toEqual([75, (1 / 3) * 100]);
        expect(series.map((entry) => entry.id)).toEqual(['task-pipeline', 'wrapup-pipeline']);
        expect(shortWorkflowRunId('run-1234567890abcdef')).toBe('run-12345678…');
        expect(shortWorkflowRunId('short')).toBe('short');
    });
});
