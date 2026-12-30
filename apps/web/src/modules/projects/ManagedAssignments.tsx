import type { FleetAssignmentDto, FleetAssignmentsResponse } from '@gobing-ai/spur-contracts';
import { useEffect, useRef, useState } from 'react';
import { resolveApiUrl } from '../../lib/rpc-client';
import { fetchWithTimeout } from '../../lib/rpc-fetch';

/** Human-readable usage line — unknown is never rendered as zero. */
function usageText(row: FleetAssignmentDto): string {
    if (row.usage.status === 'fresh') return `usage fresh — ${row.usage.availableSlots ?? 0} slots free`;
    return `usage unknown (${row.usage.unknownReason ?? 'missing'})`;
}

/** Human-readable status facts for one assignment; every state is text, never colour alone. */
function assignmentFacts(row: FleetAssignmentDto): string[] {
    const facts = [
        `state ${row.state}`,
        `deployment ${row.deployment ?? 'none'}`,
        `member ${row.member}`,
        `thread ${row.contextId}`,
    ];
    if (row.parentAssignmentId !== null) facts.push(`parent ${row.parentAssignmentId}`);
    if (row.wbs !== null) facts.push(`wbs ${row.wbs}`);
    if (row.approval !== null) facts.push(`approval ${row.approval}`);
    if (row.cancellation !== null) facts.push(`cancellation ${row.cancellation}`);
    facts.push(usageText(row));
    if (row.observationAgeMs !== null) facts.push(`last observation ${Math.round(row.observationAgeMs / 1000)}s ago`);
    else facts.push('last observation none');
    if (row.failureReason !== null) facts.push(`failure ${row.failureReason}`);
    for (const evidence of row.evidence) facts.push(`evidence ${evidence.reference}`);
    for (const attempt of row.attempts) {
        facts.push(
            `attempt ${attempt.attempt} ${attempt.state}${attempt.outcome === null ? '' : ` ${attempt.outcome}`}`,
        );
    }
    return facts;
}

async function readAssignments(
    query: URLSearchParams,
    signal?: AbortSignal,
): Promise<FleetAssignmentsResponse | 'forbidden' | null> {
    const items: FleetAssignmentDto[] = [];
    while (true) {
        const url = `${resolveApiUrl()}/project/fleet/assignments${query.toString() === '' ? '' : `?${query}`}`;
        const res = await fetchWithTimeout(
            new Request(url, { credentials: 'same-origin', ...(signal === undefined ? {} : { signal }) }),
        );
        if (res.status === 403) return 'forbidden';
        if (!res.ok) return null;
        const body = (await res.json()) as Partial<FleetAssignmentsResponse> | null;
        if (body === null || typeof body !== 'object' || !Array.isArray(body.items)) return null;
        items.push(...body.items);
        if (!body.nextCursor)
            return { project: body.project ?? '', items, nextCursor: null, counts: body.counts ?? {} };
        if (body.nextCursor === query.get('cursor')) return null;
        query.set('cursor', body.nextCursor);
    }
}

/**
 * G95 1755 — the operator view of managed work: authorized assignments with parent, deployment and
 * state filters. Keyboard-only: native labelled controls keep visible focus; Escape clears the
 * filters and returns focus to the first control. Inaccessible rows are hidden server-side.
 */
