import { traceLink } from '../integrations/helpers';

/**
 * Operation execution tree (E722, docs/design/operation-trace.md §6).
 *
 * Nested semantic lists — run → steps → member runs — always expanded. Status is always icon
 * plus text, missing values read "not recorded", and nothing is hidden at 639 px.
 */

/** One operation view as the trace API returns it (§2 fields). Optional fields tolerate an older server. */
export interface TraceOperationView {
    operationId?: string | null;
    op?: string | null;
    target?: string | null;
    origin?: string | null;
    caller?: string | null;
    parentOperationId?: string | null;
    workflow?: string | null;
    stage?: string | null;
    executor?: string | null;
    message?: { id: string; threadId: string | null; createdAt: string | null } | null;
    turn?: string;
    work?: string;
    workDetail?: string | null;
    cause?: string | null;
    startedAt?: string | null;
    durationMs?: number | null;
    evidence?: string[];
}

/** One step: an operation view plus the runs its message dispatched. */
export interface TraceStep extends TraceOperationView {
    childRunIds?: string[];
}

/** One trace node as parsed from `GET /api/observability/agent-trace/:runId`. */
export interface TraceTreeNode {
    runId: string;
    kind: 'workflow' | 'agent';
    status: string;
    parentRunId: string | null;
    steps?: TraceStep[];
}

const NOT_RECORDED = 'not recorded';

function statusMark(status: string): { icon: string; label: string; tone: string } {
    const normalized = status.toLowerCase();
    if (['done', 'exited', 'completed', 'pass', 'passed'].includes(normalized)) {
        return { icon: '✓', label: status, tone: 'text-success' };
    }
    if (['failed', 'errored', 'interrupted', 'fail'].includes(normalized)) {
        return { icon: '✗', label: status, tone: 'text-error' };
    }
    if (['running', 'pending', 'paused', 'testing'].includes(normalized)) {
        return { icon: '…', label: status, tone: 'text-warning' };
    }
    return { icon: '•', label: status, tone: 'text-spur-text-muted' };
}

