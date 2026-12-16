import type React from 'react';
import { memo } from 'react';
import { Sparkline } from '../../modules/history/charts';

const deltaPct = (current: number, previous: number | undefined): number | null => {
    if (previous === undefined || previous === 0) return null;
    return ((current - previous) / Math.abs(previous)) * 100;
};

/** Percentage delta badge comparing a current KPI value against its previous period baseline. */
export const DeltaBadge: React.FC<{
    current: number;
    previous: number | undefined;
    invert?: boolean;
    showNewOnZeroBaseline?: boolean;
}> = memo(({ current, previous, invert = false, showNewOnZeroBaseline = false }) => {
    if (previous === undefined) {
        return <span className="text-[10px] text-base-content/40">No prior baseline</span>;
    }
    if (previous === 0) {
        if (showNewOnZeroBaseline) {
            return (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-info/15 text-info">new</span>
            );
        }
        return <span className="text-[10px] text-base-content/40">No prior baseline</span>;
    }
    const delta = deltaPct(current, previous);
    if (delta === null) {
        return <span className="text-[10px] text-base-content/40">No prior baseline</span>;
    }
    const up = delta >= 0;
    const good = invert ? !up : up;
    return (
        <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono ${
                good ? 'bg-emerald-500/15 text-emerald-400' : 'bg-error/15 text-error'
            }`}
        >
            {up ? '↑ +' : '↓ '}
            {Math.abs(delta).toFixed(1)}% vs previous period
        </span>
    );
});

/** Shared Board KPI card with period-over-period delta badge and optional sparkline. */
export const KpiCard: React.FC<{
    label: string;
    value: string;
    sub: string;
    trend?: number[];
    trendColor?: string;
    current: number;
    previous: number | undefined;
    invert?: boolean;
    testId?: string;
    badge?: React.ReactNode;
    extra?: React.ReactNode;
    showNewOnZeroBaseline?: boolean;
}> = memo(
    ({
        label,
        value,
        sub,
        trend,
        trendColor = '#38bdf8',
        current,
        previous,
        invert,
        testId,
        badge,
        extra,
        showNewOnZeroBaseline,
    }) => (
        <div className="bg-base-200 rounded-xl shadow-sm border border-base-content/10 p-4" data-testid={testId}>
            <div className="flex justify-between items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-base-content/60">{label}</span>
                {badge ?? extra}
            </div>
            <div className="flex items-end justify-between gap-2 mt-1">
                <div>
                    <div className="text-2xl font-bold font-mono text-primary">{value}</div>
                    <div className="flex items-center gap-1.5 mt-1">
                        <DeltaBadge
                            current={current}
                            previous={previous}
                            invert={invert}
                            showNewOnZeroBaseline={showNewOnZeroBaseline}
                        />
                        <span className="text-xs text-base-content/60">{sub}</span>
                    </div>
                </div>
                {trend && trend.length > 1 ? (
                    <Sparkline values={trend} color={trendColor} width={100} height={34} />
                ) : null}
            </div>
        </div>
    ),
);