export function ManagedAssignments({ projectPath }: { projectPath: string | null | undefined }) {
    const [parent, setParent] = useState('');
    const [provider, setProvider] = useState('');
    const [state, setState] = useState('');
    const [data, setData] = useState<FleetAssignmentsResponse | null>(null);
    const [denied, setDenied] = useState(false);
    const parentRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        setData(null);
        const query = new URLSearchParams();
        if (projectPath) query.set('project', projectPath);
        if (parent !== '') query.set('parent', parent);
        if (provider !== '') query.set('provider', provider);
        if (state !== '') query.set('state', state);
        try {
            void readAssignments(query, controller.signal)
                .then((result) => {
                    if (result === 'forbidden') {
                        setDenied(true);
                        setData(null);
                        return;
                    }
                    setDenied(false);
                    setData(result);
                })
                .catch(() => {});
        } catch {
            // An environment without a usable fetch seam leaves the panel empty, never throws.
        }
        return () => controller.abort();
    }, [parent, provider, state, projectPath]);

    const clearFilters = () => {
        setParent('');
        setProvider('');
        setState('');
        parentRef.current?.focus();
    };

    const rows = data?.items ?? [];
    const deployments = [
        ...new Set(rows.map((row) => row.deployment).filter((value): value is string => value !== null)),
    ];
    const states = [...new Set(rows.map((row) => row.state))];
    return (
        <div className="space-y-2" data-managed-work>
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold tracking-tight text-spur-text">Managed work</h3>
                <span className="text-xs text-spur-text-muted">
                    operational assignments — outside WBS completion totals
                </span>
            </div>
            <form
                aria-label="Filter managed assignments"
                className="flex flex-wrap items-end gap-3 p-2 bg-spur-surface border border-spur-border rounded-lg"
                onSubmit={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.stopPropagation();
                        clearFilters();
                    }
                }}
            >
                <label className="flex flex-col text-xs text-spur-text-muted gap-1">
                    Parent assignment
                    <input
                        ref={parentRef}
                        data-filter-parent
                        type="text"
                        value={parent}
                        onChange={(event) => setParent(event.target.value)}
                        className="px-2 py-1 text-sm text-spur-text bg-spur-surface-2 border border-spur-border rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-spur-accent"
                    />
                </label>
                <label className="flex flex-col text-xs text-spur-text-muted gap-1">
                    Deployment
                    <select
                        data-filter-deployment
                        value={provider}
                        onChange={(event) => setProvider(event.target.value)}
                        className="px-2 py-1 text-sm text-spur-text bg-spur-surface-2 border border-spur-border rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-spur-accent"
                    >
                        <option value="">All deployments</option>
                        {deployments.map((value) => (
                            <option key={value} value={value}>
                                {value}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col text-xs text-spur-text-muted gap-1">
                    State
                    <select
                        data-filter-state
                        value={state}
                        onChange={(event) => setState(event.target.value)}
                        className="px-2 py-1 text-sm text-spur-text bg-spur-surface-2 border border-spur-border rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-spur-accent"
                    >
                        <option value="">All states</option>
                        {states.map((value) => (
                            <option key={value} value={value}>
                                {value}
                            </option>
                        ))}
                    </select>
                </label>
                <button
                    type="button"
                    data-filter-clear
                    onClick={clearFilters}
                    className="px-2 py-1 text-xs text-spur-text bg-spur-surface-2 border border-spur-border rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-spur-accent"
                >
                    Clear filters (Esc)
                </button>
            </form>
            {denied && (
                <p role="alert" data-managed-denied className="text-xs text-spur-text-muted">
                    That link names work this view is not authorized to show.
                </p>
            )}
            {data !== null && (
                <p className="text-xs text-spur-text-muted" data-managed-counts>
                    {Object.entries(data.counts)
                        .map(([key, count]) => `${key} ${count}`)
                        .join(' · ') || 'no authorized assignments'}
                </p>
            )}
            {data !== null && rows.length === 0 && (
                <p className="text-xs text-spur-text-muted" data-managed-empty>
                    No authorized assignments match the filters.
                </p>
            )}
            {rows.length > 0 && (
                <ul className="space-y-1.5" data-managed-list>
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            data-assignment-row={row.id}
                            data-assignment-state={row.state}
                            className="p-2 text-xs bg-spur-surface border border-spur-border rounded-lg space-y-0.5"
                        >
                            <div className="text-spur-text font-medium">
                                {row.id} · {row.state}
                            </div>
                            {assignmentFacts(row).map((fact) => (
                                <div key={fact} className="text-spur-text-muted">
                                    {fact}
                                </div>
                            ))}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * G95 1755 — Task detail links: assignments bound to this WBS (operational rows only; they never
 * change corpus completion or WBS totals).
 */
export function LinkedAssignments({ wbs }: { wbs: string | undefined }) {
    const [rows, setRows] = useState<FleetAssignmentDto[]>([]);
    useEffect(() => {
        setRows([]);
        if (wbs === undefined) return;
        const controller = new AbortController();
        try {
            void readAssignments(new URLSearchParams(), controller.signal)
                .then((result) => {
                    if (result === 'forbidden' || result === null) {
                        setRows([]);
                        return;
                    }
                    setRows(result.items.filter((row) => row.wbs?.endsWith(`:${wbs}`) === true));
                })
                .catch(() => {});
        } catch {
            setRows([]);
        }
        return () => controller.abort();
    }, [wbs]);
    if (wbs === undefined) return null;
    return (
        <section data-linked-assignments className="mt-2 space-y-1 text-xs">
            <h4 className="font-semibold text-spur-text">Linked fleet work</h4>
            {rows.length === 0 ? (
                <p className="text-spur-text-muted">No linked assignments for {wbs}.</p>
            ) : (
                <ul className="space-y-1">
                    {rows.map((row) => (
                        <li key={row.id} data-linked-assignment={row.id} className="text-spur-text-muted">
                            {row.id} · {row.state}
                            {row.approval === null ? '' : ` · approval ${row.approval}`}
                            {row.evidence.length > 0
                                ? ` · evidence ${row.evidence.map((e) => e.reference).join(', ')}`
                                : ''}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