/** Shorten an id for display while keeping both ends; full value stays in the copy button. */
export function shortId(id: string): string {
    return id.length <= 14 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`;
}

/** Recorded duration as text, or `not recorded`. */
export function formatDuration(durationMs: number | null | undefined): string {
    if (durationMs === null || durationMs === undefined) return NOT_RECORDED;
    return durationMs < 1000 ? `${durationMs} ms` : `${(durationMs / 1000).toFixed(1)} s`;
}

/** The text one absent value shows. */
export const NOT_RECORDED_LABEL = NOT_RECORDED;

interface TreeLayout {
    roots: string[];
    /** Runs a step claims, keyed by the claimed run id. */
    claimedBy: Map<string, TraceStep>;
    /** Runs under a parent run that no step claims, keyed by parent run id. */
    unclaimed: Map<string, string[]>;
    byId: Map<string, TraceTreeNode>;
    /** Folded `<parentId>:<action>` duplicates removed, and the requested id remapped to its parent. */
    requestedRunId: string;
}

/** Lay out the tree: fold `<parent>:<action>` duplicates, claim children by step, keep order. */
export function layoutTraceTree(nodes: TraceTreeNode[], requestedRunId: string): TreeLayout {
    const byId = new Map<string, TraceTreeNode>();
    for (const node of nodes) byId.set(node.runId, node);
    const folded = new Set<string>();
    const parentOfRequested = (id: string): string => {
        const node = byId.get(id);
        if (node?.parentRunId === null || node?.parentRunId === undefined) return id;
        if (id.startsWith(`${node.parentRunId}:`)) return node.parentRunId;
        return id;
    };
    for (const node of nodes) {
        if (node.parentRunId !== null && node.runId.startsWith(`${node.parentRunId}:`)) folded.add(node.runId);
    }
    const claimedBy = new Map<string, TraceStep>();
    const claimedIds = new Set<string>();
    for (const node of nodes) {
        for (const step of node.steps ?? []) {
            for (const childId of step.childRunIds ?? []) {
                if (claimedBy.has(childId) || !byId.has(childId)) continue;
                claimedBy.set(childId, step);
                claimedIds.add(childId);
            }
        }
    }
    const unclaimed = new Map<string, string[]>();
    const roots: string[] = [];
    for (const node of nodes) {
        if (folded.has(node.runId)) continue;
        if (node.parentRunId === null || !byId.has(node.parentRunId) || folded.has(node.parentRunId)) {
            if (!claimedIds.has(node.runId)) roots.push(node.runId);
            continue;
        }
        if (claimedIds.has(node.runId)) continue;
        const siblings = unclaimed.get(node.parentRunId) ?? [];
        siblings.push(node.runId);
        unclaimed.set(node.parentRunId, siblings);
    }
    return {
        roots,
        claimedBy,
        unclaimed,
        byId,
        requestedRunId: parentOfRequested(requestedRunId),
    };
}

function IdLabel({ id, label }: { id: string; label?: string }) {
    return (
        <span className="inline-flex items-center gap-1">
            <span className="font-mono text-[10px] break-all" title={id}>
                {shortId(id)}
            </span>
            <button
                type="button"
                className="text-[10px] link"
                aria-label={`Copy ${label ?? 'id'} ${id}`}
                title={id}
                onClick={() => {
                    void navigator.clipboard?.writeText(id);
                }}
            >
                copy
            </button>
        </span>
    );
}

function ValueRow({ term, value }: { term: string; value: string }) {
    return (
        <div className="flex flex-wrap gap-x-2">
            <dt className="text-spur-text-muted">{term}</dt>
            <dd className={value === NOT_RECORDED ? 'text-spur-text-muted' : undefined}>{value}</dd>
        </div>
    );
}

function StepRow({ step, onOpenRun }: { step: TraceStep; onOpenRun?: (runId: string) => void }) {
    const turn = step.turn ?? NOT_RECORDED;
    const work = step.work ?? NOT_RECORDED;
    const executor = step.executor ?? NOT_RECORDED;
    const opName = step.op ?? NOT_RECORDED;
    const target = step.target ?? null;
    const failed = turn === 'failed' || step.cause !== null;
    const memberRunId = step.childRunIds?.[0];
    return (
        <li className="flex flex-col gap-1 pl-2 border-l border-base-content/10" data-trace-step={opName}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-semibold uppercase text-spur-text-muted">
                    {step.stage ?? NOT_RECORDED}
                </span>
                <span>
                    {opName}
                    {target === null ? null : (
                        <>
                            {' · '}
                            <span className="font-mono text-[10px]">{target}</span>
                        </>
                    )}
                </span>
                <span className="text-spur-text-muted">{executor}</span>
                <span className="text-spur-text-muted">{formatDuration(step.durationMs)}</span>
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
                <ValueRow term="Turn" value={turn} />
                <ValueRow
                    term="Work (now)"
                    value={
                        work === 'done'
                            ? 'done'
                            : work === 'not-done'
                              ? `not done — ${step.workDetail ?? NOT_RECORDED}`
                              : NOT_RECORDED
                    }
                />
                {failed ? (
                    <div className="flex flex-col sm:col-span-2">
                        <dt className="text-spur-text-muted">Cause</dt>
                        <dd className="break-words" data-testid="trace-step-cause">
                            {step.cause ?? NOT_RECORDED}
                        </dd>
                        {memberRunId === undefined ? null : (
                            <dd className="pt-0.5">
                                <a
                                    className="link"
                                    href={traceLink(memberRunId) ?? '#'}
                                    onClick={
                                        onOpenRun === undefined
                                            ? undefined
                                            : (event) => {
                                                  event.preventDefault();
                                                  onOpenRun(memberRunId);
                                              }
                                    }
                                >
                                    Member run <span className="font-mono text-[10px]">{shortId(memberRunId)}</span>
                                </a>
                            </dd>
                        )}
                    </div>
                ) : null}
                <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                    <dt className="text-spur-text-muted">Evidence</dt>
                    <dd className="break-all">
                        {(step.evidence ?? []).length === 0
                            ? NOT_RECORDED
                            : (step.evidence ?? []).map((entry) => (
                                  <span key={entry} className="mr-2 font-mono text-[10px]">
                                      {entry}
                                  </span>
                              ))}
                    </dd>
                </div>
            </dl>
        </li>
    );
}

/** Stable per-attempt step keys: content plus an occurrence count, never an array index. */
function stepKeys(steps: TraceStep[], runId: string): Array<{ key: string; step: TraceStep }> {
    const seen = new Map<string, number>();
    return steps.map((step) => {
        const base = `${runId}-${step.stage ?? ''}-${step.op ?? ''}-${step.target ?? ''}-${step.startedAt ?? ''}`;
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        return { key: `${base}-${count}`, step };
    });
}

function RunNode({
    node,
    layout,
    onOpenRun,
}: {
    node: TraceTreeNode;
    layout: TreeLayout;
    onOpenRun?: (runId: string) => void;
}) {
    const mark = statusMark(node.status);
    const isRequested = layout.requestedRunId === node.runId;
    const steps = node.steps ?? [];
    const direct = layout.unclaimed.get(node.runId) ?? [];
    return (
        <li className="flex flex-col gap-1">
            <div
                className="flex flex-wrap items-center gap-2 text-xs"
                aria-current={isRequested ? 'true' : undefined}
                data-trace-node={node.runId}
                data-trace-node-requested={isRequested ? 'true' : undefined}
            >
                <span className={mark.tone} aria-hidden="true">
                    {mark.icon}
                </span>
                <span>{mark.label}</span>
                <span className="text-[10px] font-semibold uppercase text-spur-text-muted">{node.kind}</span>
                <IdLabel id={node.runId} label="run" />
            </div>
            {steps.length > 0 || direct.length > 0 ? (
                <ul className="flex flex-col gap-1 pl-2 sm:pl-4 border-l border-base-content/10">
                    {stepKeys(steps, node.runId).map(({ key, step }) => (
                        <FragmentStep key={key} step={step} layout={layout} onOpenRun={onOpenRun} />
                    ))}
                    {direct.map((childId) => {
                        const child = layout.byId.get(childId);
                        return child === undefined ? null : (
                            <RunNode key={childId} node={child} layout={layout} onOpenRun={onOpenRun} />
                        );
                    })}
                </ul>
            ) : null}
        </li>
    );
}

function FragmentStep({
    step,
    layout,
    onOpenRun,
}: {
    step: TraceStep;
    layout: TreeLayout;
    onOpenRun?: (runId: string) => void;
}) {
    const children = (step.childRunIds ?? []).filter(
        (childId) => layout.claimedBy.get(childId) === step && layout.byId.has(childId),
    );
    return (
        <>
            <StepRow step={step} onOpenRun={onOpenRun} />
            {children.length > 0 ? (
                <li>
                    <ul className="flex flex-col gap-1 pl-2 sm:pl-4 border-l border-base-content/10">
                        {children.map((childId) => {
                            const child = layout.byId.get(childId);
                            return child === undefined ? null : (
                                <RunNode key={childId} node={child} layout={layout} onOpenRun={onOpenRun} />
                            );
                        })}
                    </ul>
                </li>
            ) : null}
        </>
    );
}

/**
 * Render one run's lineage as a nested tree: run → step → member run. An old server response
 * without steps renders the run rows only.
 */
export function OperationTree({
    tree,
    runId,
    onOpenRun,
}: {
    tree: { rootRunId: string; nodes: TraceTreeNode[] };
    runId: string;
    onOpenRun?: (runId: string) => void;
}) {
    const layout = layoutTraceTree(tree.nodes, runId);
    if (layout.roots.length === 0) return <p className="text-xs text-spur-text-muted">{NOT_RECORDED}</p>;
    return (
        <ul className="flex flex-col gap-1 text-xs" data-testid="trace-exact-run-nodes">
            {layout.roots.map((rootId) => {
                const node = layout.byId.get(rootId);
                return node === undefined ? null : (
                    <RunNode key={rootId} node={node} layout={layout} onOpenRun={onOpenRun} />
                );
            })}
        </ul>
    );
}
