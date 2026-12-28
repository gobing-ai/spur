import type { DecisionLogListResponse, DecisionLogRow } from '@gobing-ai/spur-contracts';
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCw } from 'lucide-react';
import { type FC, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Badge, Button, CopyValueButton, Input, Loading, Select } from '@/ui';
import { formatDuration, formatLocalTime } from '../../lib/format';
import { sortRowsBy, type TableSort, toggleTableSort } from '../../lib/integration-helpers';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import CoverageInfo, { PartialSourceLines, usePartialSources } from './CoverageInfo';
import { type BreakdownSort, DecisionBreakdownCard } from './DecisionBreakdownCard';
import DecisionDetailDrawer, { decisionTypeBadgeProps, outcomeBadgeVariant } from './DecisionDetailDrawer';
import { timeRangeSince } from './ObservabilityFilters';
import { KpiCard } from './SummaryTab';
import type { ObservabilityTabProps } from './tabs';

type OutcomeFilter = 'all' | 'accepted' | 'fallback' | 'rejected';

export type DecisionTableColumn =
    | 'decisionId'
    | 'outcome'
    | 'value'
    | 'makerName'
    | 'caller'
    | 'runId'
    | 'reason'
    | 'durationMs'
    | 'startedAt';

interface DecisionColumnDef {
    key: DecisionTableColumn;
    label: string;
    align?: 'right';
}

const DECISION_COLUMNS: readonly DecisionColumnDef[] = [
    { key: 'decisionId', label: 'Decision' },
    { key: 'outcome', label: 'Outcome' },
    { key: 'value', label: 'Value' },
    { key: 'makerName', label: 'Maker' },
    { key: 'caller', label: 'Caller' },
    { key: 'runId', label: 'Run ID' },
    { key: 'reason', label: 'Reason' },
    { key: 'durationMs', label: 'Duration(ms)', align: 'right' },
    { key: 'startedAt', label: 'Started' },
];

const DEFAULT_TABLE_SORT: TableSort<DecisionTableColumn> = { column: 'startedAt', dir: 'desc' };

function pct(rate: number): string {
    return `${Math.round(rate * 100)}%`;
}

/** Compact rendered value: parsed JSON is re-stringified compactly, raw text truncates. */
function valueSnippet(value: string | null): string {
    if (value === null || value === '') return '—';
    let text = value;
    try {
        text = JSON.stringify(JSON.parse(value));
    } catch {
        /* raw text */
    }
    return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}

function shortRunId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

function withActiveOption(options: readonly string[], active: string): string[] {
    if (active === '' || options.includes(active)) return [...options];
    return [active, ...options];
}

/** Sort decision invocation rows deterministically with missing values always last. */
export function sortDecisionRows(
    rows: readonly DecisionLogRow[],
    sort: TableSort<DecisionTableColumn> | null,
): DecisionLogRow[] {
    return sortRowsBy(
        rows,
        sort,
        (row, column) => {
            switch (column) {
                case 'startedAt': {
                    const ms = Date.parse(row.startedAt);
                    return Number.isNaN(ms) ? row.startedAt : ms;
                }
                case 'durationMs':
                    return Number.isFinite(row.durationMs) ? row.durationMs : null;
                case 'decisionId':
                    return row.decisionId;
                case 'outcome':
                    return row.outcome;
                case 'value':
                    return row.value;
                case 'makerName':
                    return row.makerName;
                case 'caller':
                    return row.caller;
                case 'runId':
                    return row.runId;
                case 'reason':
                    return row.reason;
            }
        },
        (row) => row.id,
    );
}

const InlineFacetSelect: FC<{
    label: string;
    value: string;
    options: readonly string[];
    descriptions?: Readonly<Record<string, string>>;
    onChange: (next: string) => void;
}> = ({ label, value, options, descriptions, onChange }) => {
    const mergedOptions = withActiveOption(options, value);
    return (
        <Select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            size="xs"
            aria-label={label}
            className="w-full min-w-20 font-normal"
        >
            <option value="">All</option>
            {mergedOptions.map((opt) => (
                <option key={opt} value={opt} title={descriptions?.[opt]}>
                    {opt}
                </option>
            ))}
        </Select>
    );
};

