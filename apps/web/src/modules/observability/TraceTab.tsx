import { type WorkflowProgressProjectionDto, workflowProgressProjectionSchema } from '@gobing-ai/spur-contracts';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Badge, Button, Card, CardBody, CopyValueButton, Loading } from '@/ui';
import { formatDuration, formatLocalTime, statusBadgeVariant } from '../../lib/format';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { timeRangeSince } from './ObservabilityFilters';
import { OperationTree, type TraceStep, type TraceTreeNode } from './OperationTree';
import {
    buildRecovery,
    type EvidenceStatus,
    parseLinkedRuns,
    type RecoveryAction,
    type RecoveryView,
    redactForDisplay,
    selectCause,
} from './run-recovery';
import type { ObservabilityNavIntent, ObservabilityTabProps } from './tabs';

// ---------------------------------------------------------------------------
// Wire types (mirror RunStore* interfaces from run-store-service.ts)
// ---------------------------------------------------------------------------

/** One run-list row from `GET /api/runs`. */
export interface TraceRunEntry {
    id: string;
    workflowName: string | null;
    status: string;
    mode: string | null;
    agent: string | null;
    startedAt: string;
    completedAt: string | null;
}

interface RunListResult {
    runs: TraceRunEntry[];
    count: number;
    nextCursor: string | null;
    hasMore: boolean;
}

/** Run status vocabulary persisted in `runs.status` (see the run DAO). */
export const TRACE_STATUS_FILTERS = [
    'all',
    'pending',
    'running',
    'paused',
    'interrupted',
    'done',
    'failed',
    'cancelled',
] as const;

export type TraceStatusFilter = (typeof TRACE_STATUS_FILTERS)[number];

const RUNS_LIMIT = 50;

// ---------------------------------------------------------------------------
// Narrowing guards - return null on any shape mismatch
// ---------------------------------------------------------------------------

function isStr(v: unknown): v is string {
    return typeof v === 'string';
}

function isOptStr(v: unknown): v is string | null {
    return v === null || typeof v === 'string';
}

function isOptNum(v: unknown): v is number | null {
    return v === null || (typeof v === 'number' && Number.isFinite(v));
}

