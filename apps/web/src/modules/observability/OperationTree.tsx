import type { ReactNode } from 'react';
import { messageLink, traceLink } from '../../lib/integration-helpers';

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

/**
 * Lay out the tree: fold `<parent>:<action>` duplicates into their parent (steps and children
 * included), claim children by step, keep order.
 */
export function layoutTraceTree(rawNodes: TraceTreeNode[], requestedRunId: string): TreeLayout {
    const foldedInto = new Map<string, string>();
    for (const node of rawNodes) {
        if (node.parentRunId !== null && node.runId.startsWith(`${node.parentRunId}:`)) {
            foldedInto.set(node.runId, node.parentRunId);
        }
    }
    const kept = (id: string): string => foldedInto.get(id) ?? id;
    const byId = new Map<string, TraceTreeNode>();
    for (const node of rawNodes) {
        if (foldedInto.has(node.runId)) continue;
        byId.set(node.runId, { ...node, parentRunId: node.parentRunId === null ? null : kept(node.parentRunId) });
    }
    for (const node of rawNodes) {
        const parent = byId.get(foldedInto.get(node.runId) ?? '');
        if (parent !== undefined && node.steps !== undefined) parent.steps = [...(parent.steps ?? []), ...node.steps];
    }
    const nodes = [...byId.values()];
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
        if (node.parentRunId === null || !byId.has(node.parentRunId)) {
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
        requestedRunId: kept(requestedRunId),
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

/** A recorded value, or the "not recorded" text for an absent one (the API spells it `not-recorded`). */
export function recorded(value: string | null | undefined): string {
    return value === null || value === undefined || value === 'not-recorded' ? NOT_RECORDED : value;
}

/** The current work condition as text, naming the unmet condition. */
export function workText(view: Pick<TraceOperationView, 'work' | 'workDetail'>): string {
    return view.work === 'not-done' ? `not done — ${recorded(view.workDetail)}` : recorded(view.work);
}

/** A turn as icon and text; an unrecorded one has no icon. */
export function TurnText({ turn }: { turn: string | undefined }) {
    const text = recorded(turn);
    if (text === NOT_RECORDED) return <span className="text-spur-text-muted">{NOT_RECORDED}</span>;
    const mark = statusMark(text);
    return (
        <>
            <span className={mark.tone} aria-hidden="true">
                {mark.icon}
            </span>{' '}
            {text}
        </>
    );
}

function ValueRow({ term, value }: { term: string; value: ReactNode }) {
    return (
        <div className="flex flex-wrap gap-x-2">
            <dt className="text-spur-text-muted">{term}</dt>
            <dd className={value === NOT_RECORDED ? 'text-spur-text-muted' : undefined}>{value}</dd>
        </div>
    );
}

function StepRow({ step }: { step: TraceStep }) {
    const opName = recorded(step.op);
    const failed = step.turn === 'failed' || typeof step.cause === 'string';
    const memberRunId = step.childRunIds?.[0];
    const memberHref = traceLink(memberRunId);
    const messageHref = step.message ? messageLink(step.message) : null;
    return (
        <li className="flex flex-col gap-1 pl-2 border-l border-base-content/10" data-trace-step={opName}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-semibold uppercase text-spur-text-muted">{recorded(step.stage)}</span>
                <span>
                    {opName}
                    {step.target ? (
                        <>
                            {' · '}
                            <span className="font-mono text-[10px]">{step.target}</span>
                        </>
                    ) : null}
                </span>
                <span className="text-spur-text-muted">{formatDuration(step.durationMs)}</span>
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
                <ValueRow term="Origin" value={recorded(step.origin)} />
                <ValueRow term="Executor" value={recorded(step.executor)} />
                <ValueRow term="Turn" value={<TurnText turn={step.turn} />} />
                <ValueRow term="Work (now)" value={workText(step)} />
                {step.message && messageHref !== null ? (
                    <ValueRow
                        term="Message"
                        value={
                            <a className="link" href={messageHref} data-testid="trace-step-message">
                                <span className="font-mono text-[10px]">{shortId(step.message.id)}</span>
                            </a>
                        }
                    />
                ) : null}
                {failed ? (
                    <div className="flex flex-col sm:col-span-2">
                        <dt className="text-spur-text-muted">Cause</dt>
                        <dd className="break-words" data-testid="trace-step-cause">
                            {step.cause ?? NOT_RECORDED}
                        </dd>
                        {memberRunId === undefined ? null : (
                            <dd className="pt-0.5">
                                Member run{' '}
                                {memberHref === null ? (
                                    <span className="font-mono text-[10px]">{shortId(memberRunId)}</span>
                                ) : (
                                    <a className="link" href={memberHref}>
                                        <span className="font-mono text-[10px]">{shortId(memberRunId)}</span>
                                    </a>
                                )}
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

function RunNode({ node, layout }: { node: TraceTreeNode; layout: TreeLayout }) {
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
                        <FragmentStep key={key} step={step} layout={layout} />
                    ))}
                    {direct.map((childId) => {
                        const child = layout.byId.get(childId);
                        return child === undefined ? null : <RunNode key={childId} node={child} layout={layout} />;
                    })}
                </ul>
            ) : null}
        </li>
    );
}

function FragmentStep({ step, layout }: { step: TraceStep; layout: TreeLayout }) {
    const children = (step.childRunIds ?? []).filter(
        (childId) => layout.claimedBy.get(childId) === step && layout.byId.has(childId),
    );
    return (
        <>
            <StepRow step={step} />
            {children.length > 0 ? (
                <li>
                    <ul className="flex flex-col gap-1 pl-2 sm:pl-4 border-l border-base-content/10">
                        {children.map((childId) => {
                            const child = layout.byId.get(childId);
                            return child === undefined ? null : <RunNode key={childId} node={child} layout={layout} />;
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
export function OperationTree({ tree, runId }: { tree: { rootRunId: string; nodes: TraceTreeNode[] }; runId: string }) {
    const layout = layoutTraceTree(tree.nodes, runId);
    if (layout.roots.length === 0) return <p className="text-xs text-spur-text-muted">{NOT_RECORDED}</p>;
    return (
        <ul className="flex flex-col gap-1 text-xs" data-testid="trace-exact-run-nodes">
            {layout.roots.map((rootId) => {
                const node = layout.byId.get(rootId);
                return node === undefined ? null : <RunNode key={rootId} node={node} layout={layout} />;
            })}
        </ul>
    );
}
