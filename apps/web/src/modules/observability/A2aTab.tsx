import type {
    OperationalA2aDirectionTotals,
    OperationalA2aSummary,
    OperationalA2aVolumeBucket,
} from '@gobing-ai/spur-contracts';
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
import CoverageInfo, { PartialSourceLines, RecordedSince, usePartialSources } from './CoverageInfo';
import { timeRangeSince } from './ObservabilityFilters';
import type { ObservabilityTabProps } from './tabs';

/** Outcome series rendered in the A2A operational volume charts (1667 R3). */
export const A2A_OUTCOME_SERIES: ChartSeries[] = [
    { id: 'success', label: 'Success', color: 'var(--color-spur-success)' },
    { id: 'failed', label: 'Failed', color: 'var(--color-spur-error)' },
    { id: 'refused', label: 'Refused', color: 'var(--color-spur-warning)' },
    { id: 'cancelled', label: 'Cancelled', color: 'var(--color-spur-info)' },
    { id: 'unknown', label: 'Unknown', color: 'var(--color-spur-text-muted)' },
];

/** Dense directional outcome buckets → the shared stacked-column chart shape. */
export function toA2aChartBuckets(
    buckets: readonly OperationalA2aVolumeBucket[],
    direction: 'inbound' | 'outbound',
): StackedColumnBucket[] {
    return buckets.map((bucket) => {
        const counts = bucket[direction];
        return {
            id: bucket.timestamp,
            label: fmtBucketLabel(bucket.timestamp),
            v: {
                success: counts.success,
                failed: counts.failed,
                refused: counts.refused,
                cancelled: counts.cancelled,
                unknown: counts.unknown,
            },
        };
    });
}

/** Measured latency in ms; an unmeasured value stays an em dash, never a fabricated 0. */
export function formatA2aLatency(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return fmtMs(value);
}

const OUTCOMES = ['success', 'failed', 'refused', 'cancelled', 'unknown'] as const;

function DirectionTotals(props: { direction: 'inbound' | 'outbound'; totals: OperationalA2aDirectionTotals }) {
    const { direction, totals } = props;
    return (
        <div
            className="bg-base-200 rounded-xl border border-base-content/10 p-3"
            data-testid={`a2a-${direction}-totals`}
        >
            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                {direction} requests
            </span>
            <div className="flex flex-wrap gap-3 mt-1 font-mono text-xs">
                {OUTCOMES.map((outcome) => (
                    <span key={outcome} data-testid={`a2a-${direction}-${outcome}`}>
                        <span className="text-base-content/50">{outcome} </span>
                        <span className="font-bold text-base-content">{fmtInt(totals[outcome])}</span>
                    </span>
                ))}
                <span data-testid={`a2a-${direction}-total`}>
                    <span className="text-base-content/50">total </span>
                    <span className="font-bold text-base-content">{fmtInt(totals.total)}</span>
                </span>
                <span data-testid={`a2a-${direction}-avg`}>
                    <span className="text-base-content/50">avg </span>
                    <span className="font-bold text-base-content">{formatA2aLatency(totals.avgDurationMs)}</span>
                </span>
                <span data-testid={`a2a-${direction}-p95`}>
                    <span className="text-base-content/50">p95 </span>
                    <span className="font-bold text-base-content">{formatA2aLatency(totals.p95DurationMs)}</span>
                </span>
                {totals.durationUnmeasured > 0 && (
                    <span className="text-[10px] text-base-content/50" data-testid={`a2a-${direction}-unmeasured`}>
                        {totals.durationUnmeasured} unmeasured
                    </span>
                )}
            </div>
        </div>
    );
}