function parseRunListEntry(v: unknown): TraceRunEntry | null {
    if (v === null || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (
        !isStr(o.id) ||
        !isOptStr(o.workflowName) ||
        !isStr(o.status) ||
        !isOptStr(o.mode) ||
        !isOptStr(o.agent) ||
        !isStr(o.startedAt) ||
        !isOptStr(o.completedAt)
    ) {
        return null;
    }
    return {
        id: o.id,
        workflowName: o.workflowName,
        status: o.status,
        mode: o.mode,
        agent: o.agent,
        startedAt: o.startedAt,
        completedAt: o.completedAt,
    };
}

function parseRunListResponse(v: unknown): RunListResult | null {
    if (v === null || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (!Array.isArray(o.runs) || typeof o.count !== 'number') return null;
    const runs: TraceRunEntry[] = [];
    for (const r of o.runs) {
        const parsed = parseRunListEntry(r);
        if (parsed) runs.push(parsed);
    }
    return {
        runs,
        count: o.count,
        nextCursor: isStr(o.nextCursor) ? o.nextCursor : null,
        hasMore: typeof o.hasMore === 'boolean' ? o.hasMore : false,
    };
}

/** Wire shape of GET /api/observability/run-record/:runId (0929 R2). */
type RunRecordOutcome =
    | { status: 'record'; markdown: string; state: Record<string, unknown> }
    | { status: 'incomplete'; markdown: string; reason: string }
    | { status: 'legacy'; content: string }
    | { status: 'oversized'; sizeBytes: number }
    | { status: 'missing' };

function parseRunRecordOutcome(v: unknown): RunRecordOutcome | null {
    if (v === null || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (o.status === 'missing') return { status: 'missing' };
    if (o.status === 'oversized') {
        return isOptNum(o.sizeBytes) && o.sizeBytes !== null ? { status: 'oversized', sizeBytes: o.sizeBytes } : null;
    }
    if (o.status === 'legacy') return isStr(o.content) ? { status: 'legacy', content: o.content } : null;
    if (o.status === 'incomplete') {
        if (!isStr(o.markdown) || !isStr(o.reason)) return null;
        return { status: 'incomplete', markdown: o.markdown, reason: o.reason };
    }
    if (o.status === 'record') {
        if (!isStr(o.markdown)) return null;
        if (o.state === null || typeof o.state !== 'object' || Array.isArray(o.state)) return null;
        return { status: 'record', markdown: o.markdown, state: o.state as Record<string, unknown> };
    }
    return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Filter shape of the run list query, exported for URL-level tests. */
export interface TraceRunsQuery {
    status?: string;
    workflow?: string;
    since?: string;
    cursor?: string;
    limit: number;
}

/** Build the run-list request URL; `all` ranges contribute no `since`. */
export function buildRunsUrl(base: string, query: TraceRunsQuery): string {
    const params = new URLSearchParams();
    if (query.status !== undefined) params.set('status', query.status);
    if (query.workflow !== undefined) params.set('workflow', query.workflow);
    if (query.since !== undefined) params.set('since', query.since);
    if (query.cursor !== undefined) params.set('cursor', query.cursor);
    params.set('limit', String(query.limit));
    return `${base}/runs?${params.toString()}`;
}

/**
 * The History time window as copyable CLI text (E72 R7).
 *
 * History has no URL/searchParams contract, so the window is handed over as the
 * `spur history analyze` invocation the user can run for the same window.
 */
export function historyCommand(run: { startedAt: string; completedAt: string | null }): string {
    const since = `--since ${run.startedAt}`;
    return run.completedAt === null
        ? `spur history analyze ${since}`
        : `spur history analyze ${since} --until ${run.completedAt}`;
}

/** Ids of the `n` slowest attempts with a measured duration (E72 R3). */
export function slowestAttemptIds(projection: WorkflowProgressProjectionDto, n = 3): Set<string> {
    const measured: { actionRunId: string; durationMs: number }[] = [];
    for (const state of projection.states) {
        for (const action of state.actions) {
            for (const attempt of action.attempts) {
                if (attempt.durationMs !== null && Number.isFinite(attempt.durationMs)) {
                    measured.push({ actionRunId: attempt.actionRunId, durationMs: attempt.durationMs });
                }
            }
        }
    }
    measured.sort((a, b) => b.durationMs - a.durationMs);
    return new Set(measured.slice(0, n).map((attempt) => attempt.actionRunId));
}

/** Wall-clock duration of a run row, or "running" while `completedAt` is null. */
function runDuration(run: TraceRunEntry): string {
    if (run.completedAt === null) return 'running';
    const ms = Date.parse(run.completedAt) - Date.parse(run.startedAt);
    if (!Number.isFinite(ms) || ms < 0) return 'running';
    return formatDuration(ms) ?? 'running';
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/** Everything the run detail reads for one run. */
export interface RunDetailState {
    projection: WorkflowProgressProjectionDto | null;
    actions: RecoveryAction[];
    recordOutcome: RunRecordOutcome | null;
    recordStatus: EvidenceStatus;
    recordReason?: string;
    error: string | null;
    loading: boolean;
}

/** Action rows from `GET /api/runs/:runId`. Malformed rows are skipped. */
function parseDetailActions(body: unknown): RecoveryAction[] {
    if (body === null || typeof body !== 'object') return [];
    const actions = (body as { actions?: unknown }).actions;
    if (!Array.isArray(actions)) return [];
    const parsed: RecoveryAction[] = [];
    for (const row of actions) {
        if (row === null || typeof row !== 'object') continue;
        const record = row as Record<string, unknown>;
        if (typeof record.node !== 'string' || typeof record.status !== 'string') continue;
        parsed.push({
            node: record.node,
            status: record.status,
            resultSummary: record.resultSummary ?? null,
        });
    }
    return parsed;
}

/** Map a run-record read onto the evidence vocabulary. A failed read is `unread`, not `missing`. */
function evidenceFromRecord(
    outcome: RunRecordOutcome | null,
    failed: boolean,
): { status: EvidenceStatus; reason?: string } {
    if (failed || outcome === null) return { status: 'unread' };
    if (outcome.status === 'incomplete') return { status: 'incomplete', reason: outcome.reason };
    return { status: outcome.status };
}

/** Placeholder state while `loadRunDetail` is in flight. */
export const LOADING_RUN_DETAIL: RunDetailState = {
    projection: null,
    actions: [],
    recordOutcome: null,
    recordStatus: 'unread',
    error: null,
    loading: true,
};

/** Read one run's detail. Never rejects: a failed read comes back in `error`. */
export async function loadRunDetail(runId: string, signal: AbortSignal): Promise<RunDetailState> {
    const base = resolveApiUrl();
    try {
        // Progress, detail, and the run record are read together so expired
        // scratch is visible on expand. None of these routes mutate.
        const [progressRes, detailRes, recordRes] = await Promise.all([
            fetchWithTimeout(new Request(`${base}/runs/${runId}/progress`, { signal })),
            fetchWithTimeout(new Request(`${base}/runs/${runId}`, { signal })),
            fetchWithTimeout(new Request(`${base}/observability/run-record/${runId}`, { signal })),
        ]);
        let projection: WorkflowProgressProjectionDto | null = null;
        let error: string | null = null;
        if (progressRes.status === 404) error = 'Run not found';
        else if (!progressRes.ok) error = `run progress fetch failed: ${progressRes.status}`;
        else {
            try {
                const parsed = workflowProgressProjectionSchema.safeParse(await progressRes.json());
                if (!parsed.success) error = 'progress response failed schema validation';
                else projection = parsed.data;
            } catch (err) {
                error = err instanceof Error ? err.message : String(err);
            }
        }
        let actions: RecoveryAction[] = [];
        if (detailRes.ok) {
            try {
                actions = parseDetailActions(await detailRes.json());
            } catch {
                actions = [];
            }
        }
        let recordOutcome: RunRecordOutcome | null = null;
        let recordFailed = true;
        if (recordRes.ok) {
            try {
                recordOutcome = parseRunRecordOutcome(await recordRes.json());
                recordFailed = recordOutcome === null;
            } catch {
                recordFailed = true;
            }
        }
        const evidence = evidenceFromRecord(recordOutcome, recordFailed);
        return {
            projection,
            actions,
            recordOutcome,
            recordStatus: evidence.status,
            recordReason: evidence.reason,
            error,
            loading: false,
        };
    } catch (err) {
        return { ...LOADING_RUN_DETAIL, error: err instanceof Error ? err.message : String(err), loading: false };
    }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Trace tab (feature E72): workflow runs, newest first, with a per-run progress
 * detail read from the shared `GET /api/runs/:runId/progress` projection.
 *
 * The shell owns `timeRange`; this tab only reads it. Filters are server-side so
 * paging stays consistent (E72 R2). A `wbs` search param switches the list to
 * `GET /api/runs/by-wbs/:wbs` so the time window cannot hide linked runs (1307).
 */
/** The exact-run lineage the deep link opens (1440 R3): identity and shape, no logs or sessions. */
/**
 * One trace node. `steps` is absent when an older server does not send it, and when the response
 * carries no steps, so the pre-1689 shape parses byte-identically.
 */
export type AgentTraceNode = TraceTreeNode;

/** Parse one step tolerantly: known fields only, malformed values dropped, no prompt/body read. */
function parseTraceStep(raw: unknown): TraceStep | null {
    if (raw === null || typeof raw !== 'object') return null;
    const step = raw as Record<string, unknown>;
    const str = (value: unknown): string | null | undefined =>
        typeof value === 'string' ? value : value === null ? null : undefined;
    const childRunIds = Array.isArray(step.childRunIds)
        ? step.childRunIds.filter((id): id is string => typeof id === 'string')
        : undefined;
    return {
        ...(step.operationId !== undefined ? { operationId: str(step.operationId) } : {}),
        ...(step.op !== undefined ? { op: str(step.op) } : {}),
        ...(step.target !== undefined ? { target: str(step.target) } : {}),
        ...(step.origin !== undefined ? { origin: str(step.origin) } : {}),
        ...(step.caller !== undefined ? { caller: str(step.caller) } : {}),
        ...(step.parentOperationId !== undefined ? { parentOperationId: str(step.parentOperationId) } : {}),
        ...(step.workflow !== undefined ? { workflow: str(step.workflow) } : {}),
        ...(step.stage !== undefined ? { stage: str(step.stage) } : {}),
        ...(step.executor !== undefined ? { executor: str(step.executor) } : {}),
        ...(step.message !== undefined
            ? {
                  message:
                      typeof step.message === 'object' &&
                      step.message !== null &&
                      typeof (step.message as { id?: unknown }).id === 'string'
                          ? {
                                id: (step.message as { id: string }).id,
                                threadId:
                                    typeof (step.message as { threadId?: unknown }).threadId === 'string'
                                        ? ((step.message as { threadId?: string }).threadId as string)
                                        : null,
                                createdAt:
                                    typeof (step.message as { createdAt?: unknown }).createdAt === 'string'
                                        ? ((step.message as { createdAt?: string }).createdAt as string)
                                        : null,
                            }
                          : null,
              }
            : {}),
        ...(typeof step.turn === 'string' ? { turn: step.turn } : {}),
        ...(typeof step.work === 'string' ? { work: step.work } : {}),
        ...(step.workDetail !== undefined ? { workDetail: str(step.workDetail) } : {}),
        ...(step.cause !== undefined ? { cause: str(step.cause) } : {}),
        ...(step.startedAt !== undefined ? { startedAt: str(step.startedAt) } : {}),
        ...(typeof step.durationMs === 'number' ? { durationMs: step.durationMs } : {}),
        ...(Array.isArray(step.evidence)
            ? { evidence: step.evidence.filter((entry): entry is string => typeof entry === 'string') }
            : {}),
        ...(childRunIds !== undefined ? { childRunIds } : {}),
    };
}

/** `GET /api/observability/agent-trace/:runId` as the tab reads it. */
export function parseAgentTrace(raw: unknown): { rootRunId: string; nodes: AgentTraceNode[] } | null {
    if (raw === null || typeof raw !== 'object') return null;
    const value = raw as { rootRunId?: unknown; nodes?: unknown };
    if (typeof value.rootRunId !== 'string' || !Array.isArray(value.nodes)) return null;
    const nodes = value.nodes.flatMap((entry): AgentTraceNode[] => {
        if (entry === null || typeof entry !== 'object') return [];
        const node = entry as Record<string, unknown>;
        if (typeof node.runId !== 'string' || typeof node.status !== 'string') return [];
        if (node.kind !== 'workflow' && node.kind !== 'agent') return [];
        const steps = Array.isArray(node.steps)
            ? node.steps.flatMap((step): TraceStep[] => {
                  const parsed = parseTraceStep(step);
                  return parsed === null ? [] : [parsed];
              })
            : [];
        return [
            {
                runId: node.runId,
                kind: node.kind,
                status: node.status,
                parentRunId: typeof node.parentRunId === 'string' ? node.parentRunId : null,
                ...(steps.length > 0 ? { steps } : {}),
            },
        ];
    });
    return { rootRunId: value.rootRunId, nodes };
}

/**
 * The exact run a `runId` intent names. It takes precedence over the WBS/list filters: a receipt's
 * Run link must open THAT run even when the shell's time window would hide it (1440 R3).
 */
function ExactRunLineage({ runId }: { runId: string }) {
    const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error' | 'missing'; error?: string }>({
        status: 'loading',
    });
    const [tree, setTree] = useState<{ rootRunId: string; nodes: AgentTraceNode[] } | null>(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let cancelled = false;
        // `attempt` is the retry identity: this read belongs to the attempt that started it, and a
        // superseded attempt's answer is dropped.
        const forAttempt = attempt;
        const live = (): boolean => !cancelled && attempt === forAttempt;
        setState({ status: 'loading' });
        void (async () => {
            try {
                const url = `${resolveApiUrl()}/observability/agent-trace/${encodeURIComponent(runId)}`;
                const res = await fetchWithTimeout(new Request(url));
                if (!live()) return;
                if (res.status === 404) {
                    setState({ status: 'missing' });
                    return;
                }
                if (!res.ok) throw new Error(`agent trace answered ${res.status}`);
                const parsed = parseAgentTrace(await res.json());
                if (parsed === null) throw new Error('agent trace response failed schema validation');
                setTree(parsed);
                setState({ status: 'ready' });
            } catch (error) {
                if (live())
                    setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [runId, attempt]);
    return (
        <div
            className="bg-base-200 rounded-xl border border-base-content/10 p-3 flex flex-col gap-2"
            data-trace-exact-run={runId}
        >
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                    Run <span className="font-mono text-xs">{runId}</span>
                </h3>
                <button
                    type="button"
                    className="text-xs link"
                    onClick={() => setAttempt((value) => value + 1)}
                    data-testid="trace-exact-run-retry"
                >
                    Retry
                </button>
            </div>
            {state.status === 'loading' ? <Loading size="sm" /> : null}
            {state.status === 'missing' ? (
                <p className="text-xs text-spur-text-muted" data-testid="trace-exact-run-missing">
                    No run <span className="font-mono">{runId}</span> is stored in this project.
                </p>
            ) : null}
            {state.status === 'error' ? (
                <p className="text-xs text-error" data-testid="trace-exact-run-error">
                    {state.error}
                </p>
            ) : null}
            {state.status === 'ready' && tree !== null ? (
                <>
                    <p className="text-xs text-spur-text-muted">
                        Root <span className="font-mono">{tree.rootRunId}</span> · {tree.nodes.length} run(s) in the
                        lineage
                    </p>
                    <OperationTree tree={tree} runId={runId} />
                </>
            ) : null}
        </div>
    );
}

export default function TraceTab({ timeRange, onNavigate, navIntent }: ObservabilityTabProps) {
    const [params] = useSearchParams();
    const linkedParam = params.get('wbs');
    const linkedWbs = linkedParam !== null && linkedParam !== '' ? linkedParam : null;
    const exactParam = params.get('runId');
    // 1668 R2/R3: the Workflow tab's Trace action lands here with a `{ tab: 'trace', runId }` intent;
    // it selects the same exact-run lineage the `?runId=` deep link opens.
    const intentRunId = navIntent?.tab === 'trace' && navIntent.runId !== '' ? navIntent.runId : null;
    const exactRunId = exactParam !== null && exactParam !== '' ? exactParam : intentRunId;
    const [statusFilter, setStatusFilter] = useState<TraceStatusFilter>('all');
    const [workflowFilter, setWorkflowFilter] = useState('');
    const [runs, setRuns] = useState<TraceRunEntry[]>([]);
    const [rejectedIds, setRejectedIds] = useState<string[]>([]);
    const [taskStatus, setTaskStatus] = useState<string | null>(null);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [listError, setListError] = useState<string | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
    const [detailCache, setDetailCache] = useState<Map<string, RunDetailState>>(new Map());
    const listAbortRef = useRef<AbortController | null>(null);
    const listGenRef = useRef(0);
    const loadMoreAbortRef = useRef<AbortController | null>(null);
    const detailAbortMapRef = useRef<Map<string, AbortController>>(new Map());

    useEffect(
        () => () => {
            for (const controller of detailAbortMapRef.current.values()) {
                controller.abort();
            }
            detailAbortMapRef.current.clear();
        },
        [],
    );

    const since = useMemo(() => timeRangeSince(timeRange), [timeRange]);
    const queryFilters = useMemo(
        () => ({
            ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
            ...(workflowFilter !== '' ? { workflow: workflowFilter } : {}),
            ...(since !== undefined ? { since } : {}),
        }),
        [statusFilter, workflowFilter, since],
    );

    // First page of the time-windowed list. Re-running it resets paging, so the
    // effect keys on this callback: every filter and the shell `timeRange` change
    // its identity (E72 R2), and Retry invokes it again after a failed fetch.
    const loadWindow = useCallback(() => {
        listGenRef.current += 1;
        listAbortRef.current?.abort();
        loadMoreAbortRef.current?.abort();
        loadMoreAbortRef.current = null;
        // The superseded page's `finally` is fenced to its own generation, so clear its flag here.
        setLoadingMore(false);
        const controller = new AbortController();
        listAbortRef.current = controller;
        setListStatus('loading');
        setListError(null);
        void (async () => {
            try {
                const url = buildRunsUrl(resolveApiUrl(), { ...queryFilters, limit: RUNS_LIMIT });
                const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }));
                if (!res.ok) throw new Error(`runs fetch failed: ${res.status}`);
                const body = parseRunListResponse(await res.json());
                if (!body) throw new Error('runs response failed schema validation');
                if (controller.signal.aborted) return;
                setRuns(body.runs);
                setRejectedIds([]);
                setTaskStatus(null);
                setNextCursor(body.nextCursor);
                setHasMore(body.hasMore);
                setListStatus('ready');
            } catch (err) {
                if (controller.signal.aborted) return;
                setListError(err instanceof Error ? err.message : String(err));
                setListStatus('error');
            }
        })();
    }, [queryFilters]);

    // Linked runs ignore the shell time window. Status and workflow stay client-side.
    const loadLinked = useCallback(() => {
        if (linkedWbs === null) return;
        listGenRef.current += 1;
        listAbortRef.current?.abort();
        loadMoreAbortRef.current?.abort();
        loadMoreAbortRef.current = null;
        // The superseded page's `finally` is fenced to its own generation, so clear its flag here.
        setLoadingMore(false);
        const controller = new AbortController();
        listAbortRef.current = controller;
        setListStatus('loading');
        setListError(null);
        const wbs = linkedWbs;
        void (async () => {
            try {
                const base = resolveApiUrl();
                const listUrl = `${base}/runs/by-wbs/${encodeURIComponent(wbs)}?limit=200`;
                const taskUrl = /^\d{4}$/.test(wbs) ? `${base}/tasks/${wbs}` : null;
                const [res, taskRes] = await Promise.all([
                    fetchWithTimeout(new Request(listUrl, { signal: controller.signal })),
                    taskUrl === null
                        ? Promise.resolve(null)
                        : fetchWithTimeout(new Request(taskUrl, { signal: controller.signal })).catch(() => null),
                ]);
                if (!res.ok) throw new Error(`runs fetch failed: ${res.status}`);
                const parsed = parseLinkedRuns(await res.json());
                if (!parsed) throw new Error('runs response failed schema validation');
                if (controller.signal.aborted) return;
                let status: string | null = null;
                if (taskRes?.ok) {
                    try {
                        const body = (await taskRes.json()) as { data?: { status?: unknown } };
                        status = typeof body.data?.status === 'string' ? body.data.status : null;
                    } catch {
                        status = null;
                    }
                }
                setRuns(parsed.runs);
                setRejectedIds(parsed.rejectedIds);
                setTaskStatus(status);
                setNextCursor(null);
                setHasMore(false);
                setListStatus('ready');
            } catch (err) {
                if (controller.signal.aborted) return;
                setListError(err instanceof Error ? err.message : String(err));
                setListStatus('error');
            }
        })();
    }, [linkedWbs]);

    const reloadList = useCallback(() => {
        if (linkedWbs !== null) loadLinked();
        else loadWindow();
    }, [linkedWbs, loadLinked, loadWindow]);

    useEffect(() => {
        if (linkedWbs !== null || exactRunId !== null) return;
        loadWindow();
        return () => listAbortRef.current?.abort();
    }, [linkedWbs, exactRunId, loadWindow]);

    useEffect(() => {
        if (linkedWbs === null || exactRunId !== null) return;
        loadLinked();
        return () => listAbortRef.current?.abort();
    }, [linkedWbs, exactRunId, loadLinked]);

    // Load more: same filters, opaque keyset cursor (E72 R2), fenced to current list generation.
    const loadMore = useCallback(async () => {
        if (nextCursor === null || !hasMore || loadingMore) return;
        const myGen = listGenRef.current;
        loadMoreAbortRef.current?.abort();
        const controller = new AbortController();
        loadMoreAbortRef.current = controller;
        setLoadingMore(true);
        try {
            const url = buildRunsUrl(resolveApiUrl(), { ...queryFilters, cursor: nextCursor, limit: RUNS_LIMIT });
            const res = await fetchWithTimeout(new Request(url, { signal: controller.signal }));
            if (!res.ok) throw new Error(`runs fetch failed: ${res.status}`);
            const body = parseRunListResponse(await res.json());
            if (!body) throw new Error('runs response failed schema validation');
            if (controller.signal.aborted || myGen !== listGenRef.current) return;
            setRuns((prev) => {
                const seen = new Set(prev.map((run) => run.id));
                return [...prev, ...body.runs.filter((run) => !seen.has(run.id))];
            });
            setNextCursor(body.nextCursor);
            setHasMore(body.hasMore);
        } catch (err) {
            if (controller.signal.aborted || myGen !== listGenRef.current) return;
            setListError(err instanceof Error ? err.message : String(err));
        } finally {
            if (myGen === listGenRef.current) setLoadingMore(false);
        }
    }, [nextCursor, hasMore, loadingMore, queryFilters]);

    // Only a finished run's detail is final; a live run or a failed read is fetched again on re-expand.
    const toggleRun = useCallback(
        (runId: string) => {
            if (expandedRunId === runId) {
                setExpandedRunId(null);
                return;
            }
            setExpandedRunId(runId);
            const cached = detailCache.get(runId);
            const status = runs.find((run) => run.id === runId)?.status ?? '';
            const final = ['done', 'failed', 'cancelled'].includes(status);
            if (cached?.loading || (cached && cached.error === null && final)) return;

            const store = (state: RunDetailState) => setDetailCache((prev) => new Map(prev).set(runId, state));
            if (!cached || cached.error !== null) store(LOADING_RUN_DETAIL);

            const controller = new AbortController();
            detailAbortMapRef.current.get(runId)?.abort();
            detailAbortMapRef.current.set(runId, controller);
            void loadRunDetail(runId, controller.signal).then((state) => {
                if (!controller.signal.aborted) store(state);
                if (detailAbortMapRef.current.get(runId) === controller) detailAbortMapRef.current.delete(runId);
            });
        },
        [expandedRunId, detailCache, runs],
    );

    // Workflow options come from the names already loaded, plus the active
    // selection so a chosen workflow stays selectable after filtering (E72 R2).
    const workflowOptions = useMemo(() => {
        const names = new Set<string>();
        for (const run of runs) {
            if (run.workflowName !== null && run.workflowName !== '') names.add(run.workflowName);
        }
        const options = Array.from(names).sort();
        if (workflowFilter !== '' && !options.includes(workflowFilter)) options.unshift(workflowFilter);
        return options;
    }, [runs, workflowFilter]);

    const visibleRuns = useMemo(() => {
        if (linkedWbs === null) return runs;
        return runs.filter((run) => {
            if (statusFilter !== 'all' && run.status !== statusFilter) return false;
            if (workflowFilter !== '' && run.workflowName !== workflowFilter) return false;
            return true;
        });
    }, [runs, linkedWbs, statusFilter, workflowFilter]);

    const detailState = expandedRunId === null ? undefined : detailCache.get(expandedRunId);

    // Exact-run intent wins over the list and the WBS filter: the receipt's Run link must open that
    // run even when the shell's time window or a WBS filter would not list it (1440 R3).
    if (exactRunId !== null) {
        return (
            <div className="flex flex-col gap-3" data-trace-tab data-trace-exact-run={exactRunId}>
                <ExactRunLineage runId={exactRunId} />
            </div>
        );
    }

    if (listStatus === 'loading' && runs.length === 0) {
        return (
            <div
                className="flex items-center justify-center h-32 text-spur-text-muted text-sm"
                data-trace-tab
                data-trace-linked-wbs={linkedWbs ?? undefined}
            >
                <Loading size="sm" /> Loading runs…
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3" data-trace-tab data-trace-linked-wbs={linkedWbs ?? undefined}>
            {/* Filter bar (E72 R2) */}
            <div className="flex flex-wrap items-center gap-3 bg-base-200 rounded-xl border border-base-content/10 p-3">
                <div className="flex items-center gap-2">
                    <label htmlFor="trace-status-filter" className="text-xs font-semibold text-spur-text-muted">
                        Status
                    </label>
                    <select
                        id="trace-status-filter"
                        className="bg-base-100 border border-base-content/20 rounded px-2 py-1 text-xs cursor-pointer"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value as TraceStatusFilter)}
                    >
                        {TRACE_STATUS_FILTERS.map((status) => (
                            <option key={status} value={status}>
                                {status}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="flex items-center gap-2">
                    <label htmlFor="trace-workflow-filter" className="text-xs font-semibold text-spur-text-muted">
                        Workflow
                    </label>
                    <select
                        id="trace-workflow-filter"
                        className="bg-base-100 border border-base-content/20 rounded px-2 py-1 text-xs cursor-pointer"
                        value={workflowFilter}
                        onChange={(e) => setWorkflowFilter(e.target.value)}
                    >
                        <option value="">All workflows</option>
                        {workflowOptions.map((name) => (
                            <option key={name} value={name}>
                                {name}
                            </option>
                        ))}
                    </select>
                </div>
                <span className="text-xs text-spur-text-muted ml-auto">{visibleRuns.length} run(s)</span>
            </div>

            {listError !== null && (
                <div className="text-xs text-error" role="alert">
                    Failed to load runs: {listError}
                    <Button variant="ghost" size="xs" className="ml-2" onClick={reloadList}>
                        Retry
                    </Button>
                </div>
            )}

            {rejectedIds.length > 0 && (
                <ul className="flex flex-col gap-1" data-rejected-runs>
                    {rejectedIds.map((id) => (
                        <li key={id} data-rejected-run={id} className="text-xs text-warning">
                            Linked run {id} was rejected and was not opened.
                        </li>
                    ))}
                </ul>
            )}

            {visibleRuns.length === 0 && listStatus === 'ready' && (
                <div className="p-4 text-sm text-spur-text-muted italic" data-trace-empty>
                    {linkedWbs === null ? 'No workflow runs in this window' : 'No linked runs for this task'}
                </div>
            )}

            {visibleRuns.length > 0 && (
                <ul className="flex flex-col gap-1" data-trace-run-list>
                    {visibleRuns.map((run) => {
                        const expanded = run.id === expandedRunId;
                        return (
                            <TraceRunRow
                                key={run.id}
                                run={run}
                                expanded={expanded}
                                detailState={expanded ? detailState : undefined}
                                linkedWbs={linkedWbs}
                                taskStatus={taskStatus}
                                onToggle={toggleRun}
                                onNavigate={onNavigate}
                            />
                        );
                    })}
                </ul>
            )}

            {linkedWbs === null && hasMore && (
                <div className="flex justify-center">
                    <Button variant="outline" size="xs" onClick={() => void loadMore()} disabled={loadingMore}>
                        Load more
                    </Button>
                </div>
            )}
        </div>
    );
}

const TraceRunRow = memo(function TraceRunRow({
    run,
    expanded,
    detailState,
    linkedWbs,
    taskStatus,
    onToggle,
    onNavigate,
}: {
    run: TraceRunEntry;
    expanded: boolean;
    detailState: RunDetailState | undefined;
    linkedWbs: string | null;
    taskStatus: string | null;
    onToggle: (runId: string) => void;
    onNavigate?: (intent: ObservabilityNavIntent) => void;
}) {
    return (
        <li>
            <Card className="bg-base-200 border border-base-content/10">
                <CardBody className="p-2 gap-1">
                    <RunExpandButton expanded={expanded} runId={run.id} onToggle={onToggle}>
                        <span aria-hidden="true">{expanded ? '▼' : '▶'}</span>
                        <span className="text-xs font-mono font-semibold">{run.workflowName ?? 'unknown'}</span>
                        <Badge variant={statusBadgeVariant(run.status)} size="xs">
                            {run.status}
                        </Badge>
                        <span className="text-[10px] text-spur-text-muted font-mono">
                            {formatLocalTime(run.startedAt)}
                        </span>
                        <span className="text-[10px] text-spur-text-muted font-mono">{runDuration(run)}</span>
                        {run.agent !== null && (
                            <span className="text-[10px] text-spur-text-muted ml-auto">{run.agent}</span>
                        )}
                    </RunExpandButton>

                    {expanded && detailState !== undefined && (
                        <div className="mt-2 pl-4 border-l-2 border-base-content/10">
                            <RunDetailBody
                                run={run}
                                detail={detailState}
                                wbs={linkedWbs}
                                taskStatus={taskStatus}
                                onNavigate={onNavigate}
                            />
                        </div>
                    )}
                </CardBody>
            </Card>
        </li>
    );
});

/** One run's loaded detail with its recovery panel; shared by the Trace row and the Workflow run drawer. */
export function RunDetailBody({
    run,
    detail,
    wbs,
    taskStatus,
    onNavigate,
}: {
    run: TraceRunEntry;
    detail: RunDetailState;
    wbs: string | null;
    taskStatus: string | null;
    onNavigate?: (intent: ObservabilityNavIntent) => void;
}) {
    const slowestIds = useMemo(
        () => (detail.projection ? slowestAttemptIds(detail.projection) : new Set<string>()),
        [detail.projection],
    );
    if (detail.loading) {
        return (
            <div className="flex items-center gap-2 text-xs text-spur-text-muted py-2">
                <Loading size="xs" /> Loading run detail…
            </div>
        );
    }
    return (
        <>
            {detail.error !== null && (
                <div className="text-xs text-error py-2" role="alert" data-run-detail-error>
                    {detail.error}
                </div>
            )}
            {detail.projection !== null && (
                <RunDetailPanel
                    run={run}
                    projection={detail.projection}
                    slowestIds={slowestIds}
                    onNavigate={onNavigate}
                    recordOutcome={detail.recordOutcome}
                    recordFailed={detail.recordStatus === 'unread'}
                />
            )}
            <RecoveryPanel run={run} detail={detail} wbs={wbs} taskStatus={taskStatus} />
        </>
    );
}

/** Row activator. A native button: Enter and Space arrive as clicks. */
function RunExpandButton({
    expanded,
    runId,
    onToggle,
    children,
}: {
    expanded: boolean;
    runId: string;
    onToggle: (runId: string) => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            aria-expanded={expanded}
            data-run-id={runId}
            data-run-row
            className="w-full text-left flex items-center gap-2 flex-wrap cursor-pointer"
            onClick={() => onToggle(runId)}
        >
            {children}
        </button>
    );
}

// ---------------------------------------------------------------------------
// RunDetailPanel - header, states, transitions, diagnostics, record, links
// ---------------------------------------------------------------------------

function RunDetailPanel({
    run,
    projection,
    slowestIds,
    onNavigate,
    recordOutcome,
    recordFailed,
}: {
    run: TraceRunEntry;
    projection: WorkflowProgressProjectionDto;
    slowestIds: Set<string>;
    onNavigate?: (intent: ObservabilityNavIntent) => void;
    recordOutcome: RunRecordOutcome | null;
    recordFailed: boolean;
}) {
    const command = historyCommand(run);
    return (
        <div className="space-y-3" data-run-detail>
            {/* Header (E72 R3) */}
            <div className="flex items-center gap-2 flex-wrap text-[11px]" data-run-detail-header>
                <span className="font-mono font-semibold">{projection.workflow}</span>
                <Badge variant={statusBadgeVariant(projection.status)} size="xs">
                    {projection.status}
                </Badge>
                {projection.currentState !== null && (
                    <span className="text-spur-text-muted">
                        current state:{' '}
                        <span className="font-mono" data-current-state>
                            {projection.currentState}
                        </span>
                    </span>
                )}
                {projection.definitionDigest !== null && (
                    <span className="font-mono text-spur-text-muted" title={projection.definitionDigest}>
                        {projection.definitionDigest.slice(0, 12)}
                    </span>
                )}
            </div>

            {/* States, in projection order (E72 R3) */}
            {projection.states.length > 0 && (
                <div>
                    <div className="text-[10px] uppercase text-spur-text-muted font-semibold mb-1">States</div>
                    <ol className="space-y-2">
                        {projection.states.map((state) => (
                            <li
                                key={`${state.state}:${state.visit}`}
                                data-state
                                className="text-[11px] flex flex-col gap-1"
                            >
                                <span className="flex items-center gap-2">
                                    <span className="font-mono font-semibold">{state.state}</span>
                                    <Badge variant="outline" size="xs">
                                        visit {state.visit}
                                    </Badge>
                                    <Badge variant={statusBadgeVariant(state.status)} size="xs">
                                        {state.status}
                                    </Badge>
                                </span>
                                <ul className="pl-4 space-y-1">
                                    {state.actions.map((action) => (
                                        <li key={action.actionKey} className="flex flex-col gap-0.5">
                                            <span className="flex items-center gap-2 flex-wrap">
                                                <span className="font-mono">{action.actionKey}</span>
                                                <Badge variant="outline" size="xs">
                                                    {action.kind}
                                                </Badge>
                                                <Badge variant={statusBadgeVariant(action.status)} size="xs">
                                                    {action.status}
                                                </Badge>
                                            </span>
                                            {action.attempts.length > 0 && (
                                                <ul className="pl-4 space-y-0.5">
                                                    {action.attempts.map((attempt) => {
                                                        const duration = formatDuration(attempt.durationMs);
                                                        const isSlowest = slowestIds.has(attempt.actionRunId);
                                                        return (
                                                            <li
                                                                key={attempt.actionRunId}
                                                                data-attempt={attempt.actionRunId}
                                                                data-slowest={isSlowest ? 'true' : undefined}
                                                                className={`flex items-center gap-2 flex-wrap ${
                                                                    isSlowest
                                                                        ? 'text-warning font-semibold'
                                                                        : 'text-spur-text-muted'
                                                                }`}
                                                            >
                                                                <Badge
                                                                    variant={statusBadgeVariant(attempt.status)}
                                                                    size="xs"
                                                                >
                                                                    {attempt.status}
                                                                </Badge>
                                                                {duration !== null && (
                                                                    <span className="font-mono">{duration}</span>
                                                                )}
                                                                {attempt.provenance === 'host-reported' && (
                                                                    <Badge variant="info" size="xs">
                                                                        host-reported
                                                                    </Badge>
                                                                )}
                                                                {attempt.estimated && (
                                                                    <Badge variant="warning" size="xs">
                                                                        estimated
                                                                    </Badge>
                                                                )}
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        ))}
                    </ol>
                </div>
            )}

            {/* Transitions (E72 R3) */}
            {projection.transitions.length > 0 && (
                <div>
                    <div className="text-[10px] uppercase text-spur-text-muted font-semibold mb-1">Transitions</div>
                    <ul className="space-y-0.5">
                        {projection.transitions.map((transition) => (
                            <li
                                key={`${transition.from}:${transition.to}:${transition.at}`}
                                className="text-[11px] flex items-center gap-2 flex-wrap"
                                data-transition
                            >
                                <span className="font-mono">
                                    {transition.from} → {transition.to}
                                </span>
                                {transition.trigger !== null && (
                                    <span className="text-spur-text-muted">{transition.trigger}</span>
                                )}
                                <span className="text-[10px] text-spur-text-muted font-mono ml-auto">
                                    {formatLocalTime(transition.at)}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* Resource preflight wait (1765): same stage, reason, limit, probes, times and action as trace JSON */}
            {projection.resourcePreflight !== undefined && (
                <div data-resource-preflight={projection.resourcePreflight.status}>
                    <div className="text-[10px] uppercase text-spur-text-muted font-semibold mb-1">
                        Resource preflight
                    </div>
                    <div className="text-[11px] flex items-center gap-2 flex-wrap">
                        <span className="font-mono">{projection.resourcePreflight.state}</span>
                        <Badge variant="outline" size="xs">
                            {projection.resourcePreflight.status}
                        </Badge>
                        <span className="text-spur-text-muted">
                            limit {projection.resourcePreflight.maxLevel} · probes {projection.resourcePreflight.probes}
                            /{projection.resourcePreflight.maxProbes}
                        </span>
                        {projection.resourcePreflight.reason !== null && (
                            <span className="text-warning">{projection.resourcePreflight.reason}</span>
                        )}
                    </div>
                    {projection.resourcePreflight.dueAt !== null && (
                        <div className="text-[11px] text-spur-text-muted">
                            next probe {projection.resourcePreflight.dueAt} · deadline{' '}
                            {projection.resourcePreflight.deadlineAt}
                        </div>
                    )}
                    <ul className="space-y-0.5 mt-1">
                        {projection.resourcePreflight.observations.map((observation) => (
                            <li key={observation.n} className="text-[11px] text-spur-text-muted">
                                #{observation.n} {observation.observedAt}{' '}
                                <span className="font-mono">
                                    {observation.level === null ? 'unavailable' : observation.level}
                                </span>{' '}
                                {observation.reason}
                            </li>
                        ))}
                    </ul>
                    <div className="text-[11px]" data-resource-preflight-action>
                        {projection.resourcePreflight.nextAction}
                    </div>
                </div>
            )}

            {/* Diagnostics (E72 R3) */}
            {projection.diagnostics.length > 0 && (
                <div data-diagnostics>
                    <div className="text-[10px] uppercase text-spur-text-muted font-semibold mb-1">Diagnostics</div>
                    <ul className="space-y-0.5">
                        {projection.diagnostics.map((diagnostic) => (
                            <li key={`${diagnostic.code}:${diagnostic.message}`} className="text-[11px] text-warning">
                                <span className="font-mono">{diagnostic.code}</span> {diagnostic.message}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* Bounded run-record text (E72 R4) */}
            <RunRecordSection
                runId={run.id}
                traceStatus={projection.status}
                preloaded={recordOutcome}
                preloadFailed={recordFailed}
            />

            {/* Cross-module links (E72 R6/R7) */}
            <div className="flex flex-col gap-1 border-t border-base-content/10 pt-2">
                <div>
                    <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onNavigate?.({ tab: 'system-events', runId: run.id })}
                    >
                        System events for this run
                    </Button>
                </div>
                <div className="text-[11px] flex items-center gap-2 flex-wrap">
                    <span className="text-spur-text-muted">History window:</span>
                    <span className="font-mono" data-history-window>
                        {formatLocalTime(run.startedAt)} →{' '}
                        {run.completedAt === null ? 'running' : formatLocalTime(run.completedAt)}
                    </span>
                    <code className="font-mono text-[10px] text-spur-text-muted" data-history-command>
                        {command}
                    </code>
                    <CopyValueButton value={command} label="history analyze command" />
                </div>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// RunRecordSection - bounded run-record inspection (0929 R1-R3)
// ---------------------------------------------------------------------------

function RunRecordSection({
    runId,
    traceStatus,
    preloaded = null,
    preloadFailed = false,
}: {
    runId: string;
    traceStatus: string;
    /** Record already read on expand. Present so this section does not fetch again. */
    preloaded?: RunRecordOutcome | null;
    preloadFailed?: boolean;
}) {
    const [outcome, setOutcome] = useState<RunRecordOutcome | null>(preloaded);
    const [phase, setPhase] = useState<'idle' | 'loading' | 'error'>(preloadFailed ? 'error' : 'idle');
    const [error, setError] = useState<string | null>(preloadFailed ? 'Run record could not be read.' : null);

    const load = useCallback(() => {
        setPhase('loading');
        setError(null);
        (async () => {
            try {
                const res = await fetchWithTimeout(new Request(`${resolveApiUrl()}/observability/run-record/${runId}`));
                const body = (await res.json().catch(() => null)) as unknown;
                if (!res.ok) {
                    const msg =
                        body !== null && typeof body === 'object' ? (body as Record<string, unknown>).error : null;
                    throw new Error(typeof msg === 'string' ? msg : `run record fetch failed: ${res.status}`);
                }
                const parsed = parseRunRecordOutcome(body);
                if (!parsed) throw new Error('run record response failed schema validation');
                setOutcome(parsed);
                setPhase('idle');
            } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
                setPhase('error');
            }
        })();
    }, [runId]);

    return (
        <div data-run-record>
            <div className="text-[10px] uppercase text-spur-text-muted font-semibold mb-1">
                Run Record{' '}
                <span className="normal-case font-normal">
                    — status (DB trace):{' '}
                    <Badge variant={statusBadgeVariant(traceStatus)} size="xs">
                        {traceStatus}
                    </Badge>
                </span>
            </div>
            {phase === 'idle' && outcome === null && (
                <Button variant="outline" size="xs" onClick={load} aria-label={`View run record for run ${runId}`}>
                    View run record
                </Button>
            )}
            {phase === 'loading' && (
                <div
                    className="flex items-center gap-2 text-xs text-spur-text-muted py-1"
                    aria-live="polite"
                    aria-busy="true"
                >
                    <Loading size="xs" /> Loading run record…
                </div>
            )}
            {phase === 'error' && (
                <div className="text-xs text-error py-1" role="alert">
                    Failed to load run record: {error}
                    <Button variant="ghost" size="xs" className="ml-2" onClick={load}>
                        Retry
                    </Button>
                </div>
            )}
            {outcome !== null && (
                <div aria-live="polite">
                    {outcome.status === 'record' && (
                        <>
                            <pre
                                data-run-record-text
                                className="text-[11px] bg-base-300 rounded p-2 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap"
                            >
                                {outcome.markdown}
                            </pre>
                            <details className="text-[11px]">
                                <summary className="cursor-pointer text-spur-text-muted">Machine state</summary>
                                <pre className="bg-base-300 rounded p-2 overflow-x-auto max-h-64 overflow-y-auto">
                                    {JSON.stringify(outcome.state, null, 2)}
                                </pre>
                            </details>
                        </>
                    )}
                    {outcome.status === 'incomplete' && (
                        <>
                            <p className="text-xs text-warning py-1">
                                Run record is incomplete ({outcome.reason}); the human log is shown, but completion is
                                only proven by the DB trace.
                            </p>
                            <pre
                                data-run-record-text
                                className="text-[11px] bg-base-300 rounded p-2 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap"
                            >
                                {outcome.markdown}
                            </pre>
                        </>
                    )}
                    {outcome.status === 'legacy' && (
                        <>
                            <p className="text-xs text-spur-text-muted py-1">
                                Legacy .log record (re-redacted on read).
                            </p>
                            <pre
                                data-run-record-text
                                className="text-[11px] bg-base-300 rounded p-2 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap"
                            >
                                {outcome.content}
                            </pre>
                        </>
                    )}
                    {outcome.status === 'oversized' && (
                        <p className="text-xs text-warning py-1">
                            Run record is too large to display ({outcome.sizeBytes} bytes).
                        </p>
                    )}
                    {outcome.status === 'missing' && (
                        <p className="text-xs text-spur-text-muted italic py-1">No run record found on disk.</p>
                    )}
                </div>
            )}
        </div>
    );
}

/** Copyable recovery text for one expanded run. Commands are not invoked. */
function RecoveryPanel({
    run,
    detail,
    wbs,
    taskStatus,
}: {
    run: TraceRunEntry;
    detail: RunDetailState;
    wbs: string | null;
    taskStatus: string | null;
}) {
    const cause =
        detail.projection === null
            ? null
            : selectCause(
                  {
                      currentState: detail.projection.currentState,
                      states: detail.projection.states.map((state) => ({
                          state: state.state,
                          status: state.status,
                          actions: state.actions.map((action) => ({
                              actionKey: action.actionKey,
                              status: action.status,
                          })),
                      })),
                  },
                  detail.actions,
              );
    const view: RecoveryView = buildRecovery({
        runId: run.id,
        runStatus: run.status,
        wbs,
        taskStatus,
        resultSummary: detail.actions.map((action) => action.resultSummary),
        recordStatus: detail.recordStatus,
        recordReason: detail.recordReason,
        // D94 R3: the daemon owns this pause, so the hint is --wait rather than an answer flag.
        ...(detail.projection?.waitingOn === undefined ? {} : { waitingOn: detail.projection.waitingOn }),
    });
    const summary = cause?.resultSummary ?? null;
    return (
        <div className="mt-2 space-y-1 text-[11px]" data-recovery-guidance={view.guidance.kind}>
            {cause !== null && (
                <div data-cause>
                    <span className="font-mono">{cause.state}</span>
                    {cause.actionKey !== null && <span className="font-mono"> {cause.actionKey}</span>}
                    {cause.actionStatus !== null && <span> {cause.actionStatus}</span>}
                </div>
            )}
            {summary !== null && (
                <pre className="text-[10px] whitespace-pre-wrap" data-result-summary>
                    {JSON.stringify(redactForDisplay(summary))}
                </pre>
            )}
            <p data-evidence-notice data-reusable-as-fresh="false">
                {view.evidence.message}
            </p>
            {view.proof !== null && <p data-proof-notice={view.proof.kind}>{view.proof.message}</p>}
            {view.rejected && (
                <p data-recovery-rejected="true">Work item belongs to a different run and was rejected.</p>
            )}
            {view.guidance.kind === 'continue' && (
                <RecoveryCommand
                    command={view.guidance.command}
                    slot="continue"
                    label="continue command"
                    note={view.guidance.inputLabel}
                />
            )}
            {view.guidance.kind === 'retry' && (
                <>
                    <RecoveryCommand command={view.guidance.traceCommand} slot="trace" label="trace command" />
                    <RecoveryCommand command={view.guidance.retryCommand} slot="retry" label="retry command" />
                </>
            )}
            {view.guidance.kind === 'inspection-only' && (
                <div data-inspection-only>
                    <p>{view.guidance.reason}</p>
                    {view.guidance.traceCommand !== null && (
                        <RecoveryCommand command={view.guidance.traceCommand} slot="trace" label="trace command" />
                    )}
                </div>
            )}
        </div>
    );
}

/** One copyable command. The text sits in `code`, not in an action that runs it. */
function RecoveryCommand({
    command,
    slot,
    label,
    note,
}: {
    command: string;
    slot: string;
    label: string;
    note?: string;
}) {
    return (
        <div className="flex items-center gap-2 flex-wrap">
            <code className="font-mono text-[10px]" data-recovery-command={slot}>
                {command}
            </code>
            {note !== undefined && <span data-recovery-input>{note}</span>}
            <CopyValueButton value={command} label={label} />
        </div>
    );
}