const DecisionTableRow: FC<{
    row: DecisionLogRow;
    description?: string;
    onOpen: (row: DecisionLogRow, opener: HTMLTableRowElement) => void;
}> = memo(({ row, description, onOpen }) => (
    <tr
        tabIndex={0}
        aria-haspopup="dialog"
        className="hover:bg-base-200/70 cursor-pointer border-base-content/10 focus:outline-none focus:bg-base-200/70"
        onClick={(e) => onOpen(row, e.currentTarget)}
        onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpen(row, e.currentTarget);
            }
        }}
        data-testid="decision-row"
    >
        <td className="font-mono text-xs font-semibold whitespace-nowrap" title={description}>
            <span className="inline-flex items-center gap-1.5">
                {row.decisionType && (
                    <Badge size="xs" {...decisionTypeBadgeProps(row.decisionType)} data-testid="decision-type-tag">
                        {row.decisionType}
                    </Badge>
                )}
                <span>{row.decisionId}</span>
            </span>
        </td>
        <td>
            <Badge variant={outcomeBadgeVariant(row.outcome)} size="sm">
                {row.outcome}
            </Badge>
        </td>
        <td className="font-mono text-xs max-w-[16rem] truncate" title={row.value ?? ''}>
            {valueSnippet(row.value)}
        </td>
        <td className="text-xs whitespace-nowrap">{row.makerName ?? '—'}</td>
        <td className="whitespace-nowrap">
            <Badge variant="outline" size="xs" className="font-mono text-[10px]">
                {row.caller}
            </Badge>
        </td>
        <td className="font-mono text-xs whitespace-nowrap">
            {row.runId ? (
                <span className="inline-flex items-center gap-1">
                    <span title={row.runId}>{shortRunId(row.runId)}</span>
                    <CopyValueButton value={row.runId} label="run id" />
                </span>
            ) : (
                <span className="text-base-content/50">—</span>
            )}
        </td>
        <td className="text-xs text-base-content/60 whitespace-nowrap">{row.reason ?? '—'}</td>
        <td className="text-right font-mono text-xs tabular-nums">
            {Number.isFinite(row.durationMs) ? Math.round(row.durationMs).toLocaleString() : '—'}
        </td>
        <td className="text-xs text-base-content/60 whitespace-nowrap">{formatLocalTime(row.startedAt)}</td>
    </tr>
));

/** Caller values the decisions API accepts (apps/server observability route validation). */
const DECISION_CALLERS = ['cli', 'workflow', 'gate', 'executor', 'mcp'];

