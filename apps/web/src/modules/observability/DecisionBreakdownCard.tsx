import type { DecisionLogBreakdownRow } from '@gobing-ai/spur-contracts';
import { useMemo } from 'react';
import { SegmentedToggle } from './ObservabilityFilters';

export type BreakdownSort = 'volume' | 'problem';

export const MAX_BREAKDOWN_ROWS = 12;
const OTHER_KEY = 'Other';
const UNRESOLVED_MAKER_KEY = '(unresolved)';
const UNSPECIFIED_REASON_KEY = '(none)';

function pctInt(part: number, total: number): number {
    return total > 0 ? Math.round((part / total) * 100) : 0;
}

function problemRate(row: DecisionLogBreakdownRow): number {
    return row.total > 0 ? (row.fallback + row.rejected) / row.total : 0;
}

/** Sort rows by the active mode and fold everything beyond {@link MAX_BREAKDOWN_ROWS} into `Other`. */
export function prepareBreakdownRows(
    rows: readonly DecisionLogBreakdownRow[],
    sort: BreakdownSort,
    limit = MAX_BREAKDOWN_ROWS,
): DecisionLogBreakdownRow[] {
    const sorted = [...rows].sort((a, b) => {
        if (sort === 'problem') {
            const diff = problemRate(b) - problemRate(a);
            if (diff !== 0) return diff;
        }
        return b.total - a.total || a.key.localeCompare(b.key);
    });
    if (sorted.length <= limit) return sorted;
    const kept = sorted.slice(0, limit);
    const rest = sorted.slice(limit);
    const other: DecisionLogBreakdownRow = { key: OTHER_KEY, total: 0, accepted: 0, fallback: 0, rejected: 0 };
    for (const r of rest) {
        other.total += r.total;
        other.accepted += r.accepted;
        other.fallback += r.fallback;
        other.rejected += r.rejected;
    }
    if (other.total > 0) kept.push(other);
    return kept;
}

function rowTitle(row: DecisionLogBreakdownRow, description?: string): string {
    const acc = pctInt(row.accepted, row.total);
    const fb = pctInt(row.fallback, row.total);
    const rej = pctInt(row.rejected, row.total);
    const stats = `${row.key} — ${row.total} total: ${row.accepted} accepted (${acc}%), ${row.fallback} fallback (${fb}%), ${row.rejected} rejected (${rej}%)`;
    return description ? `${description}\n${stats}` : stats;
}

