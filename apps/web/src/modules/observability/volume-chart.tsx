import type { ReactNode } from 'react';
import {
    type ChartSeries,
    fmtBucketLabel,
    fmtBucketTooltip,
    type StackedColumnBucket,
    StackedColumnsChart,
} from '../history/charts';

/** Success-rate line color; left out of `PALETTE` so no hashed bar hides the line. */
const RATE_COLOR = '#10b981';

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

// At least MAX_CHART_SERIES entries, so every named series in one chart can get its own color.
const PALETTE = [
    '#38bdf8',
    '#818cf8',
    '#a78bfa',
    '#f59e0b',
    '#ec4899',
    '#06b6d4',
    '#f43f5e',
    '#84cc16',
    '#f97316',
    '#d946ef',
    '#eab308',
    '#3b82f6',
    '#a16207',
];

/** The color a name renders in; `taken` colors are skipped while a free one remains. */
export function prefixColor(prefix: string, taken?: ReadonlySet<string>): string {
    const direct = PREFIX_COLORS[prefix];
    if (direct) return direct;
    let hash = 0;
    for (let i = 0; i < prefix.length; i++) {
        hash = (hash << 5) - hash + prefix.charCodeAt(i);
        hash |= 0;
    }
    const start = Math.abs(hash) % PALETTE.length;
    const probed = [...PALETTE.slice(start), ...PALETTE.slice(0, start)];
    return probed.find((color) => !taken?.has(color)) ?? probed[0] ?? '#38bdf8';
}

const MAX_CHART_SERIES = 12;

/** Series and buckets of one stacked volume chart. */
export interface VolumeSeries {
    series: ChartSeries[];
    chartBuckets: StackedColumnBucket[];
}

/** Cap stacked chart series at Top 12 + `Other` when cardinality exceeds 12. */
export function capStackedSeries<T extends { timestamp: string }>(
    buckets: readonly T[],
    getMap: (bucket: T) => Record<string, number>,
    getLineValue?: (bucket: T) => number | undefined,
): VolumeSeries {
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
    const taken = new Set(kept.flatMap((id) => PREFIX_COLORS[id] ?? []));
    const series: ChartSeries[] = kept.map((id) => {
        const color = prefixColor(id, taken);
        taken.add(color);
        return { id, label: id, color };
    });
    if (hasOther) {
        series.push({ id: 'Other', label: 'Other', color: '#64748b' });
    }
    const spanMs = Date.parse(buckets.at(-1)?.timestamp ?? '') - Date.parse(buckets[0]?.timestamp ?? '');
    // Past a day, clock time alone repeats: show `MM-DD HH:mm`.
    const axisLabel = (ts: string) => (spanMs > 86_400_000 ? fmtBucketTooltip(ts).slice(5) : fmtBucketLabel(ts));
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
            label: axisLabel(b.timestamp),
            v,
            ...(lineValue !== undefined ? { lineValue } : {}),
        };
    });
    return { series, chartBuckets };
}

/** Success percentage, or `undefined` when nothing was measured so the line skips the bucket. */
export function successRate(success: number, measured: number): number | undefined {
    return measured > 0 ? (success / measured) * 100 : undefined;
}

/**
 * One "… Volume Over Time" card: bars stacked by name, plus the success-rate line on the right axis.
 *
 * Header, legend and body have fixed heights in every state, so cards in a row or column line up.
 */
export function VolumeCard({
    title,
    subtitle,
    volume,
    showRate = false,
    loading = false,
    error = null,
    emptyText,
    testIds,
    action,
    className = '',
}: {
    title: string;
    subtitle: string;
    volume: VolumeSeries;
    showRate?: boolean;
    loading?: boolean;
    error?: string | null;
    emptyText: string;
    testIds: { card?: string; chart: string; empty: string; loading?: string; error?: string; rate?: string };
    action?: ReactNode;
    className?: string;
}) {
    const { series, chartBuckets } = volume;
    return (
        <div
            className={`bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3 min-w-0 ${className}`}
            data-testid={testIds.card}
        >
            <div className="flex justify-between items-center gap-3 h-9">
                <div className="min-w-0">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60 truncate">
                        {title}
                    </h3>
                    <p className="text-xs text-base-content/60 mt-0.5 truncate" title={subtitle}>
                        {subtitle}
                    </p>
                </div>
                <div className="flex items-center gap-3 text-xs shrink-0">
                    {showRate && (
                        <span className="flex items-center gap-1.5 font-medium" data-testid={testIds.rate}>
                            <span
                                className="w-2.5 h-0.5 inline-block rounded-full"
                                style={{ backgroundColor: RATE_COLOR }}
                                aria-hidden="true"
                            />
                            Success Rate (%)
                        </span>
                    )}
                    {action}
                </div>
            </div>
            <div className="h-[268px]">
                {loading ? (
                    <div className="h-full bg-base-300/60 rounded-xl animate-pulse" data-testid={testIds.loading} />
                ) : error !== null ? (
                    <div
                        className="p-4 rounded-lg bg-error/10 border border-error/20 text-error text-xs"
                        data-testid={testIds.error}
                    >
                        {error}
                    </div>
                ) : series.length > 0 ? (
                    <div className="flex flex-col gap-2" data-testid={testIds.chart}>
                        <div className="h-5 flex items-center gap-x-3 overflow-x-auto whitespace-nowrap text-[10px] text-base-content/70">
                            {series.map((item) => (
                                <span key={item.id} className="inline-flex items-center gap-1 shrink-0">
                                    <span
                                        className="size-2 rounded-sm"
                                        style={{ backgroundColor: item.color }}
                                        aria-hidden="true"
                                    />
                                    {item.label}
                                </span>
                            ))}
                        </div>
                        <StackedColumnsChart
                            buckets={chartBuckets}
                            series={series}
                            lineColor={RATE_COLOR}
                            lineLabel="Success Rate"
                            height={240}
                        />
                    </div>
                ) : (
                    <div
                        className="h-full flex items-center justify-center text-xs text-base-content/50"
                        data-testid={testIds.empty}
                    >
                        {emptyText}
                    </div>
                )}
            </div>
        </div>
    );
}
