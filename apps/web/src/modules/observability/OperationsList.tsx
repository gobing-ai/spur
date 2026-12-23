import { type ReactNode, useEffect, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { useMediaQuery } from '../../lib/use-media-query';
import { timeRangeSince } from './ObservabilityFilters';
import { formatDuration, recorded, shortId, TurnText, workText } from './OperationTree';
import type { ObservabilityNavIntent } from './tabs';

/**
 * The Observability A2A Operations list (E722 1690, docs/design/operation-trace.md §6).
 *
 * Its own request (`operations=1`) with the tab's time range: the totals response is ignored here
 * and a list failure never hides the transport totals. Absent facts read "not recorded".
 */

export interface OperationListRow {
    runId?: string | null;
    parentRunId?: string | null;
    operationId?: string | null;
    op?: string | null;
    target?: string | null;
    executor?: string | null;
    turn?: string;
    work?: string;
    workDetail?: string | null;
    durationMs?: number | null;
}

export interface OperationsListProps {
    timeRange?: Parameters<typeof timeRangeSince>[0];
    onNavigate?: (intent: ObservabilityNavIntent) => void;
}

/** Parse the `operations` slice of a `?operations=1` response and drop malformed rows. */
export function parseOperationsList(raw: unknown): { rows: OperationListRow[]; truncated: boolean } | null {
    if (raw === null || typeof raw !== 'object') return null;
    const operations = (raw as { operations?: unknown }).operations;
    if (operations === null || typeof operations !== 'object') return null;
    const value = operations as { rows?: unknown; truncated?: unknown };
    if (!Array.isArray(value.rows)) return null;
    const rows = value.rows.flatMap((entry): OperationListRow[] => {
        if (entry === null || typeof entry !== 'object') return [];
        const row = entry as Record<string, unknown>;
        const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
        return [
            {
                runId: str(row.runId),
                parentRunId: str(row.parentRunId),
                operationId: str(row.operationId),
                op: str(row.op),
                target: str(row.target),
                executor: str(row.executor),
                turn: typeof row.turn === 'string' ? row.turn : 'not-recorded',
                work: typeof row.work === 'string' ? row.work : 'not-recorded',
                workDetail: str(row.workDetail),
                durationMs: typeof row.durationMs === 'number' ? row.durationMs : null,
            },
        ];
    });
    return { rows, truncated: value.truncated === true };
}

/** Stable row keys from content plus an occurrence count, never an array index. */
function listKeys(rows: OperationListRow[]): Array<{ key: string; row: OperationListRow }> {
    const seen = new Map<string, number>();
    return rows.map((row) => {
        const base = `${row.operationId ?? row.op ?? 'op'}-${row.target ?? ''}-${row.turn ?? ''}-${row.durationMs ?? ''}`;
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        return { key: `${base}-${count}`, row };
    });
}

/** The run a row opens: the parent run for a stage, so it is seen in context, else its own run. */
export function operationRunTarget(row: OperationListRow): { tab: 'trace'; runId: string } | null {
    const runId = (row.op === 'stage.run' ? row.parentRunId : null) ?? row.runId;
    return runId ? { tab: 'trace', runId } : null;
}

/** The columns after the operation name; the table and the stacked layout both render these. */
const COLUMNS: ReadonlyArray<{ label: string; cell: (row: OperationListRow) => ReactNode }> = [
    { label: 'Target', cell: (row) => recorded(row.target) },
    { label: 'Executor', cell: (row) => recorded(row.executor) },
    { label: 'Turn', cell: (row) => <TurnText turn={row.turn} /> },
    { label: 'Work (now)', cell: workText },
    { label: 'Duration', cell: (row) => formatDuration(row.durationMs) },
    {
        label: 'Parent run',
        cell: (row) =>
            row.parentRunId ? <span title={row.parentRunId}>{shortId(row.parentRunId)}</span> : recorded(null),
    },
];

function OperationName({ row, onNavigate }: { row: OperationListRow } & Pick<OperationsListProps, 'onNavigate'>) {
    const target = operationRunTarget(row);
    if (target === null || onNavigate === undefined) return <span>{recorded(row.op)}</span>;
    return (
        <button
            type="button"
            className="link text-left"
            data-testid="observability-operations-open"
            onClick={() => onNavigate(target)}
        >
            {recorded(row.op)}
        </button>
    );
}

export function OperationsList({ timeRange, onNavigate }: OperationsListProps) {
    const fetchIdRef = useRef(0);
    const isCompact = useMediaQuery('(max-width: 639px)');
    const [state, setState] = useState<{
        status: 'loading' | 'ready' | 'error';
        rows: OperationListRow[];
        truncated: boolean;
        error?: string;
    }>({
        status: 'loading',
        rows: [],
        truncated: false,
    });

    useEffect(() => {
        const fetchId = ++fetchIdRef.current;
        const controller = new AbortController();
        setState({ status: 'loading', rows: [], truncated: false });
        void (async () => {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange ?? '4h', nowMs);
                const params = new URLSearchParams();
                if (sinceIso) params.set('since', sinceIso);
                params.set('until', new Date(nowMs).toISOString());
                params.set('operations', '1');
                const url = `${resolveApiUrl()}/observability/a2a?${params.toString()}`;
                const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }), 10_000);
                if (fetchId !== fetchIdRef.current) return;
                if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
                const parsed = parseOperationsList(await res.json());
                if (parsed === null) throw new Error('operations response failed validation');
                if (fetchId !== fetchIdRef.current) return;
                setState({ status: 'ready', rows: parsed.rows, truncated: parsed.truncated });
            } catch (err: unknown) {
                if (controller.signal.aborted) return;
                if (fetchId !== fetchIdRef.current) return;
                setState({
                    status: 'error',
                    rows: [],
                    truncated: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
        })();
        return () => controller.abort();
    }, [timeRange]);

    return (
        <div
            className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
            data-testid="observability-operations-list"
            data-a2a-tab
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Operations</h3>
                {state.status === 'ready' && state.truncated ? (
                    <span className="text-[10px] text-base-content/60" data-testid="observability-operations-truncated">
                        Truncated to the newest 100 operations; narrow the time range for older ones.
                    </span>
                ) : null}
            </div>
            {state.status === 'loading' ? (
                <p className="text-xs text-base-content/60" data-testid="observability-operations-loading">
                    Loading operations…
                </p>
            ) : null}
            {state.status === 'error' ? (
                <p className="text-xs text-error" data-testid="observability-operations-error">
                    Failed to load operations: {state.error}
                </p>
            ) : null}
            {state.status === 'ready' && state.rows.length === 0 ? (
                <p className="text-xs text-base-content/50" data-testid="observability-operations-empty">
                    No operations recorded in this time range.
                </p>
            ) : null}
            {state.status === 'ready' && state.rows.length > 0 && isCompact ? (
                <ul className="flex flex-col gap-3 font-mono text-xs" data-testid="observability-operations-stacked">
                    {listKeys(state.rows).map(({ key, row }) => (
                        <li
                            key={key}
                            className="flex flex-col gap-0.5 border-t border-base-content/10 pt-2"
                            data-testid="observability-operations-row"
                        >
                            <OperationName row={row} onNavigate={onNavigate} />
                            <dl className="grid grid-cols-[auto_1fr] gap-x-3">
                                {COLUMNS.map(({ label, cell }) => (
                                    <div key={label} className="contents">
                                        <dt className="text-spur-text-muted">{label}</dt>
                                        <dd className="break-words min-w-0">{cell(row)}</dd>
                                    </div>
                                ))}
                            </dl>
                        </li>
                    ))}
                </ul>
            ) : null}
            {state.status === 'ready' && state.rows.length > 0 && !isCompact ? (
                <div className="overflow-x-auto">
                    <table
                        className="table table-xs w-full font-mono text-xs"
                        data-testid="observability-operations-table"
                    >
                        <thead>
                            <tr>
                                <th>Operation</th>
                                {COLUMNS.map(({ label }) => (
                                    <th key={label}>{label}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {listKeys(state.rows).map(({ key, row }) => (
                                <tr key={key} data-testid="observability-operations-row">
                                    <td>
                                        <OperationName row={row} onNavigate={onNavigate} />
                                    </td>
                                    {COLUMNS.map(({ label, cell }) => (
                                        <td key={label}>{cell(row)}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </div>
    );
}
