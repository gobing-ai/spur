import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import DecisionsTab from '../../../src/modules/observability/DecisionsTab';
import JobsTab from '../../../src/modules/observability/JobsTab';
import ObservabilityShell from '../../../src/modules/observability/ObservabilityShell';
import { capStackedSeries } from '../../../src/modules/observability/SummaryTab';
import { type SystemEventRow, sortEventRows } from '../../../src/modules/observability/SystemEventsTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

function makeFetch(handler: (url: URL) => Response) {
    return Object.assign(
        async (input: string | URL | Request) => {
            const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            return handler(new URL(raw, 'http://localhost'));
        },
        { preconnect: () => {} },
    ) as unknown as typeof fetch;
}

describe('observability performance regressions', () => {
    test('SummaryTab capStackedSeries keeps exact series when <= 12 and collapses extras into Other', () => {
        const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, i + 1]));
        const exact = capStackedSeries([{ timestamp: '2026-09-06T12:00:00.000Z', m: twelve }], (b) => b.m);
        expect(exact.series).toHaveLength(12);
        expect(exact.series.some((s) => s.id === 'Other')).toBe(false);

        const fifteen = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p${i}`, 15 - i]));
        const capped = capStackedSeries([{ timestamp: '2026-09-06T12:00:00.000Z', m: fifteen }], (b) => b.m);
        expect(capped.series).toHaveLength(13);
        expect(capped.series[12]?.id).toBe('Other');
        expect(capped.chartBuckets[0]?.v.Other).toBe(3 + 2 + 1);
    });

    test('SystemEventsTab sortEventRows sorts deterministically with precomputed keys', () => {
        const rows: SystemEventRow[] = [
            { id: '1', eventName: 'b.evt', occurredAt: '2026-09-06T12:00:00.000Z', actor: null, payload: null },
            { id: '2', eventName: 'a.evt', occurredAt: '2026-09-06T12:05:00.000Z', actor: null, payload: null },
            { id: '3', eventName: 'c.evt', occurredAt: 'not-a-date', actor: null, payload: null },
        ];
        expect(sortEventRows(rows, { key: 'time', direction: 'desc' }).map((r) => r.id)).toEqual(['2', '1', '3']);
        expect(sortEventRows(rows, { key: 'time', direction: 'asc' }).map((r) => r.id)).toEqual(['3', '1', '2']);
        expect(sortEventRows(rows, { key: 'event', direction: 'asc' }).map((r) => r.id)).toEqual(['2', '1', '3']);
    });

    test('JobsTab fires a single offset=0 request when filter changes after Load more', async () => {
        const jobUrls: URL[] = [];
        setFetchForTesting(
            makeFetch((url) => {
                if (url.pathname.endsWith('/jobs/schedules')) {
                    return new Response(JSON.stringify({ schedules: [] }), {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    });
                }
                if (url.pathname.endsWith('/jobs')) {
                    jobUrls.push(url);
                    return new Response(
                        JSON.stringify({
                            jobs: [],
                            total: 0,
                            hasMore: url.searchParams.get('offset') === '0',
                            countsByStatus: { all: 200, pending: 0, processing: 0, completed: 190, failed: 10 },
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } },
                    );
                }
                return new Response('not found', { status: 404 });
            }),
        );

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => expect(jobUrls).toHaveLength(1));

        fireEvent.click(view.getByTestId('jobs-load-more-btn'));
        await waitFor(() => expect(jobUrls).toHaveLength(2));
        expect(jobUrls[1]?.searchParams.get('offset')).toBe('100');

        fireEvent.click(view.getByTestId('status-chip-failed'));
        await waitFor(() => expect(jobUrls).toHaveLength(3));
        expect(jobUrls[2]?.searchParams.get('status')).toBe('failed');
        expect(jobUrls[2]?.searchParams.get('offset')).toBe('0');

        // Give React an extra tick to ensure no duplicate fetch fires.
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(jobUrls).toHaveLength(3);
    });

    test('DecisionsTab debounces runId input before issuing API requests', async () => {
        const decisionUrls: URL[] = [];
        setFetchForTesting(
            makeFetch((url) => {
                if (url.pathname.endsWith('/observability/decisions')) {
                    decisionUrls.push(url);
                    return new Response(
                        JSON.stringify({
                            rows: [],
                            summary: { count: 0, acceptedRate: 0, fallbackRate: 0, p95DurationMs: null },
                            facets: { decisionIds: [], makers: [] },
                            nextCursor: null,
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } },
                    );
                }
                return new Response('not found', { status: 404 });
            }),
        );

        const view = render(
            <MemoryRouter>
                <DecisionsTab timeRange="all" />
            </MemoryRouter>,
        );
        await waitFor(() => expect(decisionUrls).toHaveLength(1));

        const input = view.getByLabelText('Filter by run id') as HTMLInputElement;
        // react-dom under happy-dom requires focusIn + change + keyUp for controlled inputs.
        const type = (value: string) => {
            fireEvent.focusIn(input);
            fireEvent.change(input, { target: { value } });
            fireEvent.keyUp(input);
        };
        type('r');
        type('ru');
        type('run-123');

        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(decisionUrls).toHaveLength(1);

        await waitFor(() => expect(decisionUrls).toHaveLength(2));
        expect(decisionUrls[1]?.searchParams.get('run')).toBe('run-123');
    });

    test('ObservabilityShell renders cleanly with liveness bailout intact', async () => {
        setFetchForTesting(
            makeFetch(
                () =>
                    new Response(
                        JSON.stringify({
                            window: {
                                since: '2026-09-06T08:00:00.000Z',
                                until: '2026-09-06T12:00:00.000Z',
                                range: '4h',
                            },
                            kpis: {
                                totalEvents: 0,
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
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } },
                    ),
            ),
        );

        const view = render(
            <MemoryRouter initialEntries={['/board/observability']}>
                <ObservabilityShell />
            </MemoryRouter>,
        );
        await waitFor(() => expect(view.getByTestId('observability-summary-tab')).toBeTruthy());
        expect(view.getByTestId('observability-liveness-chip').textContent).toContain('live tail idle');
    });
});
