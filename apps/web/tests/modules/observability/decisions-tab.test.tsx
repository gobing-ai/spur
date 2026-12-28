import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { DecisionLogListResponse, DecisionLogRow } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import DecisionsTab, { sortDecisionRows } from '../../../src/modules/observability/DecisionsTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

function makeRow(overrides: Partial<DecisionLogRow> = {}): DecisionLogRow {
    return {
        id: 'dcl_1',
        decisionId: 'publish.pr',
        decisionType: 'choice',
        caller: 'cli',
        runId: 'run-alpha-123456',
        workflowName: null,
        nodeId: null,
        wbs: null,
        makerName: 'typesafe',
        makerSource: 'registered',
        catalogLayer: 'bundled',
        catalogSource: '/catalog/decisions',
        minConfidence: 0.8,
        inputKeys: ['pr'],
        evidenceDigest: null,
        outcome: 'accepted',
        value: '"ship"',
        fallbackValue: null,
        source: 'model',
        reason: 'high-confidence',
        confidence: 0.9,
        confidenceLevel: 'HIGH',
        error: null,
        servedModel: null,
        startedAt: '2026-07-04T02:00:00.000Z',
        endedAt: '2026-07-04T02:00:01.000Z',
        durationMs: 1000,
        schemaVersion: 1,
        ...overrides,
    };
}

function makeResponse(rows: DecisionLogRow[]): DecisionLogListResponse {
    return {
        rows,
        summary: { count: rows.length, acceptedRate: 0.5, fallbackRate: 0.5, p95DurationMs: 2500 },
        facets: {
            decisionIds: ['publish.pr', 'task.triage'],
            makers: ['typesafe', 'router'],
            reasons: ['high-confidence', 'no-backend'],
        },
        breakdowns: {
            byMaker: [{ key: 'typesafe', total: 2, accepted: 1, fallback: 1, rejected: 0 }],
            byDecision: [{ key: 'publish.pr', total: 2, accepted: 1, fallback: 1, rejected: 0 }],
            byCaller: [
                { key: 'cli', total: 1, accepted: 1, fallback: 0, rejected: 0 },
                { key: 'workflow', total: 1, accepted: 0, fallback: 1, rejected: 0 },
            ],
            byReason: [
                { key: 'high-confidence', total: 1, accepted: 1, fallback: 0, rejected: 0 },
                { key: 'no-backend', total: 1, accepted: 0, fallback: 1, rejected: 0 },
            ],
        },
        descriptions: { 'publish.pr': 'Whether to publish PR.' },
        nextCursor: null,
    };
}

function mockFetch(onUrl?: (url: URL) => void, payload?: DecisionLogListResponse) {
    const body =
        payload ??
        makeResponse([
            makeRow({
                id: 'dcl_1',
                decisionId: 'publish.pr',
                caller: 'cli',
                runId: 'run-alpha-123456',
                reason: 'high-confidence',
                durationMs: 500,
                startedAt: '2026-07-04T03:00:00.000Z',
            }),
            makeRow({
                id: 'dcl_2',
                decisionId: 'task.triage',
                caller: 'workflow',
                runId: null,
                makerName: 'router',
                outcome: 'fallback',
                reason: 'no-backend',
                durationMs: 2500,
                startedAt: '2026-07-04T01:00:00.000Z',
            }),
        ]);
    setFetchForTesting(
        Object.assign(
            async (input: string | URL | Request) => {
                const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                onUrl?.(new URL(raw, 'http://localhost'));
                return Response.json(body);
            },
            { preconnect: () => {} },
        ) as unknown as typeof fetch,
    );
}

describe('sortDecisionRows', () => {
    test('sorts duration numerically, started chronologically, and puts missing runIds last', () => {
        const rows = [
            makeRow({ id: 'a', durationMs: 200, runId: null, startedAt: '2026-07-04T01:00:00.000Z' }),
            makeRow({ id: 'b', durationMs: 50, runId: 'run-b', startedAt: '2026-07-04T03:00:00.000Z' }),
            makeRow({ id: 'c', durationMs: 1200, runId: 'run-a', startedAt: '2026-07-04T02:00:00.000Z' }),
        ];

        expect(sortDecisionRows(rows, { column: 'durationMs', dir: 'asc' }).map((r) => r.id)).toEqual(['b', 'a', 'c']);
        expect(sortDecisionRows(rows, { column: 'durationMs', dir: 'desc' }).map((r) => r.id)).toEqual(['c', 'a', 'b']);
        expect(sortDecisionRows(rows, { column: 'startedAt', dir: 'desc' }).map((r) => r.id)).toEqual(['b', 'c', 'a']);
        expect(sortDecisionRows(rows, { column: 'runId', dir: 'asc' }).map((r) => r.id)).toEqual(['c', 'b', 'a']);
    });
});