/** Board Decisions tab (task 1100 §3.6): decision log KPIs, 4 breakdowns, inline-filterable sortable table. */
export default function DecisionsTab({ timeRange, onNavigate }: ObservabilityTabProps) {
    const [searchParams] = useSearchParams();
    const [data, setData] = useState<DecisionLogListResponse | null>(null);
    const [rows, setRows] = useState<DecisionLogRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [outcome, setOutcome] = useState<OutcomeFilter>('all');
    const [decisionId, setDecisionId] = useState(() => searchParams.get('decision') ?? '');
    const [maker, setMaker] = useState('');
    const [caller, setCaller] = useState('');
    const [reason, setReason] = useState('');
    const [runId, setRunId] = useState('');
    const [debouncedRunId, setDebouncedRunId] = useState('');
    const [selected, setSelected] = useState<DecisionLogRow | null>(null);
    const [breakdownSort, setBreakdownSort] = useState<BreakdownSort>('volume');
    const [sort, setSort] = useState<TableSort<DecisionTableColumn>>(DEFAULT_TABLE_SORT);
    // Bumped by the Refresh / Retry buttons (DESIGN.md:462-466); see `listQuery`.
    const [refreshKey, setRefreshKey] = useState(0);
    const fetchIdRef = useRef(0);
    const loadOlderAbortRef = useRef<AbortController | null>(null);
    const nextCursorRef = useRef<string | null>(null);
    const openerRef = useRef<HTMLTableRowElement | null>(null);

    useEffect(() => {
        const handle = window.setTimeout(() => {
            setDebouncedRunId(runId);
        }, 250);
        return () => window.clearTimeout(handle);
    }, [runId]);

    /** Open a row's drawer, remembering the activating row for focus return (DESIGN.md:493). */
    const openDetail = useCallback((row: DecisionLogRow, opener: HTMLTableRowElement) => {
        openerRef.current = opener;
        setSelected(row);
    }, []);

    const closeDrawer = useCallback(() => {
        setSelected(null);
        openerRef.current?.focus();
    }, []);

    const activeFilterCount =
        (outcome !== 'all' ? 1 : 0) +
        (decisionId !== '' ? 1 : 0) +
        (maker !== '' ? 1 : 0) +
        (caller !== '' ? 1 : 0) +
        (reason !== '' ? 1 : 0) +
        (runId.trim() !== '' ? 1 : 0);

    const clearFilters = useCallback(() => {
        setOutcome('all');
        setDecisionId('');
        setMaker('');
        setCaller('');
        setReason('');
        setRunId('');
        setDebouncedRunId('');
    }, []);

    /**
     * The list fetch's inputs. `generation` makes a Refresh click a real input to the effect
     * (same idiom as FeatureDetail's `loadTarget`): it refetches with the current filters.
     */
    const listQuery = useMemo(
        () => ({
            timeRange,
            outcome,
            decisionId,
            maker,
            caller,
            reason,
            runId: debouncedRunId,
            generation: refreshKey,
        }),
        [timeRange, outcome, decisionId, maker, caller, reason, debouncedRunId, refreshKey],
    );

    useEffect(() => {
        const { timeRange, outcome, decisionId, maker, caller, reason, runId } = listQuery;
        const controller = new AbortController();
        const fetchId = ++fetchIdRef.current;
        loadOlderAbortRef.current?.abort();
        loadOlderAbortRef.current = null;
        setLoading(true);
        setLoadingOlder(false);
        setError(null);

        (async () => {
            try {
                const params = new URLSearchParams();
                const since = timeRangeSince(timeRange);
                if (since) params.set('since', since);
                if (outcome !== 'all') params.set('outcome', outcome);
                if (decisionId !== '') params.set('decision', decisionId);
                if (maker !== '') params.set('maker', maker);
                if (caller !== '') params.set('caller', caller);
                if (reason !== '') params.set('reason', reason);
                if (runId !== '') params.set('run', runId);
                params.set('limit', '100');

                const res = await fetchWithTimeout(
                    new Request(`${resolveApiUrl()}/observability/decisions?${params.toString()}`, {
                        signal: controller.signal,
                    }),
                );
                if (!res.ok) {
                    const text = await res.text();
                    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
                }
                const payload = (await res.json()) as DecisionLogListResponse;
                if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                setRows(payload.rows);
                setData(payload);
                nextCursorRef.current = payload.nextCursor;
            } catch (err) {
                if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                setError(err instanceof Error ? err.message : String(err));
            } finally {
                if (!controller.signal.aborted && fetchId === fetchIdRef.current) setLoading(false);
            }
        })();

        return () => {
            controller.abort();
            loadOlderAbortRef.current?.abort();
            loadOlderAbortRef.current = null;
        };
    }, [listQuery]);

    const loadOlder = async () => {
        if (nextCursorRef.current === null || loadingOlder) return;
        const fetchId = fetchIdRef.current;
        loadOlderAbortRef.current?.abort();
        const controller = new AbortController();
        loadOlderAbortRef.current = controller;
        setLoadingOlder(true);
        try {
            const params = new URLSearchParams();
            const since = timeRangeSince(timeRange);
            if (since) params.set('since', since);
            if (outcome !== 'all') params.set('outcome', outcome);
            if (decisionId !== '') params.set('decision', decisionId);
            if (maker !== '') params.set('maker', maker);
            if (caller !== '') params.set('caller', caller);
            if (reason !== '') params.set('reason', reason);
            if (debouncedRunId !== '') params.set('run', debouncedRunId);
            params.set('limit', '100');
            params.set('before', nextCursorRef.current);
            const res = await fetchWithTimeout(
                new Request(`${resolveApiUrl()}/observability/decisions?${params.toString()}`, {
                    signal: controller.signal,
                }),
            );
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const payload = (await res.json()) as DecisionLogListResponse;
            if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
            setRows((prev) => [...prev, ...payload.rows]);
            nextCursorRef.current = payload.nextCursor;
        } catch (err) {
            if (!controller.signal.aborted && fetchId === fetchIdRef.current) {
                setError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (!controller.signal.aborted && fetchId === fetchIdRef.current) setLoadingOlder(false);
            if (loadOlderAbortRef.current === controller) loadOlderAbortRef.current = null;
        }
    };

    const sortedRows = useMemo(() => sortDecisionRows(rows, sort), [rows, sort]);
    const summary = data?.summary;
    const descriptions = data?.descriptions ?? {};
    const partialDecisions = usePartialSources('decisions', timeRange);
    const staleBreakdownMessage =
        'Breakdowns unavailable from this server version — rebuild and restart the server from this checkout.';
    const breakdownErrorFor = (field: 'byMaker' | 'byDecision' | 'byCaller' | 'byReason'): string | null =>
        error ?? (!loading && data !== null && data.breakdowns?.[field] === undefined ? staleBreakdownMessage : null);

    return (
        <div className="flex flex-col gap-4" data-testid="observability-decisions-tab">
            {/* KPI strip */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="decisions-kpi-strip">
                <KpiCard
                    label="Invocations"
                    value={(summary?.count ?? 0).toLocaleString()}
                    sub="in window"
                    current={0}
                    previous={undefined}
                    testId="kpi-card-decision-invocations"
                />
                <KpiCard
                    label="Accepted"
                    value={pct(summary?.acceptedRate ?? 0)}
                    sub="model answered"
                    current={0}
                    previous={undefined}
                    testId="kpi-card-decision-accepted-rate"
                />
                <KpiCard
                    label="Fallback"
                    value={pct(summary?.fallbackRate ?? 0)}
                    sub="declared fallback used"
                    current={0}
                    previous={undefined}
                    invert
                    testId="kpi-card-decision-fallback-rate"
                />
                <KpiCard
                    label="p95 Duration"
                    value={
                        summary?.p95DurationMs !== null && summary?.p95DurationMs !== undefined
                            ? (formatDuration(summary.p95DurationMs) ?? '—')
                            : '—'
                    }
                    sub="per invocation"
                    current={0}
                    previous={undefined}
                    testId="kpi-card-decision-p95"
                />
            </div>

            {/* Outcome breakdowns: By Maker, By Decision, By Caller, By Reason */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="decisions-breakdowns">
                <DecisionBreakdownCard
                    title="By Maker"
                    rows={data?.breakdowns?.byMaker ?? []}
                    sort={breakdownSort}
                    onSortChange={setBreakdownSort}
                    activeKey={maker}
                    onSelectKey={setMaker}
                    loading={loading}
                    error={breakdownErrorFor('byMaker')}
                    testId="decision-breakdown-maker"
                />
                <DecisionBreakdownCard
                    title="By Decision"
                    rows={data?.breakdowns?.byDecision ?? []}
                    sort={breakdownSort}
                    onSortChange={setBreakdownSort}
                    activeKey={decisionId}
                    onSelectKey={setDecisionId}
                    descriptions={descriptions}
                    loading={loading}
                    error={breakdownErrorFor('byDecision')}
                    testId="decision-breakdown-decision"
                />
                <DecisionBreakdownCard
                    title="By Caller"
                    rows={data?.breakdowns?.byCaller ?? []}
                    sort={breakdownSort}
                    onSortChange={setBreakdownSort}
                    activeKey={caller}
                    onSelectKey={setCaller}
                    loading={loading}
                    error={breakdownErrorFor('byCaller')}
                    testId="decision-breakdown-caller"
                />
                <DecisionBreakdownCard
                    title="By Reason"
                    rows={data?.breakdowns?.byReason ?? []}
                    sort={breakdownSort}
                    onSortChange={setBreakdownSort}
                    activeKey={reason}
                    onSelectKey={setReason}
                    loading={loading}
                    error={breakdownErrorFor('byReason')}
                    testId="decision-breakdown-reason"
                />
            </div>

            {/* Decisions data table with inline filters and column sorting */}
            <div className="rounded-xl border border-base-content/10 bg-base-200/50 shadow-xs overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-base-content/10 bg-base-200 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold uppercase tracking-wider text-base-content/70">
                            Decision Invocations
                        </span>
                        <CoverageInfo tab="decisions" partial={(partialDecisions?.length ?? 0) > 0}>
                            <p>The newest 10,000 decisions are kept.</p>
                            <PartialSourceLines partial={partialDecisions} />
                        </CoverageInfo>
                        {activeFilterCount > 0 && (
                            <>
                                <Badge variant="primary" size="xs" data-testid="decisions-active-filter-count">
                                    {activeFilterCount} active
                                </Badge>
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={clearFilters}
                                    data-testid="decisions-clear-filters-btn"
                                >
                                    Clear filters
                                </Button>
                            </>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-xs text-base-content/50 font-mono">
                            Showing {sortedRows.length} of {summary?.count ?? 0} row(s)
                        </span>
                        <Button
                            variant="ghost"
                            size="xs"
                            disabled={loading}
                            onClick={() => setRefreshKey((k) => k + 1)}
                            aria-label="Refresh decisions"
                            data-testid="decisions-refresh-btn"
                        >
                            <RotateCw className={`size-3.5${loading ? ' animate-spin' : ''}`} aria-hidden="true" />
                            Refresh
                        </Button>
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="table table-sm" data-testid="decisions-table">
                        <thead>
                            <tr className="text-xs text-base-content/60 border-base-content/10">
                                {DECISION_COLUMNS.map((col) => {
                                    const sorted = sort.column === col.key;
                                    const ariaSort = sorted
                                        ? sort.dir === 'desc'
                                            ? 'descending'
                                            : 'ascending'
                                        : 'none';
                                    return (
                                        <th
                                            key={col.key}
                                            scope="col"
                                            aria-sort={ariaSort}
                                            className={`whitespace-nowrap${col.align === 'right' ? ' text-right' : ''}`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setSort((prev) => toggleTableSort(prev, col.key))}
                                                data-sort-col={col.key}
                                                className={`group inline-flex items-center gap-1 cursor-pointer hover:text-base-content transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/60 rounded${
                                                    col.align === 'right' ? ' ml-auto justify-end' : ''
                                                }`}
                                            >
                                                <span>{col.label}</span>
                                                {sorted ? (
                                                    sort.dir === 'desc' ? (
                                                        <ArrowDown className="size-3" aria-hidden="true" />
                                                    ) : (
                                                        <ArrowUp className="size-3" aria-hidden="true" />
                                                    )
                                                ) : (
                                                    <ArrowUpDown
                                                        className="size-3 opacity-30 group-hover:opacity-70 transition-opacity"
                                                        aria-hidden="true"
                                                    />
                                                )}
                                            </button>
                                        </th>
                                    );
                                })}
                            </tr>
                            <tr className="bg-base-200/40 border-base-content/10" data-testid="decisions-table-filters">
                                <th className="py-1.5 px-2">
                                    <InlineFacetSelect
                                        label="Decision"
                                        value={decisionId}
                                        options={data?.facets.decisionIds ?? []}
                                        descriptions={descriptions}
                                        onChange={setDecisionId}
                                    />
                                </th>
                                <th className="py-1.5 px-2">
                                    <Select
                                        value={outcome}
                                        onChange={(e) => setOutcome(e.target.value as OutcomeFilter)}
                                        size="xs"
                                        aria-label="Outcome"
                                        className="w-full min-w-22 font-normal"
                                    >
                                        <option value="all">All</option>
                                        <option value="accepted">accepted</option>
                                        <option value="fallback">fallback</option>
                                        <option value="rejected">rejected</option>
                                    </Select>
                                </th>
                                <th className="py-1.5 px-2" aria-label="Value filter not available" />
                                <th className="py-1.5 px-2">
                                    <InlineFacetSelect
                                        label="Maker"
                                        value={maker}
                                        options={data?.facets.makers ?? []}
                                        onChange={setMaker}
                                    />
                                </th>
                                <th className="py-1.5 px-2">
                                    <InlineFacetSelect
                                        label="Caller"
                                        value={caller}
                                        options={DECISION_CALLERS}
                                        onChange={setCaller}
                                    />
                                </th>
                                <th className="py-1.5 px-2">
                                    <Input
                                        type="text"
                                        placeholder="Filter run…"
                                        aria-label="Filter by run id"
                                        value={runId}
                                        onChange={(e) => setRunId(e.target.value)}
                                        size="xs"
                                        className="w-full min-w-28 font-mono font-normal"
                                    />
                                </th>
                                <th className="py-1.5 px-2">
                                    <InlineFacetSelect
                                        label="Reason"
                                        value={reason}
                                        options={data?.facets.reasons ?? []}
                                        onChange={setReason}
                                    />
                                </th>
                                <th className="py-1.5 px-2" aria-label="Duration filter not available" />
                                <th className="py-1.5 px-2" aria-label="Started filter not available" />
                            </tr>
                        </thead>
                        <tbody>
                            {error ? (
                                <tr>
                                    <td colSpan={DECISION_COLUMNS.length} className="p-4">
                                        <div
                                            className="flex items-center justify-between gap-3 flex-wrap text-xs text-error"
                                            role="alert"
                                            data-testid="decisions-table-error"
                                        >
                                            <span>Failed to load decisions: {error}</span>
                                            <Button
                                                variant="outline"
                                                size="xs"
                                                onClick={() => setRefreshKey((k) => k + 1)}
                                            >
                                                Retry
                                            </Button>
                                        </div>
                                    </td>
                                </tr>
                            ) : loading && rows.length === 0 ? (
                                <tr>
                                    <td colSpan={DECISION_COLUMNS.length}>
                                        <div className="flex items-center justify-center h-32 text-base-content/50 text-sm">
                                            <Loading size="md" />
                                        </div>
                                    </td>
                                </tr>
                            ) : sortedRows.length === 0 ? (
                                <tr>
                                    <td colSpan={DECISION_COLUMNS.length}>
                                        <div
                                            className="p-8 text-center text-sm text-base-content/50"
                                            data-testid="decisions-empty"
                                        >
                                            No decision invocations recorded in this window.
                                            <div className="mt-1 text-xs">
                                                {activeFilterCount > 0 ? (
                                                    <Button
                                                        variant="ghost"
                                                        size="xs"
                                                        onClick={clearFilters}
                                                        className="mt-1"
                                                    >
                                                        Clear filters
                                                    </Button>
                                                ) : timeRange === 'all' ? (
                                                    'No retained invocations yet — run `spur decision run` to record one.'
                                                ) : (
                                                    'Select All in the time range to see older invocations.'
                                                )}
                                            </div>
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                sortedRows.map((row) => (
                                    <DecisionTableRow
                                        key={row.id}
                                        row={row}
                                        description={descriptions[row.decisionId]}
                                        onOpen={openDetail}
                                    />
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                {nextCursorRef.current !== null && rows.length > 0 && (
                    <div className="p-3 border-t border-base-content/10 flex justify-center">
                        <Button
                            variant="outline"
                            size="xs"
                            data-testid="load-older-decisions"
                            onClick={() => void loadOlder()}
                            disabled={loadingOlder}
                        >
                            {loadingOlder ? 'Loading…' : 'Load older'}
                        </Button>
                    </div>
                )}
            </div>

            <DecisionDetailDrawer
                row={selected}
                description={selected ? descriptions[selected.decisionId] : undefined}
                onClose={closeDrawer}
                onNavigate={onNavigate}
            />
        </div>
    );
}
