import type { OperationalMcpSummary, OperationalMcpVolumeBucket } from '@gobing-ai/spur-contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Diagnostic, Loading } from '../../components/module-kit';
import { formatLocalTime } from '../../lib/format';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { fmtInt, fmtMs } from '../history/charts';
import CoverageInfo, { PartialSourceLines, RecordedSince, usePartialSources } from './CoverageInfo';
import { timeRangeSince } from './ObservabilityFilters';
import { McpDiagnostics, readProtocolStatus, useProtocolRead } from './ProtocolSections';
import type { ObservabilityTabProps } from './tabs';
import { capStackedSeries, successRate, VolumeCard, type VolumeSeries } from './volume-chart';

/** Tool calls per bucket stacked by tool name, with the success rate over all calls. */
export function mcpVolume(buckets: readonly OperationalMcpVolumeBucket[]): VolumeSeries {
    return capStackedSeries(
        buckets,
        (b) => b.byTool,
        (b) => successRate(b.success, b.total),
    );
}

/** Measured latency in ms; an unmeasured value stays an em dash, never a fabricated 0. */
export function formatMcpLatency(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return fmtMs(value);
}

/** Raw millisecond count without `ms`/`s` postfix for tabular `(ms)` columns. */
function formatDurationMsValue(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return Math.round(value).toLocaleString();
}

function formatZeroAsEmpty(value: number): string {
    return value === 0 ? '' : fmtInt(value);
}

function formatSuccessRate(success: number, total: number): string {
    if (total <= 0) return '—';
    return `${Math.round((success / total) * 100)}%`;
}

/** Dedicated operational MCP tab: dense outcome volume, latency and per-tool detail (1666 R2/R3/R4). */
export default function McpTab(props: ObservabilityTabProps) {
    const timeRange = props.timeRange ?? '4h';
    const since = useMemo(() => timeRangeSince(timeRange), [timeRange]);
    return (
        <div className="flex flex-col gap-6" data-testid="observability-mcp-tab" data-mcp-tab>
            <McpMetrics {...props} />
            <McpDiagnostics since={since} />
        </div>
    );
}

