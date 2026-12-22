import type { OperationalWorkflowSummary, OperationalWorkflowVolumeBucket } from '@gobing-ai/spur-contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import {
    type ChartSeries,
    fmtBucketLabel,
    fmtInt,
    fmtMs,
    type StackedColumnBucket,
    StackedColumnsChart,
} from '../history/charts';
import { timeRangeSince } from './ObservabilityFilters';
import type { ObservabilityTabProps } from './tabs';

/** Outcome series rendered in the Workflow operational volume chart (1668 R2/R3). */
export const WORKFLOW_OUTCOME_SERIES: ChartSeries[] = [
    { id: 'done', label: 'Done', color: 'var(--color-spur-success)' },
    { id: 'failed', label: 'Failed', color: 'var(--color-spur-error)' },
    { id: 'cancelled', label: 'Cancelled', color: 'var(--color-spur-info)' },
    { id: 'nonterminal', label: 'Nonterminal', color: 'var(--color-spur-warning)' },
];

const NONTERMINAL_STATES = ['running', 'paused', 'interrupted', 'pending', 'unknown'] as const;

/** Dense workflow outcome buckets → the shared stacked-column chart shape. */
export function toWorkflowChartBuckets(buckets: readonly OperationalWorkflowVolumeBucket[]): StackedColumnBucket[] {
    return buckets.map((bucket) => ({
        id: bucket.timestamp,
        label: fmtBucketLabel(bucket.timestamp),
        v: {
            done: bucket.done,
            failed: bucket.failed,
            cancelled: bucket.cancelled,
            nonterminal: bucket.nonterminal,
        },
    }));
}

/** Measured latency in ms; an unmeasured value stays an em dash, never a fabricated 0. */
export function formatWorkflowLatency(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return fmtMs(value);
}

