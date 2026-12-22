import type {
    ObservabilitySummaryResponse,
    OperationalA2aSummary,
    OperationalMcpSummary,
    OperationalWorkflowSummary,
} from '@gobing-ai/spur-contracts';
import { type FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/ui';
import { DeltaBadge as SharedDeltaBadge, KpiCard as SharedKpiCard } from '../../components/ui/KpiCard';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import {
    type ChartSeries,
    fmtBucketLabel,
    fmtInt,
    type StackedColumnBucket,
    StackedColumnsChart,
} from '../history/charts';
import { A2A_OUTCOME_SERIES, toA2aChartBuckets } from './A2aTab';
import { MCP_OUTCOME_SERIES, toMcpChartBuckets } from './McpTab';
import { timeRangeSince } from './ObservabilityFilters';
import type { ObservabilityTabProps } from './tabs';
import { toWorkflowChartBuckets, WORKFLOW_OUTCOME_SERIES } from './WorkflowTab';

function OutcomeLegend({ series }: { series: ChartSeries[] }) {
    return (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-base-content/70">
            {series.map((item) => (
                <span key={item.id} className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-sm" style={{ backgroundColor: item.color }} aria-hidden="true" />
                    {item.label}
                </span>
            ))}
        </div>
    );
}

// ─── Color Palettes ──────────────────────────────────────────────────────────

const PREFIX_COLORS: Record<string, string> = {
    system: '#38bdf8',
    task: '#818cf8',
    feature: '#a78bfa',
    queue: '#f59e0b',
    scheduler: '#10b981',
    rule: '#ec4899',
    agent: '#06b6d4',
    history: '#64748b',
    // A82 1439 R2: the three agent-protocol prefixes read as theme tokens, so the chart follows
    // the active theme instead of pinning a hex value that only fits one canvas.
    mcp: 'var(--color-spur-info)',
    a2a: 'var(--color-spur-success)',
    auth: 'var(--color-spur-error)',
};

const PALETTE = ['#38bdf8', '#818cf8', '#a78bfa', '#f59e0b', '#10b981', '#ec4899', '#06b6d4', '#f43f5e', '#64748b'];

function getPrefixColor(prefix: string): string {
    const direct = PREFIX_COLORS[prefix];
    if (direct) return direct;
    let hash = 0;
    for (let i = 0; i < prefix.length; i++) {
        hash = (hash << 5) - hash + prefix.charCodeAt(i);
        hash |= 0;
    }
    const idx = Math.abs(hash) % PALETTE.length;
    return PALETTE[idx] ?? '#38bdf8';
}

/** The color a prefix renders in (exported for the 1439 R2 mapping assertion). */
export const prefixColor = getPrefixColor;

/** Mean duration in seconds for Top Event Types. Missing durations render as an em dash, never as `0`. */
function formatAvgProcessingSeconds(avgDurationMs: number | null | undefined): string {
    if (avgDurationMs == null || !Number.isFinite(avgDurationMs)) return '—';
    return (avgDurationMs / 1000).toFixed(2);
}

// ─── Delta Badge & KPI Card ──────────────────────────────────────────────────

/** Re-exported with `showNewOnZeroBaseline` enabled for observability summary/decision cards. */
export const DeltaBadge: FC<{ current: number; previous: number | undefined; invert?: boolean }> = (props) => (
    <SharedDeltaBadge {...props} showNewOnZeroBaseline />
);

/** Re-exported shared KPI card with observability zero-baseline "new" badge behavior. */
export const KpiCard: FC<{
    label: string;
    value: string;
    sub: string;
    trend?: number[];
    trendColor?: string;
    current: number;
    previous: number | undefined;
    invert?: boolean;
    testId?: string;
    extra?: React.ReactNode;
}> = (props) => <SharedKpiCard {...props} showNewOnZeroBaseline />;

const MAX_CHART_SERIES = 12;

/** Cap stacked chart series at Top 12 + `Other` when cardinality exceeds 12. */
export function capStackedSeries<T extends { timestamp: string }>(
    buckets: readonly T[],
    getMap: (bucket: T) => Record<string, number>,
    getLineValue?: (bucket: T) => number | undefined,
): { series: ChartSeries[]; chartBuckets: StackedColumnBucket[] } {
    const totals: Record<string, number> = {};
    for (const b of buckets) {
        for (const [k, count] of Object.entries(getMap(b))) {
            totals[k] = (totals[k] ?? 0) + count;
        }
    }
    const sorted = Object.keys(totals).sort((a, b) => (totals[b] ?? 0) - (totals[a] ?? 0));
    const hasOther = sorted.length > MAX_CHART_SERIES;
    const kept = hasOther ? sorted.slice(0, MAX_CHART_SERIES) : sorted;
    const keptSet = new Set(kept);
    const series: ChartSeries[] = kept.map((id) => ({
        id,
        label: id,
        color: getPrefixColor(id),
    }));
    if (hasOther) {
        series.push({ id: 'Other', label: 'Other', color: '#64748b' });
    }
    const chartBuckets: StackedColumnBucket[] = buckets.map((b) => {
        const raw = getMap(b);
        let v = raw;
        if (hasOther) {
            const collapsed: Record<string, number> = {};
            let otherSum = 0;
            for (const [k, count] of Object.entries(raw)) {
                if (keptSet.has(k)) {
                    collapsed[k] = count;
                } else {
                    otherSum += count;
                }
            }
            if (otherSum > 0) collapsed.Other = otherSum;
            v = collapsed;
        }
        const lineValue = getLineValue?.(b);
        return {
            id: b.timestamp,
            label: fmtBucketLabel(b.timestamp),
            v,
            ...(lineValue !== undefined ? { lineValue } : {}),
        };
    });
    return { series, chartBuckets };
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function SummaryTab(props: ObservabilityTabProps) {
    const fetchIdRef = useRef(0);
    const [data, setData] = useState<ObservabilitySummaryResponse | null>(null);
    const [prevData, setPrevData] = useState<ObservabilitySummaryResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [mcpData, setMcpData] = useState<OperationalMcpSummary | null>(null);
    const [mcpLoading, setMcpLoading] = useState(true);
    const [mcpError, setMcpError] = useState<string | null>(null);
    const [a2aData, setA2aData] = useState<OperationalA2aSummary | null>(null);
    const [a2aLoading, setA2aLoading] = useState(true);
    const [a2aError, setA2aError] = useState<string | null>(null);
    const [workflowData, setWorkflowData] = useState<OperationalWorkflowSummary | null>(null);
    const [workflowLoading, setWorkflowLoading] = useState(true);
    const [workflowError, setWorkflowError] = useState<string | null>(null);

    const timeRange = props.timeRange ?? '4h';

    useEffect(() => {
        const fetchId = ++fetchIdRef.current;
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        setMcpLoading(true);
        setMcpError(null);
        setMcpData(null);
        setA2aLoading(true);
        setA2aError(null);
        setA2aData(null);
        setWorkflowLoading(true);
        setWorkflowError(null);
        setWorkflowData(null);

        async function fetchSummary() {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange, nowMs);
                const untilIso = new Date(nowMs).toISOString();

                // 1666 R3: the MCP card shares this window but fetches independently; a failure is
                // shown inside the card and never breaks the summary.
                const mcpParams = new URLSearchParams();
                if (sinceIso) mcpParams.set('since', sinceIso);
                mcpParams.set('until', untilIso);
                const mcpUrl = `${resolveApiUrl()}/observability/mcp?${mcpParams.toString()}`;
                void fetchWithTimeout(new Request(mcpUrl, { signal: controller.signal }), 10_000)
                    .then(async (res) => {
                        if (!res.ok) {
                            const errText = await res.text();
                            throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                        }
                        return (await res.json()) as OperationalMcpSummary;
                    })
                    .then((summary) => {
                        if (fetchId !== fetchIdRef.current) return;
                        setMcpData(summary);
                        setMcpError(null);
                    })
                    .catch((err: unknown) => {
                        if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                        setMcpData(null);
                        setMcpError(err instanceof Error ? err.message : String(err));
                    })
                    .finally(() => {
                        if (fetchId === fetchIdRef.current) setMcpLoading(false);
                    });

                // 1667 R2: the A2A card shares this window but fetches independently; a failure is
                // shown inside the card and never breaks the summary.
                const a2aParams = new URLSearchParams();
                if (sinceIso) a2aParams.set('since', sinceIso);
                a2aParams.set('until', untilIso);
                const a2aUrl = `${resolveApiUrl()}/observability/a2a?${a2aParams.toString()}`;
                void fetchWithTimeout(new Request(a2aUrl, { signal: controller.signal }), 10_000)
                    .then(async (res) => {
                        if (!res.ok) {
                            const errText = await res.text();
                            throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                        }
                        return (await res.json()) as OperationalA2aSummary;
                    })
                    .then((summary) => {
                        if (fetchId !== fetchIdRef.current) return;
                        setA2aData(summary);
                        setA2aError(null);
                    })
                    .catch((err: unknown) => {
                        if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                        setA2aData(null);
                        setA2aError(err instanceof Error ? err.message : String(err));
                    })
                    .finally(() => {
                        if (fetchId === fetchIdRef.current) setA2aLoading(false);
                    });

                // 1668 R2: the Workflow card shares this window but fetches independently; a failure
                // is shown inside the card and never breaks the summary.
                const workflowParams = new URLSearchParams();
                if (sinceIso) workflowParams.set('since', sinceIso);
                workflowParams.set('until', untilIso);
                const workflowUrl = `${resolveApiUrl()}/observability/workflow?${workflowParams.toString()}`;
                void fetchWithTimeout(new Request(workflowUrl, { signal: controller.signal }), 10_000)
                    .then(async (res) => {
                        if (!res.ok) {
                            const errText = await res.text();
                            throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                        }
                        return (await res.json()) as OperationalWorkflowSummary;
                    })
                    .then((summary) => {
                        if (fetchId !== fetchIdRef.current) return;
                        setWorkflowData(summary);
                        setWorkflowError(null);
                    })
                    .catch((err: unknown) => {
                        if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                        setWorkflowData(null);
                        setWorkflowError(err instanceof Error ? err.message : String(err));
                    })
                    .finally(() => {
                        if (fetchId === fetchIdRef.current) setWorkflowLoading(false);
                    });

                let currentUrl = `${resolveApiUrl()}/observability/summary`;
                if (sinceIso) {
                    const params = new URLSearchParams({ since: sinceIso, until: untilIso });
                    currentUrl += `?${params.toString()}`;
                }

                const currentPromise = fetchWithTimeout(new Request(currentUrl, { signal: controller.signal }), 10_000);

                // Previous window request (best-effort)
                let prevPromise: Promise<Response | null> = Promise.resolve(null);
                if (sinceIso) {
                    const sinceMs = new Date(sinceIso).getTime();
                    const widthMs = nowMs - sinceMs;
                    const prevSinceIso = new Date(sinceMs - widthMs).toISOString();
                    const prevUntilIso = sinceIso;
                    const prevParams = new URLSearchParams({
                        since: prevSinceIso,
                        until: prevUntilIso,
                        period: 'previous',
                    });
                    const prevUrl = `${resolveApiUrl()}/observability/summary?${prevParams.toString()}`;
                    prevPromise = fetchWithTimeout(new Request(prevUrl, { signal: controller.signal }), 10_000).catch(
                        () => null,
                    );
                }

                const [currentRes, prevRes] = await Promise.all([currentPromise, prevPromise]);

                if (fetchId !== fetchIdRef.current) return;

                if (!currentRes.ok) {
                    const errText = await currentRes.text();
                    throw new Error(`HTTP ${currentRes.status}: ${errText || currentRes.statusText}`);
                }

                const currentJson = (await currentRes.json()) as ObservabilitySummaryResponse;
                let prevJson: ObservabilitySummaryResponse | null = null;
                if (prevRes?.ok) {
                    try {
                        prevJson = (await prevRes.json()) as ObservabilitySummaryResponse;
                    } catch {
                        // ignore malformed previous window
                    }
                }

                if (fetchId !== fetchIdRef.current) return;

                setData(currentJson);
                setPrevData(prevJson);
                setLoading(false);
            } catch (err: unknown) {
                if (controller.signal.aborted) return;
                if (fetchId !== fetchIdRef.current) return;
                setError(err instanceof Error ? err.message : String(err));
                setLoading(false);
            }
        }

        fetchSummary();

        return () => {
            controller.abort();
        };
    }, [timeRange]);

    // Stacked chart series & buckets derivation (capped at Top 12 + Other)
    const { series, chartBuckets } = useMemo(
        () => capStackedSeries(data?.eventVolumeBuckets ?? [], (b) => b.byPrefix),
        [data?.eventVolumeBuckets],
    );

    // Stacked decision chart series & buckets derivation (capped at Top 12 + Other)
    const { series: decisionSeries, chartBuckets: decisionChartBuckets } = useMemo(
        () =>
            capStackedSeries(
                data?.decisionVolumeBuckets ?? [],
                (b) => b.byDecision,
                (b) => {
                    const accepted = b.byOutcome?.accepted ?? 0;
                    return b.total > 0 ? (accepted / b.total) * 100 : undefined;
                },
            ),
        [data?.decisionVolumeBuckets],
    );

    // Dense MCP outcome buckets → shared stacked-column chart shape.
    const mcpChartBuckets = useMemo(
        () => toMcpChartBuckets(Array.isArray(mcpData?.buckets) ? mcpData.buckets : []),
        [mcpData?.buckets],
    );

    // Dense A2A directional buckets → shared stacked-column chart shape (1667 R2/R3).
    const a2aBuckets = Array.isArray(a2aData?.buckets) ? a2aData.buckets : [];
    const a2aInboundBuckets = useMemo(() => toA2aChartBuckets(a2aBuckets, 'inbound'), [a2aBuckets]);
    const a2aOutboundBuckets = useMemo(() => toA2aChartBuckets(a2aBuckets, 'outbound'), [a2aBuckets]);

    // Dense workflow outcome buckets → shared stacked-column chart shape (1668 R2/R3).
    const workflowChartBuckets = useMemo(
        () => toWorkflowChartBuckets(Array.isArray(workflowData?.buckets) ? workflowData.buckets : []),
        [workflowData?.buckets],
    );

    // Severity distribution aggregates
    const totalSeverity = useMemo(() => {
        const counts = { info: 0, warning: 0, error: 0, unknown: 0 };
        for (const b of data?.eventVolumeBuckets ?? []) {
            counts.info += b.bySeverity.info;
            counts.warning += b.bySeverity.warning;
            counts.error += b.bySeverity.error;
            counts.unknown += b.bySeverity.unknown;
        }
        const sum = counts.info + counts.warning + counts.error + counts.unknown;
        return { counts, sum };
    }, [data?.eventVolumeBuckets]);

    const onNavigate = props.onNavigate;
    const handleNavigateToJob = useCallback(
        (jobId: string) => {
            onNavigate?.({ tab: 'jobs', jobId });
        },
        [onNavigate],
    );

    const handleNavigateToEvent = useCallback(
        (name: string, refId?: string) => {
            onNavigate?.({ tab: 'system-events', eventName: name, runId: refId });
        },
        [onNavigate],
    );

    const handleNavigateToMcp = useCallback(() => {
        onNavigate?.({ tab: 'mcp' });
    }, [onNavigate]);

    const handleNavigateToA2a = useCallback(() => {
        onNavigate?.({ tab: 'a2a' });
    }, [onNavigate]);

    const handleNavigateToWorkflow = useCallback(() => {
        onNavigate?.({ tab: 'workflow' });
    }, [onNavigate]);

    if (loading) {
        return (
            <div className="flex flex-col gap-6 animate-pulse" data-testid="observability-summary-tab" data-summary-tab>
                <div
                    data-testid="observability-summary-skeleton"
                    className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
                >
                    {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-24 bg-base-200/60 rounded-xl" />
                    ))}
                </div>
                <div className="h-64 bg-base-200/60 rounded-xl" />
                <div className="h-64 bg-base-200/60 rounded-xl" />
            </div>
        );
    }

    if (error) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-summary-error"
                data-summary-tab
            >
                <span>Failed to load observability summary: {error}</span>
            </div>
        );
    }

    const kpis = data?.kpis ?? {
        totalEvents: 0,
        activeJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
        successRatePct: 0,
        errorEventCount: 0,
        warningEventCount: 0,
    };
    const prevKpis = prevData?.kpis;

    // `data?.X.map(...)` only guards `data` itself; a malformed summary payload
    // (e.g. a catch-all mock returning `[]`) leaves `eventVolumeBuckets` undefined
    // and crashes on `.map`. Normalize to an array first so the render never throws.
    const volumeBuckets = data?.eventVolumeBuckets ?? [];
    const eventSparkline = volumeBuckets.map((b) => b.total);
    const errorWarningSparkline = volumeBuckets.map((b) => b.bySeverity.error + b.bySeverity.warning);

    return (
        <div className="flex flex-col gap-6" data-testid="observability-summary-tab" data-summary-tab>
            {/* 4 KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                    label="Total Events"
                    value={fmtInt(kpis.totalEvents)}
                    sub="events in window"
                    trend={eventSparkline}
                    trendColor="#38bdf8"
                    current={kpis.totalEvents}
                    previous={prevKpis?.totalEvents}
                    testId="kpi-card-total-events"
                    extra={
                        <div className="flex flex-col items-end gap-1" data-testid="severity-breakdown">
                            <div className="flex flex-wrap items-center justify-end gap-x-2 text-[10px] text-base-content/70 font-mono">
                                <span className="flex items-center gap-1" title={`Info: ${totalSeverity.counts.info}`}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-info inline-block" /> Info:{' '}
                                    {totalSeverity.counts.info.toLocaleString()}
                                </span>
                                <span
                                    className="flex items-center gap-1"
                                    title={`Warning: ${totalSeverity.counts.warning}`}
                                >
                                    <span className="w-1.5 h-1.5 rounded-full bg-warning inline-block" /> Warning:{' '}
                                    {totalSeverity.counts.warning.toLocaleString()}
                                </span>
                                <span
                                    className="flex items-center gap-1"
                                    title={`Error: ${totalSeverity.counts.error}`}
                                >
                                    <span className="w-1.5 h-1.5 rounded-full bg-error inline-block" /> Error:{' '}
                                    {totalSeverity.counts.error.toLocaleString()}
                                </span>
                                <span
                                    className="flex items-center gap-1"
                                    title={`Unknown: ${totalSeverity.counts.unknown}`}
                                >
                                    <span className="w-1.5 h-1.5 rounded-full bg-base-content/30 inline-block" />{' '}
                                    Unknown: {totalSeverity.counts.unknown.toLocaleString()}
                                </span>
                            </div>
                            <div
                                className="w-36 h-1.5 rounded-full bg-base-300 overflow-hidden flex"
                                data-testid="severity-distribution-bar"
                            >
                                {totalSeverity.sum > 0 ? (
                                    <>
                                        {totalSeverity.counts.info > 0 && (
                                            <div
                                                style={{
                                                    width: `${(totalSeverity.counts.info / totalSeverity.sum) * 100}%`,
                                                }}
                                                className="bg-info h-full"
                                                title={`Info: ${totalSeverity.counts.info}`}
                                                data-testid="severity-bar-info"
                                            />
                                        )}
                                        {totalSeverity.counts.warning > 0 && (
                                            <div
                                                style={{
                                                    width: `${(totalSeverity.counts.warning / totalSeverity.sum) * 100}%`,
                                                }}
                                                className="bg-warning h-full"
                                                title={`Warning: ${totalSeverity.counts.warning}`}
                                                data-testid="severity-bar-warning"
                                            />
                                        )}
                                        {totalSeverity.counts.error > 0 && (
                                            <div
                                                style={{
                                                    width: `${(totalSeverity.counts.error / totalSeverity.sum) * 100}%`,
                                                }}
                                                className="bg-error h-full"
                                                title={`Error: ${totalSeverity.counts.error}`}
                                                data-testid="severity-bar-error"
                                            />
                                        )}
                                        {totalSeverity.counts.unknown > 0 && (
                                            <div
                                                style={{
                                                    width: `${(totalSeverity.counts.unknown / totalSeverity.sum) * 100}%`,
                                                }}
                                                className="bg-base-content/20 h-full"
                                                title={`Unknown: ${totalSeverity.counts.unknown}`}
                                                data-testid="severity-bar-unknown"
                                            />
                                        )}
                                    </>
                                ) : (
                                    <div className="w-full h-full bg-base-content/10" />
                                )}
                            </div>
                        </div>
                    }
                />
                <KpiCard
                    label="Active In-Flight Jobs"
                    value={fmtInt(kpis.activeJobs)}
                    sub="pending & processing"
                    current={kpis.activeJobs}
                    previous={prevKpis?.activeJobs}
                    testId="kpi-card-active-jobs"
                />
                <KpiCard
                    label="Success Rate"
                    value={`${kpis.successRatePct}%`}
                    sub={`${kpis.completedJobs} ok / ${kpis.failedJobs} fail`}
                    current={kpis.successRatePct}
                    previous={prevKpis?.successRatePct}
                    testId="kpi-card-success-rate"
                />
                <KpiCard
                    label="Errors & Warnings"
                    value={`${kpis.errorEventCount} / ${kpis.warningEventCount}`}
                    sub="error / warning events"
                    trend={errorWarningSparkline}
                    trendColor="#ef4444"
                    current={kpis.errorEventCount + kpis.warningEventCount}
                    previous={prevKpis ? prevKpis.errorEventCount + prevKpis.warningEventCount : undefined}
                    invert
                    testId="kpi-card-errors-warnings"
                />
            </div>

            {/* Event Volume Trend Stacked Column Chart */}
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                <div className="flex justify-between items-center">
                    <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Event Volume Over Time
                        </h3>
                        <p className="text-xs text-base-content/60 mt-0.5">Distribution stacked by event prefix</p>
                    </div>
                </div>
                {chartBuckets.length > 0 && series.length > 0 ? (
                    <div className="mt-2" data-testid="stacked-event-volume-chart">
                        <StackedColumnsChart buckets={chartBuckets} series={series} height={240} />
                    </div>
                ) : (
                    <div className="p-8 text-center text-xs text-base-content/50" data-testid="empty-chart-fallback">
                        No event activity recorded in this time range.
                    </div>
                )}
            </div>

            {/* Decision Volume Trend Stacked Column Chart */}
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                <div className="flex justify-between items-center">
                    <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Decision Volume Over Time
                        </h3>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Distribution stacked by decision with success rate overlay
                        </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs" data-testid="decision-success-rate-legend">
                        <span className="flex items-center gap-1.5 text-success font-medium">
                            <span className="w-2.5 h-0.5 bg-success inline-block rounded-full" />
                            Success Rate (%)
                        </span>
                    </div>
                </div>
                {decisionChartBuckets.length > 0 && decisionSeries.length > 0 ? (
                    <div className="mt-2" data-testid="stacked-decision-volume-chart">
                        <StackedColumnsChart
                            buckets={decisionChartBuckets}
                            series={decisionSeries}
                            lineColor="#10b981"
                            lineLabel="Success Rate"
                            height={240}
                        />
                    </div>
                ) : (
                    <div
                        className="p-8 text-center text-xs text-base-content/50"
                        data-testid="empty-decision-chart-fallback"
                    >
                        No decision activity recorded in this time range.
                    </div>
                )}
            </div>

            {/* Operational volume trends (J95 R2): Workflow owns a full lane; MCP and A2A share the next */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4" data-testid="summary-operational-trends">
                {/* Workflow Volume Over Time (1668 R2/R3) */}
                <div
                    className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3 xl:col-span-2"
                    data-testid="summary-workflow-card"
                >
                    <div className="flex justify-between items-center">
                        <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                Workflow Volume Over Time
                            </h3>
                            <p className="text-xs text-base-content/60 mt-0.5">
                                Unique workflow runs stacked by outcome (done, failed, cancelled, nonterminal)
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleNavigateToWorkflow}
                            className="text-xs font-mono text-spur-accent hover:underline cursor-pointer"
                            data-testid="summary-workflow-open-tab"
                        >
                            Open Workflow tab
                        </button>
                    </div>
                    {workflowLoading ? (
                        <div
                            className="h-64 bg-base-200/60 rounded-xl animate-pulse"
                            data-testid="summary-workflow-loading"
                        />
                    ) : workflowError ? (
                        <div
                            className="p-4 rounded-lg bg-error/10 border border-error/20 text-error text-xs"
                            data-testid="summary-workflow-error"
                        >
                            Failed to load Workflow volume: {workflowError}
                        </div>
                    ) : workflowChartBuckets.length > 0 && (workflowData?.totals?.total ?? 0) > 0 ? (
                        <div className="mt-2" data-testid="summary-workflow-volume-chart">
                            <OutcomeLegend series={WORKFLOW_OUTCOME_SERIES} />
                            <StackedColumnsChart
                                buckets={workflowChartBuckets}
                                series={WORKFLOW_OUTCOME_SERIES}
                                height={240}
                            />
                        </div>
                    ) : (
                        <div
                            className="p-8 text-center text-xs text-base-content/50"
                            data-testid="summary-workflow-empty"
                        >
                            No workflow runs recorded in this time range.
                        </div>
                    )}
                </div>

                {/* MCP Volume Trend Stacked Column Chart (1666 R2/R3) */}
                <div
                    className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
                    data-testid="summary-mcp-card"
                >
                    <div className="flex justify-between items-center">
                        <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                MCP Volume Over Time
                            </h3>
                            <p className="text-xs text-base-content/60 mt-0.5">
                                Local MCP tool calls stacked by outcome (success, failed, refused)
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleNavigateToMcp}
                            className="text-xs font-mono text-spur-accent hover:underline cursor-pointer"
                            data-testid="summary-mcp-open-tab"
                        >
                            Open MCP tab
                        </button>
                    </div>
                    {mcpLoading ? (
                        <div
                            className="h-64 bg-base-200/60 rounded-xl animate-pulse"
                            data-testid="summary-mcp-loading"
                        />
                    ) : mcpError ? (
                        <div
                            className="p-4 rounded-lg bg-error/10 border border-error/20 text-error text-xs"
                            data-testid="summary-mcp-error"
                        >
                            Failed to load MCP volume: {mcpError}
                        </div>
                    ) : mcpChartBuckets.length > 0 && (mcpData?.totals?.total ?? 0) > 0 ? (
                        <div className="mt-2" data-testid="summary-mcp-volume-chart">
                            <OutcomeLegend series={MCP_OUTCOME_SERIES} />
                            <StackedColumnsChart buckets={mcpChartBuckets} series={MCP_OUTCOME_SERIES} height={240} />
                        </div>
                    ) : (
                        <div className="p-8 text-center text-xs text-base-content/50" data-testid="summary-mcp-empty">
                            No MCP tool calls recorded in this time range.
                        </div>
                    )}
                </div>

                {/* A2A Volume Over Time (1667 R2/R3) */}
                <div
                    className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
                    data-testid="summary-a2a-card"
                >
                    <div className="flex justify-between items-center">
                        <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                A2A Volume Over Time
                            </h3>
                            <p className="text-xs text-base-content/60 mt-0.5">
                                Inbound and outbound A2A requests stacked by outcome
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleNavigateToA2a}
                            className="text-xs font-mono text-spur-accent hover:underline cursor-pointer"
                            data-testid="summary-a2a-open-tab"
                        >
                            Open A2A tab
                        </button>
                    </div>
                    {a2aLoading ? (
                        <div
                            className="h-64 bg-base-200/60 rounded-xl animate-pulse"
                            data-testid="summary-a2a-loading"
                        />
                    ) : a2aError ? (
                        <div
                            className="p-4 rounded-lg bg-error/10 border border-error/20 text-error text-xs"
                            data-testid="summary-a2a-error"
                        >
                            Failed to load A2A volume: {a2aError}
                        </div>
                    ) : a2aInboundBuckets.length > 0 &&
                      ((a2aData?.totals?.inbound?.total ?? 0) > 0 || (a2aData?.totals?.outbound?.total ?? 0) > 0) ? (
                        <div
                            className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2"
                            data-testid="summary-a2a-volume-chart"
                        >
                            <div className="col-span-full">
                                <OutcomeLegend series={A2A_OUTCOME_SERIES} />
                            </div>
                            <div data-testid="summary-a2a-inbound-chart">
                                <h4 className="text-xs font-medium text-center text-base-content/70">Inbound</h4>
                                <StackedColumnsChart
                                    buckets={a2aInboundBuckets}
                                    series={A2A_OUTCOME_SERIES}
                                    height={200}
                                />
                            </div>
                            <div data-testid="summary-a2a-outbound-chart">
                                <h4 className="text-xs font-medium text-center text-base-content/70">Outbound</h4>
                                <StackedColumnsChart
                                    buckets={a2aOutboundBuckets}
                                    series={A2A_OUTCOME_SERIES}
                                    height={200}
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="p-8 text-center text-xs text-base-content/50" data-testid="summary-a2a-empty">
                            No A2A requests recorded in this time range.
                        </div>
                    )}
                </div>
            </div>

            {/* Hotspots: Top Event Types & Recent Failures */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Top Event Types */}
                <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                        Top Event Types
                    </h3>
                    <div className="overflow-x-auto">
                        <table className="table table-xs w-full font-mono text-xs" data-testid="top-event-types-table">
                            <thead>
                                <tr className="border-b border-base-content/10 text-base-content/60">
                                    <th>Event Name</th>
                                    <th>Prefix</th>
                                    <th className="text-right">Count</th>
                                    <th className="text-right" title="Average duration in seconds">
                                        Avg(Duration - s)
                                    </th>
                                    <th className="text-right" title="Events with error severity">
                                        Failures
                                    </th>
                                    <th className="text-right">Latest</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(data?.topEventTypes ?? []).map((t) => (
                                    <tr key={t.name} className="hover:bg-base-300/40">
                                        <td className="font-semibold text-base-content">{t.name}</td>
                                        <td>
                                            <span
                                                className="px-1.5 py-0.5 rounded text-[10px] font-bold border"
                                                style={{
                                                    color: getPrefixColor(t.prefix),
                                                    borderColor: getPrefixColor(t.prefix),
                                                }}
                                            >
                                                {t.prefix}
                                            </span>
                                        </td>
                                        <td className="text-right text-base-content/80 tabular-nums">
                                            {t.count.toLocaleString()}
                                        </td>
                                        <td
                                            className="text-right text-base-content/80 tabular-nums"
                                            data-testid={`top-event-avg-${t.name}`}
                                        >
                                            {formatAvgProcessingSeconds(t.avgDurationMs)}
                                        </td>
                                        <td
                                            className={`text-right tabular-nums ${
                                                t.failureCount > 0 ? 'text-error font-semibold' : 'text-base-content/80'
                                            }`}
                                            data-testid={`top-event-failures-${t.name}`}
                                        >
                                            {t.failureCount.toLocaleString()}
                                        </td>
                                        <td className="text-right text-base-content/50">
                                            {new Date(t.latestAt).toLocaleTimeString()}
                                        </td>
                                    </tr>
                                ))}
                                {(!data || (data.topEventTypes ?? []).length === 0) && (
                                    <tr>
                                        <td colSpan={6} className="text-center text-base-content/40 py-4">
                                            No events recorded
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Recent Failures */}
                <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                        Recent Failures
                    </h3>
                    <div
                        className="flex flex-col gap-2 max-h-[320px] overflow-y-auto"
                        data-testid="recent-failures-feed"
                    >
                        {(data?.recentErrors ?? []).map((err) => {
                            const isClickable = Boolean(props.onNavigate);
                            const handleClick = () => {
                                if (err.source === 'job') {
                                    handleNavigateToJob(err.id);
                                } else {
                                    handleNavigateToEvent(err.name, err.refId);
                                }
                            };

                            const rowContent = (
                                <>
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                            <Badge size="xs" variant={err.source === 'job' ? 'warning' : 'error'}>
                                                {err.source}
                                            </Badge>
                                            <span className="font-mono text-xs font-semibold text-base-content">
                                                {err.name}
                                            </span>
                                        </div>
                                        <span className="text-[11px] text-base-content/50 font-mono">
                                            {new Date(err.occurredAt).toLocaleTimeString()}
                                        </span>
                                    </div>
                                    <p className="text-xs text-error font-mono truncate">{err.message}</p>
                                </>
                            );

                            if (isClickable) {
                                return (
                                    <button
                                        type="button"
                                        key={`${err.source}-${err.id}-${err.occurredAt}`}
                                        className="w-full text-left p-2.5 rounded-lg border border-base-content/10 bg-base-100 flex flex-col gap-1 transition-colors hover:bg-base-200/80 cursor-pointer"
                                        onClick={handleClick}
                                        data-testid={`failure-row-${err.source}-${err.id}`}
                                    >
                                        {rowContent}
                                    </button>
                                );
                            }

                            return (
                                <div
                                    key={`${err.source}-${err.id}-${err.occurredAt}`}
                                    className="p-2.5 rounded-lg border border-base-content/10 bg-base-100 flex flex-col gap-1"
                                    data-testid={`failure-row-${err.source}-${err.id}`}
                                >
                                    {rowContent}
                                </div>
                            );
                        })}
                        {(!data || (data.recentErrors ?? []).length === 0) && (
                            <div className="p-8 text-center text-xs text-base-content/50">
                                No recent failures in this time range.
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