export function DecisionBreakdownCard({
    title,
    rows,
    sort,
    onSortChange,
    activeKey,
    onSelectKey,
    descriptions,
    loading = false,
    error = null,
    testId,
}: {
    title: string;
    rows: readonly DecisionLogBreakdownRow[];
    sort: BreakdownSort;
    onSortChange: (next: BreakdownSort) => void;
    activeKey: string;
    onSelectKey: (key: string) => void;
    descriptions?: Readonly<Record<string, string>>;
    loading?: boolean;
    error?: string | null;
    testId: string;
}) {
    const displayRows = useMemo(() => prepareBreakdownRows(rows, sort), [rows, sort]);

    return (
        <div
            className="bg-base-200/50 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3 min-w-0"
            data-testid={testId}
        >
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/70 truncate">
                        {title}
                    </h3>
                    <div className="hidden sm:flex items-center gap-2 text-[10px] text-base-content/60">
                        <span className="inline-flex items-center gap-1">
                            <span className="size-2 rounded-xs bg-success" aria-hidden="true" />
                            Accepted
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="size-2 rounded-xs bg-warning" aria-hidden="true" />
                            Fallback
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="size-2 rounded-xs bg-error" aria-hidden="true" />
                            Rejected
                        </span>
                    </div>
                </div>
                <SegmentedToggle
                    label={`Sort ${title}`}
                    value={sort}
                    onChange={onSortChange}
                    options={[
                        { value: 'volume', label: 'Volume' },
                        { value: 'problem', label: 'Problem %' },
                    ]}
                />
            </div>

            {error ? (
                <div className="py-6 text-center text-xs text-error" role="alert">
                    Failed to load breakdown: {error}
                </div>
            ) : loading && displayRows.length === 0 ? (
                <div className="h-28 bg-base-300/60 rounded-lg animate-pulse" />
            ) : displayRows.length === 0 ? (
                <div className="py-6 text-center text-xs text-base-content/50" data-testid={`${testId}-empty`}>
                    No decisions in this window.
                </div>
            ) : (
                <div className="flex flex-col gap-1.5">
                    <div className="grid grid-cols-[minmax(7rem,10rem)_1fr_2.5rem_2.5rem_2.5rem_2.75rem] gap-2 items-center px-1.5 text-[10px] uppercase tracking-wider text-base-content/50">
                        <span>Name</span>
                        <span aria-hidden="true" />
                        <span className="text-right">Acc</span>
                        <span className="text-right">Fb</span>
                        <span className="text-right">Rej</span>
                        <span className="text-right">n</span>
                    </div>
                    {displayRows.map((row) => {
                        const accPct = row.total > 0 ? (row.accepted / row.total) * 100 : 0;
                        const fbPct = row.total > 0 ? (row.fallback / row.total) * 100 : 0;
                        const rejPct = row.total > 0 ? (row.rejected / row.total) * 100 : 0;
                        const isSynthetic =
                            row.key === OTHER_KEY ||
                            row.key === UNRESOLVED_MAKER_KEY ||
                            row.key === UNSPECIFIED_REASON_KEY;
                        const isActive = !isSynthetic && activeKey === row.key;
                        const titleText = rowTitle(row, isSynthetic ? undefined : descriptions?.[row.key]);

                        const content = (
                            <>
                                <span
                                    className={`font-mono text-xs truncate text-left ${isSynthetic ? 'text-base-content/50 italic' : ''}`}
                                >
                                    {row.key}
                                </span>
                                <span
                                    className="h-3 w-full rounded-sm overflow-hidden bg-base-300/70 flex"
                                    aria-hidden="true"
                                >
                                    {accPct > 0 && (
                                        <span
                                            className="h-full bg-success transition-[width] duration-200"
                                            style={{ width: `${accPct}%` }}
                                        />
                                    )}
                                    {fbPct > 0 && (
                                        <span
                                            className="h-full bg-warning transition-[width] duration-200"
                                            style={{ width: `${fbPct}%` }}
                                        />
                                    )}
                                    {rejPct > 0 && (
                                        <span
                                            className="h-full bg-error transition-[width] duration-200"
                                            style={{ width: `${rejPct}%` }}
                                        />
                                    )}
                                </span>
                                <span className="font-mono text-[11px] tabular-nums text-right text-success">
                                    {pctInt(row.accepted, row.total)}%
                                </span>
                                <span
                                    className={`font-mono text-[11px] tabular-nums text-right ${row.fallback > 0 ? 'text-warning' : 'text-base-content/40'}`}
                                >
                                    {pctInt(row.fallback, row.total)}%
                                </span>
                                <span
                                    className={`font-mono text-[11px] tabular-nums text-right ${row.rejected > 0 ? 'text-error' : 'text-base-content/40'}`}
                                >
                                    {pctInt(row.rejected, row.total)}%
                                </span>
                                <span className="font-mono text-[11px] tabular-nums text-right text-base-content/60">
                                    {row.total.toLocaleString()}
                                </span>
                            </>
                        );

                        const rowClass =
                            'grid grid-cols-[minmax(7rem,10rem)_1fr_2.5rem_2.5rem_2.5rem_2.75rem] gap-2 items-center px-1.5 py-1 rounded-md w-full';

                        if (isSynthetic) {
                            return (
                                <div key={row.key} className={rowClass} title={titleText} data-testid={`${testId}-row`}>
                                    {content}
                                </div>
                            );
                        }

                        return (
                            <button
                                key={row.key}
                                type="button"
                                className={`${rowClass} cursor-pointer transition-colors hover:bg-base-300/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/60 ${isActive ? 'bg-base-300/70 ring-1 ring-primary/60' : ''}`}
                                onClick={() => onSelectKey(isActive ? '' : row.key)}
                                aria-pressed={isActive}
                                aria-label={titleText}
                                title={titleText}
                                data-testid={`${testId}-row`}
                            >
                                {content}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