function McpMetrics(props: ObservabilityTabProps) {
    const fetchIdRef = useRef(0);
    const [data, setData] = useState<OperationalMcpSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const timeRange = props.timeRange ?? '4h';
    const catalog = useProtocolRead(readProtocolStatus);

    useEffect(() => {
        const fetchId = ++fetchIdRef.current;
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        setData(null);

        async function fetchMcp() {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange, nowMs);
                const untilIso = new Date(nowMs).toISOString();
                const params = new URLSearchParams();
                if (sinceIso) params.set('since', sinceIso);
                params.set('until', untilIso);
                const url = `${resolveApiUrl()}/observability/mcp?${params.toString()}`;
                const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }), 10_000);
                if (fetchId !== fetchIdRef.current) return;
                if (!res.ok) {
                    const errText = await res.text();
                    throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                }
                const json = (await res.json()) as OperationalMcpSummary;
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

        fetchMcp();
        return () => controller.abort();
    }, [timeRange]);
    const partial = usePartialSources('events', timeRange, 'mcp');

    const volume = useMemo(() => mcpVolume(data?.buckets ?? []), [data?.buckets]);

    if (loading) {
        return (
            <div className="flex flex-col gap-6 animate-pulse">
                <div className="h-24 bg-base-200/60 rounded-xl" data-testid="observability-mcp-loading" />
                <div className="h-64 bg-base-200/60 rounded-xl" />
            </div>
        );
    }

    if (error) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-mcp-error"
                data-mcp-tab
            >
                <span>Failed to load operational MCP metrics: {error}</span>
            </div>
        );
    }

    if (data === null) {
        return (
            <div
                className="p-4 rounded-lg bg-error/10 border border-error/20 text-error"
                data-testid="observability-mcp-error"
                data-mcp-tab
            >
                <span>Failed to load operational MCP metrics: empty response</span>
            </div>
        );
    }

    const { totals, tools, recordedSince, unattributedFailures, retention } = data;
    const advertised = new Map(catalog.data?.mcp.tools.map((tool) => [tool.name, tool]));
    const called = new Set(tools.map((row) => row.tool));
    const rows = [
        ...tools,
        ...[...advertised.keys()]
            .filter((name) => !called.has(name))
            .map((tool) => ({
                tool,
                success: 0,
                failed: 0,
                refused: 0,
                total: 0,
                avgDurationMs: null,
                p95DurationMs: null,
                lastCalledAt: null,
            })),
    ];

    return (
        <div className="flex flex-col gap-6">
            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <div className="flex items-center gap-1">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                                MCP Tool Calls
                            </h3>
                            <CoverageInfo tab="mcp" partial={(partial?.length ?? 0) > 0}>
                                <RecordedSince since={recordedSince} />
                                <PartialSourceLines partial={partial} />
                                <div data-testid="observability-mcp-retention">
                                    <p>{retention.label}</p>
                                    {retention.notes.map((note) => (
                                        <p key={note}>{note}</p>
                                    ))}
                                </div>
                            </CoverageInfo>
                        </div>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Local MCP server attempts in the selected window
                        </p>
                    </div>
                </div>
            </div>

            {totals.total === 0 ? (
                <div
                    className="bg-base-200/40 rounded-xl border border-base-content/10 p-12 text-center text-xs text-base-content/50"
                    data-testid="observability-mcp-empty"
                >
                    No MCP tool calls recorded in this time range.
                </div>
            ) : (
                <>
                    <div
                        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
                        data-testid="observability-mcp-outcomes"
                    >
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Success
                            </span>
                            <div className="text-lg font-bold font-mono text-success" data-testid="mcp-total-success">
                                {fmtInt(totals.success)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Failed
                            </span>
                            <div className="text-lg font-bold font-mono text-error" data-testid="mcp-total-failed">
                                {fmtInt(totals.failed)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Refused
                            </span>
                            <div className="text-lg font-bold font-mono text-warning" data-testid="mcp-total-refused">
                                {fmtInt(totals.refused)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Total
                            </span>
                            <div className="text-lg font-bold font-mono text-base-content" data-testid="mcp-total-all">
                                {fmtInt(totals.total)}
                            </div>
                        </div>
                        <div className="bg-base-200 rounded-xl border border-base-content/10 p-3">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-base-content/50">
                                Avg latency
                            </span>
                            <div
                                className="text-lg font-bold font-mono text-base-content"
                                data-testid="mcp-avg-duration"
                            >
                                {formatMcpLatency(totals.avgDurationMs)}
                            </div>
                            {totals.durationUnmeasured > 0 && (
                                <span className="text-[10px] text-base-content/50 font-mono block">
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
                                data-testid="mcp-p95-duration"
                            >
                                {formatMcpLatency(totals.p95DurationMs)}
                            </div>
                        </div>
                    </div>

                    <VolumeCard
                        title="MCP Volume Over Time"
                        subtitle="Tool calls stacked by tool, with success rate"
                        volume={volume}
                        showRate
                        emptyText="No MCP buckets recorded in this time range."
                        testIds={{
                            chart: 'observability-mcp-volume-chart',
                            empty: 'observability-mcp-chart-empty',
                        }}
                    />
                </>
            )}

            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Tool Detail</h3>
                {catalog.error ? (
                    <Diagnostic
                        title="Failed to load MCP catalog"
                        detail={catalog.error}
                        hint="Reopen the MCP tab to retry."
                    />
                ) : !catalog.data ? (
                    <Loading aria-busy="true" aria-label="Loading MCP catalog" />
                ) : null}
                <div className="overflow-x-auto">
                    <table
                        className="table table-xs w-full font-mono text-xs"
                        data-testid="observability-mcp-tool-table"
                    >
                        <thead>
                            <tr className="border-b border-base-content/10 text-base-content/60">
                                <th>Tool</th>
                                <th>Origin</th>
                                <th>Access</th>
                                <th className="text-right">Success</th>
                                <th className="text-right">Failed</th>
                                <th className="text-right">Refused</th>
                                <th className="text-right">Success Rate</th>
                                <th className="text-right">Avg (ms)</th>
                                <th className="text-right">p95 (ms)</th>
                                <th className="text-right">Last Called</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const tool = advertised.get(row.tool);
                                const schemaTooltip = tool ? JSON.stringify(tool.inputSchema, null, 2) : undefined;
                                return (
                                    <tr
                                        key={row.tool}
                                        className="hover:bg-base-300/40"
                                        data-testid={`mcp-tool-row-${row.tool}`}
                                    >
                                        <td className="font-semibold text-base-content">
                                            <span
                                                title={schemaTooltip}
                                                className={schemaTooltip ? 'cursor-help' : undefined}
                                                data-testid="mcp-tool-name"
                                            >
                                                {row.tool}
                                            </span>{' '}
                                            {catalog.data && !tool && (
                                                <Badge size="sm" variant="warning">
                                                    Unadvertised
                                                </Badge>
                                            )}
                                        </td>
                                        <td>{tool?.origin ?? '—'}</td>
                                        <td>{tool ? (tool.annotations.readOnlyHint ? 'read' : 'write') : '—'}</td>
                                        <td className="text-right text-base-content/80 tabular-nums">
                                            {formatZeroAsEmpty(row.success)}
                                        </td>
                                        <td
                                            className={`text-right tabular-nums ${
                                                row.failed > 0 ? 'text-error font-semibold' : 'text-base-content/80'
                                            }`}
                                        >
                                            {formatZeroAsEmpty(row.failed)}
                                        </td>
                                        <td
                                            className={`text-right tabular-nums ${
                                                row.refused > 0 ? 'text-warning font-semibold' : 'text-base-content/80'
                                            }`}
                                        >
                                            {formatZeroAsEmpty(row.refused)}
                                        </td>
                                        <td className="text-right text-base-content/80 tabular-nums">
                                            {formatSuccessRate(row.success, row.total)}
                                        </td>
                                        <td className="text-right text-base-content/80 tabular-nums">
                                            {formatDurationMsValue(row.avgDurationMs)}
                                        </td>
                                        <td className="text-right text-base-content/80 tabular-nums">
                                            {formatDurationMsValue(row.p95DurationMs)}
                                        </td>
                                        <td className="text-right text-base-content/50">
                                            {row.lastCalledAt === null ? '—' : formatLocalTime(row.lastCalledAt)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
            {catalog.data?.mcp.exposureIssues?.length ? (
                <section className="rounded-xl border border-base-content/10 bg-base-200 p-4">
                    <h3 className="text-sm font-semibold">Exposure findings</h3>
                    <ul className="flex flex-col gap-2 text-xs mt-2">
                        {catalog.data.mcp.exposureIssues.map((issue) => (
                            <li key={JSON.stringify([issue.tool, issue.file, issue.reason])}>
                                <span className="font-mono">{issue.tool}</span>{' '}
                                <Badge variant="error" size="sm">
                                    {issue.reason}
                                </Badge>
                                <div className="text-base-content/70">
                                    {issue.file} — {issue.remedy}
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {unattributedFailures.length > 0 ? (
                <div
                    className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
                    data-testid="observability-mcp-unattributed"
                >
                    <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Failures That Reached No Project
                        </h3>
                        <p className="text-xs text-base-content/60 mt-0.5">
                            Machine-wide, from the gateway log. Not included in the totals above.
                        </p>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="table table-xs w-full font-mono text-xs">
                            <thead>
                                <tr className="border-b border-base-content/10 text-base-content/60">
                                    <th>Source</th>
                                    <th>Tool</th>
                                    <th>Reason</th>
                                    <th className="text-right">Total</th>
                                    <th className="text-right">Last Seen</th>
                                </tr>
                            </thead>
                            <tbody>
                                {unattributedFailures.map((row) => (
                                    <tr key={`${row.source}-${row.tool ?? ''}-${row.reason}`}>
                                        <td>{row.source}</td>
                                        <td>{row.tool ?? '—'}</td>
                                        <td className="text-error">{row.reason}</td>
                                        <td className="text-right tabular-nums">{fmtInt(row.total)}</td>
                                        <td className="text-right text-base-content/50">
                                            {formatLocalTime(row.lastAt)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
