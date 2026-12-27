import type { OperationalWorkflowSummary, OperationalWorkflowVolumeBucket } from '@gobing-ai/spur-contracts';
import { PanelRightOpen } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/ui';
import { formatLocalTime } from '../../lib/format';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { fmtInt, fmtMs } from '../history/charts';
import CoverageInfo, { RecordedSince } from './CoverageInfo';
import { timeRangeSince } from './ObservabilityFilters';
import type { ObservabilityTabProps } from './tabs';
import { capStackedSeries, successRate, VolumeCard, type VolumeSeries } from './volume-chart';
import WorkflowRunDrawer from './WorkflowRunDrawer';

const NONTERMINAL_STATES = ['running', 'paused', 'interrupted', 'pending', 'unknown'] as const;

/** Runs per bucket stacked by workflow name; runs still in flight do not count against the rate. */
export function workflowVolume(buckets: readonly OperationalWorkflowVolumeBucket[]): VolumeSeries {
    return capStackedSeries(
        buckets,
        (b) => b.byWorkflow,
        (b) => successRate(b.done, b.total - b.nonterminal),
    );
}

/** `task:1669` → `task 1669`; a run with no recorded object stays an em dash. */
function formatRelatedTo(relatedTo: string | null): string {
    return relatedTo === null ? '—' : relatedTo.replace(':', ' ');
}

/** Measured latency in ms; an unmeasured value stays an em dash, never a fabricated 0. */
export function formatWorkflowLatency(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return fmtMs(value);
}

/** Raw millisecond count without `ms`/`s` postfix for tabular `(ms)` columns. */
function formatDurationMsValue(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return Math.round(value).toLocaleString();
}

function workflowStatusBadgeProps(status: string): { variant: 'outline'; className: string } {
    const base = 'font-mono text-[10px] font-medium lowercase tracking-wide border whitespace-nowrap';
    switch (status) {
        case 'done':
        case 'completed':
        case 'exited':
            return { variant: 'outline', className: `${base} text-success border-success/35 bg-success/10` };
        case 'failed':
        case 'errored':
            return { variant: 'outline', className: `${base} text-error border-error/35 bg-error/10` };
        case 'running':
        case 'pending':
        case 'paused':
        case 'interrupted':
            return { variant: 'outline', className: `${base} text-warning border-warning/35 bg-warning/10` };
        case 'cancelled':
            return { variant: 'outline', className: `${base} text-info border-info/35 bg-info/10` };
        default:
            return { variant: 'outline', className: `${base} text-base-content/70 border-base-content/20` };
    }
}

function workflowOutcomeBadgeVariant(outcome: string): 'success' | 'error' | 'info' | 'warning' | 'ghost' {
    switch (outcome) {
        case 'success':
            return 'success';
        case 'failed':
            return 'error';
        case 'cancelled':
            return 'info';
        case 'nonterminal':
            return 'warning';
        default:
            return 'ghost';
    }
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

    const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
    const closeDrawer = useCallback(() => setSelectedRunId(null), []);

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

    const selectedRun = data?.recentRuns.find((run) => run.id === selectedRunId);
    const volume = useMemo(() => workflowVolume(data?.buckets ?? []), [data?.buckets]);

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

    const { totals, workflows, recentRuns, recordedSince, coverage, retention } = data;

    return (
        <div className="flex flex-col gap-6" data-testid="observability-workflow-tab" data-workflow-tab>
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <div className="flex items-center gap-1">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                Workflow Runs
                            </h3>
                            <CoverageInfo tab="workflow">
                                <RecordedSince since={recordedSince} />
                                <div data-testid="observability-workflow-retention">
                                    <p>{retention.label}</p>
                                    {retention.notes.map((note) => (
                                        <p key={note}>{note}</p>
                                    ))}
                                </div>
                                <div data-testid="observability-workflow-coverage">
                                    <p>{coverage.label}</p>
                                    {coverage.notes.map((note) => (
                                        <p key={note}>{note}</p>
                                    ))}
                                </div>
                            </CoverageInfo>
                        </div>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Unique durable workflow runs in the selected window
                        </p>
                    </div>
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

                    <VolumeCard
                        title="Workflow Volume Over Time"
                        subtitle="Workflow runs stacked by workflow, with success rate over finished runs"
                        volume={volume}
                        showRate
                        emptyText="No workflow buckets recorded in this time range."
                        testIds={{
                            chart: 'observability-workflow-volume-chart',
                            empty: 'observability-workflow-chart-empty',
                        }}
                    />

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
                                                {formatDurationMsValue(row.avgDurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatDurationMsValue(row.p95DurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/50">
                                                {row.lastStartedAt === null ? '—' : formatLocalTime(row.lastStartedAt)}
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
                                        <th>Workflow</th>
                                        <th>Run</th>
                                        <th>Related to</th>
                                        <th>Status</th>
                                        <th>Outcome</th>
                                        <th className="text-right">Started</th>
                                        <th className="text-right">Duration (ms)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recentRuns.map((run) => (
                                        <tr
                                            key={run.id}
                                            className="hover:bg-base-300/40"
                                            data-testid={`workflow-recent-run-${run.id}`}
                                        >
                                            <td className="font-semibold text-base-content">{run.workflowName}</td>
                                            <td>
                                                <span
                                                    className="text-base-content/80"
                                                    title={run.id}
                                                    data-testid={`workflow-recent-run-id-${run.id}`}
                                                >
                                                    {shortWorkflowRunId(run.id)}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="ml-2 align-middle text-spur-accent hover:text-base-content cursor-pointer"
                                                    data-testid={`workflow-recent-run-trace-${run.id}`}
                                                    aria-label={`Trace run ${run.id}`}
                                                    title="Show run details"
                                                    onClick={() => setSelectedRunId(run.id)}
                                                >
                                                    <PanelRightOpen size={14} aria-hidden="true" />
                                                </button>
                                            </td>
                                            <td
                                                className="text-base-content/80"
                                                data-testid={`workflow-recent-run-related-${run.id}`}
                                            >
                                                {formatRelatedTo(run.relatedTo)}
                                            </td>
                                            <td>
                                                <Badge size="xs" {...workflowStatusBadgeProps(run.status)}>
                                                    {run.status}
                                                </Badge>
                                            </td>
                                            <td>
                                                <Badge size="sm" variant={workflowOutcomeBadgeVariant(run.outcome)}>
                                                    {run.outcome}
                                                </Badge>
                                            </td>
                                            <td className="text-right text-base-content/50">
                                                {formatLocalTime(run.startedAt)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatDurationMsValue(run.durationMs)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
            {selectedRun !== undefined && (
                <WorkflowRunDrawer
                    run={{ ...selectedRun, mode: null, agent: null }}
                    onClose={closeDrawer}
                    onNavigate={props.onNavigate}
                />
            )}
        </div>
    );
}