/** Dedicated operational A2A tab: directional volume, latency, legacy coverage and detail rows (1667 R3/R4). */
export default function A2aTab(props: ObservabilityTabProps) {
    const fetchIdRef = useRef(0);
    const [data, setData] = useState<OperationalA2aSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const timeRange = props.timeRange ?? '4h';

    useEffect(() => {
        const fetchId = ++fetchIdRef.current;
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        setData(null);

        async function fetchA2a() {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange, nowMs);
                const untilIso = new Date(nowMs).toISOString();
                const params = new URLSearchParams();
                if (sinceIso) params.set('since', sinceIso);
                params.set('until', untilIso);
                const url = `${resolveApiUrl()}/observability/a2a?${params.toString()}`;
                const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }), 10_000);
                if (fetchId !== fetchIdRef.current) return;
                if (!res.ok) {
                    const errText = await res.text();
                    throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                }
                const json = (await res.json()) as OperationalA2aSummary;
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

        fetchA2a();
        return () => controller.abort();
    }, [timeRange]);
    const partial = usePartialSources('events', timeRange, 'a2a');

    const inboundBuckets = useMemo(() => toA2aChartBuckets(data?.buckets ?? [], 'inbound'), [data?.buckets]);
    const outboundBuckets = useMemo(() => toA2aChartBuckets(data?.buckets ?? [], 'outbound'), [data?.buckets]);

    if (loading) {
        return (
            <div className="flex flex-col gap-6 animate-pulse" data-testid="observability-a2a-tab" data-a2a-tab>
                <div className="h-24 bg-base-200/60 rounded-xl" data-testid="observability-a2a-loading" />
                <div className="h-64 bg-base-200/60 rounded-xl" />
            </div>
        );
    }

    if (error) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-a2a-error"
                data-a2a-tab
            >
                <span>Failed to load operational A2A metrics: {error}</span>
            </div>
        );
    }

    if (data === null) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-a2a-error"
                data-a2a-tab
            >
                <span>Failed to load operational A2A metrics: empty response</span>
            </div>
        );
    }

    const { totals, rows, legacy, inbox, recordedSince, coverage, retention } = data;
    const totalRequests = totals.inbound.total + totals.outbound.total;

    return (
        <div className="flex flex-col gap-6" data-testid="observability-a2a-tab" data-a2a-tab>
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <div className="flex items-center gap-1">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                A2A Requests
                            </h3>
                            <CoverageInfo tab="a2a" partial={(partial?.length ?? 0) > 0}>
                                <RecordedSince since={recordedSince} />
                                <PartialSourceLines partial={partial} />
                                <div data-testid="observability-a2a-retention">
                                    <p>{retention.label}</p>
                                    {retention.notes.map((note) => (
                                        <p key={note}>{note}</p>
                                    ))}
                                </div>
                                <div data-testid="observability-a2a-coverage">
                                    <p>{coverage.label}</p>
                                    {coverage.notes.map((note) => (
                                        <p key={note}>{note}</p>
                                    ))}
                                </div>
                                <div data-testid="observability-a2a-legacy">
                                    <p>Legacy partial coverage (not counted as requests):</p>
                                    <p data-testid="a2a-legacy-message-received">
                                        a2a.message.received {fmtInt(legacy.messageReceived)}
                                    </p>
                                    <p data-testid="a2a-legacy-task-cancelled">
                                        a2a.task.cancelled {fmtInt(legacy.taskCancelled)}
                                    </p>
                                </div>
                            </CoverageInfo>
                        </div>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Inbound listener routes and logical outbound client calls in the selected window
                        </p>
                    </div>
                </div>
            </div>

            {totalRequests === 0 ? (
                <div
                    className="bg-base-200/40 rounded-xl border border-base-content/10 p-12 text-center text-xs text-base-content/50"
                    data-testid="observability-a2a-empty"
                >
                    No A2A requests recorded in this time range.
                </div>
            ) : (
                <>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" data-testid="observability-a2a-totals">
                        <DirectionTotals direction="inbound" totals={totals.inbound} />
                        <DirectionTotals direction="outbound" totals={totals.outbound} />
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                Inbound Requests Over Time
                            </h3>
                            {inboundBuckets.length > 0 && totals.inbound.total > 0 ? (
                                <div className="mt-2" data-testid="observability-a2a-inbound-chart">
                                    <StackedColumnsChart
                                        buckets={inboundBuckets}
                                        series={A2A_OUTCOME_SERIES}
                                        height={220}
                                    />
                                </div>
                            ) : (
                                <div
                                    className="p-8 text-center text-xs text-base-content/50"
                                    data-testid="observability-a2a-inbound-chart-empty"
                                >
                                    No inbound A2A requests recorded in this time range.
                                </div>
                            )}
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                Outbound Requests Over Time
                            </h3>
                            {outboundBuckets.length > 0 && totals.outbound.total > 0 ? (
                                <div className="mt-2" data-testid="observability-a2a-outbound-chart">
                                    <StackedColumnsChart
                                        buckets={outboundBuckets}
                                        series={A2A_OUTCOME_SERIES}
                                        height={220}
                                    />
                                </div>
                            ) : (
                                <div
                                    className="p-8 text-center text-xs text-base-content/50"
                                    data-testid="observability-a2a-outbound-chart-empty"
                                >
                                    No outbound A2A requests recorded in this time range.
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Request Detail
                        </h3>
                        <div className="overflow-x-auto">
                            <table
                                className="table table-xs w-full font-mono text-xs"
                                data-testid="observability-a2a-detail-table"
                            >
                                <thead>
                                    <tr className="border-b border-base-content/10 text-base-content/60">
                                        <th>Direction</th>
                                        <th>Operation</th>
                                        <th>Outcome</th>
                                        <th>Peer</th>
                                        <th>Reason</th>
                                        <th className="text-right">Total</th>
                                        <th className="text-right">Avg (ms)</th>
                                        <th className="text-right">p95 (ms)</th>
                                        <th className="text-right">Last Recorded</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row) => (
                                        <tr
                                            key={`${row.direction}-${row.operation}-${row.outcome}-${row.member ?? 'unknown'}-${row.reason ?? ''}`}
                                            className="hover:bg-base-300/40"
                                            data-testid={`a2a-row-${row.direction}-${row.operation}-${row.outcome}-${row.member ?? 'unknown'}`}
                                        >
                                            <td className="text-base-content/80">{row.direction}</td>
                                            <td className="font-semibold text-base-content">{row.operation}</td>
                                            <td className="text-base-content/80">{row.outcome}</td>
                                            <td className="text-base-content/80">{row.member ?? '—'}</td>
                                            <td className="text-base-content/80">{row.reason ?? '—'}</td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {fmtInt(row.total)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatA2aLatency(row.avgDurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {formatA2aLatency(row.p95DurationMs)}
                                            </td>
                                            <td className="text-right text-base-content/50">
                                                {row.lastRecordedAt === null
                                                    ? '—'
                                                    : new Date(row.lastRecordedAt).toLocaleString()}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}

            <div
                className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
                data-testid="observability-a2a-inbox"
            >
                <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                        Local Inbox Messages
                    </h3>
                    <p className="text-xs text-base-content/60 mt-0.5">
                        Messages between members on this machine, by current status. Not counted as A2A requests.
                    </p>
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono text-xs">
                    {(['queued', 'claimed', 'delivered', 'failed', 'total'] as const).map((status) => (
                        <div key={status}>
                            <dt className="text-[10px] uppercase tracking-wider text-base-content/60">{status}</dt>
                            <dd className="text-lg font-bold" data-testid={`a2a-inbox-${status}`}>
                                {fmtInt(inbox[status])}
                            </dd>
                        </div>
                    ))}
                </dl>
            </div>
        </div>
    );
}