describe('DecisionsTab enhanced table & breakdowns', () => {
    test('renders all four breakdown cards and keeps filters inside the table (no top filter bar)', async () => {
        mockFetch();
        const view = render(
            <MemoryRouter>
                <DecisionsTab timeRange="all" />
            </MemoryRouter>,
        );

        await waitFor(() => expect(view.getAllByTestId('decision-row')).toHaveLength(2));

        // Tab begins directly with the KPI strip (no top filter bar above it)
        const root = view.getByTestId('observability-decisions-tab');
        expect(root.firstElementChild?.getAttribute('data-testid')).toBe('decisions-kpi-strip');

        // Four breakdown cards
        expect(view.getByTestId('decision-breakdown-maker')).toBeTruthy();
        expect(view.getByTestId('decision-breakdown-decision')).toBeTruthy();
        expect(view.getByTestId('decision-breakdown-caller')).toBeTruthy();
        expect(view.getByTestId('decision-breakdown-reason')).toBeTruthy();

        // Filters live inside the table thead
        const table = view.getByTestId('decisions-table');
        const filterRow = within(table).getByTestId('decisions-table-filters');
        expect(within(filterRow).getByLabelText('Decision')).toBeTruthy();
        expect(within(filterRow).getByLabelText('Outcome')).toBeTruthy();
        expect(within(filterRow).getByLabelText('Maker')).toBeTruthy();
        expect(within(filterRow).getByLabelText('Caller')).toBeTruthy();
        expect(within(filterRow).getByLabelText('Filter by run id')).toBeTruthy();
        expect(within(filterRow).getByLabelText('Reason')).toBeTruthy();

        // Caller & Run ID columns render row values
        const rows = within(table).getAllByTestId('decision-row');
        expect(rows[0]?.textContent).toContain('cli');
        expect(rows[0]?.textContent).toContain('run-alpha-12…');
        expect(rows[1]?.textContent).toContain('workflow');
    });

    test('toggles column sorting and updates aria-sort', async () => {
        mockFetch();
        const view = render(
            <MemoryRouter>
                <DecisionsTab timeRange="all" />
            </MemoryRouter>,
        );

        await waitFor(() => expect(view.getAllByTestId('decision-row')).toHaveLength(2));

        const durationBtn = view.container.querySelector('[data-sort-col="durationMs"]') as HTMLButtonElement;
        const durationTh = durationBtn.closest('th');
        expect(durationTh?.getAttribute('aria-sort')).toBe('none');

        fireEvent.click(durationBtn);
        expect(durationTh?.getAttribute('aria-sort')).toBe('ascending');
        expect(view.getAllByTestId('decision-row').map((r) => r.textContent)).toEqual([
            expect.stringContaining('publish.pr'),
            expect.stringContaining('task.triage'),
        ]);

        fireEvent.click(durationBtn);
        expect(durationTh?.getAttribute('aria-sort')).toBe('descending');
        expect(view.getAllByTestId('decision-row').map((r) => r.textContent)).toEqual([
            expect.stringContaining('task.triage'),
            expect.stringContaining('publish.pr'),
        ]);
    });

    test('cross-filters from By Caller and By Reason cards and clears all filters', async () => {
        const urls: URL[] = [];
        mockFetch((url) => urls.push(url));
        const view = render(
            <MemoryRouter>
                <DecisionsTab timeRange="all" />
            </MemoryRouter>,
        );

        await waitFor(() => expect(view.getAllByTestId('decision-row')).toHaveLength(2));

        const callerCard = view.getByTestId('decision-breakdown-caller');
        const workflowBtn = within(callerCard)
            .getAllByTestId('decision-breakdown-caller-row')
            .find((el) => el.textContent?.includes('workflow')) as HTMLButtonElement;
        fireEvent.click(workflowBtn);

        await waitFor(() => expect(urls.at(-1)?.searchParams.get('caller')).toBe('workflow'));

        const reasonCard = view.getByTestId('decision-breakdown-reason');
        const noBackendBtn = within(reasonCard)
            .getAllByTestId('decision-breakdown-reason-row')
            .find((el) => el.textContent?.includes('no-backend')) as HTMLButtonElement;
        fireEvent.click(noBackendBtn);

        await waitFor(() => {
            const last = urls.at(-1)?.searchParams;
            expect(last?.get('caller')).toBe('workflow');
            expect(last?.get('reason')).toBe('no-backend');
        });

        expect(view.getByTestId('decisions-active-filter-count').textContent).toContain('2 active');
        fireEvent.click(view.getByTestId('decisions-clear-filters-btn'));

        await waitFor(() => {
            const last = urls.at(-1)?.searchParams;
            expect(last?.get('caller')).toBeNull();
            expect(last?.get('reason')).toBeNull();
        });
    });

    test('shows stale-server alert on By Caller and By Reason when server omits those fields', async () => {
        const legacyPayload = {
            rows: [makeRow()],
            summary: { count: 1, acceptedRate: 1, fallbackRate: 0, p95DurationMs: 1000 },
            facets: { decisionIds: ['publish.pr'], makers: ['typesafe'] },
            breakdowns: {
                byMaker: [{ key: 'typesafe', total: 1, accepted: 1, fallback: 0, rejected: 0 }],
                byDecision: [{ key: 'publish.pr', total: 1, accepted: 1, fallback: 0, rejected: 0 }],
            },
            descriptions: {},
            nextCursor: null,
        } as unknown as DecisionLogListResponse;
        mockFetch(undefined, legacyPayload);

        const view = render(
            <MemoryRouter>
                <DecisionsTab timeRange="all" />
            </MemoryRouter>,
        );

        await waitFor(() => expect(view.getAllByTestId('decision-row')).toHaveLength(1));

        expect(
            within(view.getByTestId('decision-breakdown-maker')).getAllByTestId('decision-breakdown-maker-row'),
        ).toHaveLength(1);
        expect(
            within(view.getByTestId('decision-breakdown-decision')).getAllByTestId('decision-breakdown-decision-row'),
        ).toHaveLength(1);

        const callerCard = view.getByTestId('decision-breakdown-caller');
        expect(within(callerCard).getByRole('alert').textContent).toContain('rebuild and restart the server');
        expect(callerCard.textContent).not.toContain('No decisions in this window.');

        const reasonCard = view.getByTestId('decision-breakdown-reason');
        expect(within(reasonCard).getByRole('alert').textContent).toContain('rebuild and restart the server');
        expect(reasonCard.textContent).not.toContain('No decisions in this window.');
    });
});