/** Shortened run id shown in the recent-runs table; the full id stays in the title. */
export function shortWorkflowRunId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/** Dedicated operational Workflow tab: durable run outcomes, latency, per-workflow and recent-run detail (1668 R2/R3/R4). */
export default function WorkflowTab(props: ObservabilityTabProps) {
    const fetchIdRef = useRef(0);
    const [data, setData] = useState<OperationalWorkflowSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const timeRange = props.timeRange ?? '4h';

    useEffect(() => {
        const fetchId = ++fetchIdRef.current;
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        setData(null);

        async function fetchWorkflow() {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange, nowMs);
                const untilIso = new Date(nowMs).toISOString();
                const params = new URLSearchParams();
                if (sinceIso) params.set('since', sinceIso);
                params.set('until', untilIso);
                const url = `${resolveApiUrl()}/observability/workflow?${params.toString()}`;
                const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }), 10_000);
                if (fetchId !== fetchIdRef.current) return;
                if (!res.ok) {
                    const errText = await res.text();
                    throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                }
                const json = (await res.json()) as OperationalWorkflowSummary;
                if (fetchId !== fetchIdRef.current) return;
                setData(json);
                setLoading(false);
            } catch (err: unknown) {
                if (controller.signal.aborted) return;
                if (fetchId !== fetchIdRef.current) return;
                setError(err instanceof Error ? err.message : String(err));
                setLoading(false);
            }
        }

        fetchWorkflow();
        return () => controller.abort();
    }, [timeRange]);

    const chartBuckets = useMemo(() => toWorkflowChartBuckets(data?.buckets ?? []), [data?.buckets]);

    if (loading) {
        return (
            <div
                className="flex flex-col gap-6 animate-pulse"
                data-testid="observability-workflow-tab"
                data-workflow-tab
            >
                <div className="h-24 bg-base-200/60 rounded-xl" data-testid="observability-workflow-loading" />
                <div className="h-64 bg-base-200/60 rounded-xl" />
            </div>
        );
    }

    if (error) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-workflow-error"
                data-workflow-tab
            >
                <span>Failed to load operational workflow metrics: {error}</span>
            </div>
        );
    }

    if (data === null) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-workflow-error"
                data-workflow-tab
            >
                <span>Failed to load operational workflow metrics: empty response</span>
            </div>
        );
    }

    const { totals, workflows, recentRuns, coverage, retention } = data;

    return (
        <div className="flex flex-col gap-6" data-testid="observability-workflow-tab" data-workflow-tab>
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Workflow Runs
                        </h3>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Unique durable workflow runs in the selected window, stacked by outcome
                        </p>
                    </div>
                    <div
                        className="flex flex-col gap-1 text-xs text-base-content/70"
                        data-testid="observability-workflow-retention"
                    >
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-base-content/15 bg-base-100 whitespace-nowrap">
                            <span aria-hidden="true">ℹ️</span>
                            <span>{retention.label}</span>
                        </span>
                        {retention.notes.map((note) => (
                            <span key={note} className="text-[11px] text-base-content/50 font-mono">
                                {note}
                            </span>
                        ))}
                    </div>
                </div>
                <div
                    className="flex flex-col gap-1 text-xs text-base-content/70"
                    data-testid="observability-workflow-coverage"
                >
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-base-content/15 bg-base-100 whitespace-nowrap w-fit">
                        <span aria-hidden="true">⚠️</span>
                        <span>{coverage.label}</span>
                    </span>
                    {coverage.notes.map((note) => (
                        <span key={note} className="text-[11px] text-base-content/50 font-mono">
                            {note}
                        </span>
                    ))}
                </div>
            </div>

            {totals.total === 0 ? (
                <div
                    className="bg-base-200/40 rounded-xl border border-base-content/10 p-12 text-center text-xs text-base-content/50"
                    data-testid="observability-workflow-empty"
                >
                    No workflow runs recorded in this time range.
                </div>
            ) : (
                <>
                    <div
                        className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3"
                        data-testid="observability-workflow-outcomes"
                    >
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Done
                            </span>
                            <div className="text-lg font-bold font-mono text-success" data-testid="workflow-total-done">
                                {fmtInt(totals.done)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Failed
                            </span>
                            <div className="text-lg font-bold font-mono text-error" data-testid="workflow-total-failed">
                                {fmtInt(totals.failed)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Cancelled
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-info"
                                data-testid="workflow-total-cancelled"
                            >
                                {fmtInt(totals.cancelled)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Nonterminal
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-warning"
                                data-testid="workflow-total-nonterminal"
                            >
                                {fmtInt(totals.nonterminal)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Total
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-base-content"
                                data-testid="workflow-total-all"
                            >
                                {fmtInt(totals.total)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Avg latency
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-base-content"
                                data-testid="workflow-avg-duration"
                            >
                                {formatWorkflowLatency(totals.avgDurationMs)}
                            </div>
                            {totals.durationUnmeasured > 0 && (
                                <span
                                    className="text-[10px] text-base-content/50 font-mono block"
                                    data-testid="workflow-unmeasured"
                                >
                                    {totals.durationUnmeasured} unmeasured
                                </span>
                            )}
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                p95 latency
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-base-content"
                                data-testid="workflow-p95-duration"
                            >
                                {formatWorkflowLatency(totals.p95DurationMs)}
                            </div>
                        </div>
                    </div>

                    <div
                        className="flex flex-wrap gap-3 text-[11px] font-mono text-base-content/60"
                        data-testid="workflow-nonterminal-states"
                    >
                        <span>Nonterminal states:</span>
                        {NONTERMINAL_STATES.map((state) => (
                            <span key={state} data-testid={`workflow-nonterminal-${state}`}>
                                <span className="text-base-content/50">{state} </span>
                                <span className="font-semibold text-base-content">
                                    {fmtInt(totals.nonterminalStates[state])}
                                </span>
                            </span>
                        ))}
                    </div>

                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                        <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                Workflow Volume Over Time
                            </h3>
                            <p className="text-xs text-base-content/60 mt-0.5">
                                Workflow runs stacked by outcome (done, failed, cancelled, nonterminal)
                            </p>
                        </div>
                        {chartBuckets.length > 0 ? (
                            <div className="mt-2" data-testid="observability-workflow-volume-chart">
                                <StackedColumnsChart
                                    buckets={chartBuckets}
                                    series={WORKFLOW_OUTCOME_SERIES}
                                    height={240}
                                />
                            </div>
                        ) : (
                            <div
                                className="p-8 text-center text-xs text-base-content/50"
                                data-testid="observability-workflow-chart-empty"
                            >
                                No workflow buckets recorded in this time range.
                            </div>
                        )}
                    </div>

                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Workflow Detail
                        </h3>
                        <div className="overflow-x-auto">
                            <table
                                className="table table-xs w-full font-mono text-xs"
                                data-testid="observability-workflow-name-table"
                            >
                                <thead>
                                    <tr className="border-b border-base-content/10 text-base-content/60">
                                        <th>Workflow</th>
                                        <th className="text-right">Done</th>
                                        <th className="text-right">Failed</th>
                                        <th className="text-right">Cancelled</th>
                                        <th className="text-right">Nonterminal</th>
                                        <th className="text-right">Total</th>
                                        <th className="text-right">Avg (ms)</th>
                                        <th className="text-right">p95 (ms)</th>
                                        <th className="text-right">Last Started</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {workflows.map((row) => (
                                        <tr
                                            key={row.workflowName}
                                            className="hover:bg-base-300/40"
                                            data-testid={`workflow-name-row-${row.workflowName}`}
                                        >
                                            <td className="font-semibold text-base-content">{row.workflowName}</td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {fmtInt(row.done)}
                                            </td>
                                            <td
                                                className={`text-right tabular-nums ${
                                                    row.failed > 0 ? 'text-error font-semibold' : 'text-base-content/80'
                                                }`}
                                            >
                                                {fmtInt(row.failed)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {fmtInt(row.cancelled)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {fmtInt(row.nonterminal)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {fmtInt(row.total)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatWorkflowLatency(row.avgDurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatWorkflowLatency(row.p95DurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/50">
                                                {row.lastStartedAt === null
                                                    ? '—'
                                                    : new Date(row.lastStartedAt).toLocaleString()}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Recent Runs
                        </h3>
                        <div className="overflow-x-auto">
                            <table
                                className="table table-xs w-full font-mono text-xs"
                                data-testid="observability-workflow-recent-runs"
                            >
                                <thead>
                                    <tr className="border-b border-base-content/10 text-base-content/60">
                                        <th>Run</th>
                                        <th>Workflow</th>
                                        <th>Status</th>
                                        <th>Outcome</th>
                                        <th className="text-right">Started</th>
                                        <th className="text-right">Duration</th>
                                        <th />
                                    </tr>
                                </thead>
                                <tbody>
                                    {recentRuns.map((run) => (
                                        <tr
                                            key={run.id}
                                            className="hover:bg-base-300/40"
                                            data-testid={`workflow-recent-run-${run.id}`}
                                        >
                                            <td>
                                                <span
                                                    className="font-semibold text-base-content"
                                                    title={run.id}
                                                    data-testid={`workflow-recent-run-id-${run.id}`}
                                                >
                                                    {shortWorkflowRunId(run.id)}
                                                </span>
                                            </td>
                                            <td className="text-base-content/80">{run.workflowName}</td>
                                            <td className="text-base-content/80">{run.status}</td>
                                            <td className="text-base-content/80">{run.outcome}</td>
                                            <td className="text-right text-base-content/50">
                                                {new Date(run.startedAt).toLocaleString()}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {run.durationMs === null ? '—' : fmtMs(run.durationMs)}
                                            </td>
                                            <td className="text-right">
                                                <button
                                                    type="button"
                                                    className="text-xs font-mono text-spur-accent hover:underline cursor-pointer"
                                                    data-testid={`workflow-recent-run-trace-${run.id}`}
                                                    onClick={() => props.onNavigate?.({ tab: 'trace', runId: run.id })}
                                                >
                                                    Trace
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
