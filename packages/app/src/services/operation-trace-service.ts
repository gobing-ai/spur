import type { DbAdapter } from '@gobing-ai/spur-domain';
import {
    CoordinationRunDao,
    type OperationCoordinationRow,
    type OperationRunRow,
    OperationTraceDao,
} from '@gobing-ai/spur-domain';
import { redactAndBound } from '../observability/agent-execution';
import type { WorkflowRunRecordInspection } from '../workflow/run-record';
import { AgentTraceService, type TraceNode } from './agent-trace-service';
import { InboxService } from './inbox-service';
import type { OperationContext } from './operation-context';
import { evaluateSpurOpDone, parseStoredSpurOp, type SpurOp, type SpurOpDoneDeps } from './spur-op';

/**
 * The operation read model (feature E722, docs/design/operation-trace.md §2–§5).
 *
 * One place joins a run, its operation identity, its steps, the turn and the current corpus
 * work condition. Reads only: it never writes, never contacts a peer and never returns a prompt,
 * message body or answer.
 */

/** Turn status vocabulary. */
export type OperationTurn = 'completed' | 'failed' | 'running' | 'input-required' | 'cancelled' | 'not-recorded';

/** Current work condition. */
export type OperationWork = 'done' | 'not-done' | 'not-recorded';

/** The operation view fields (§2). Absent facts are null/`not-recorded`, never invented success. */
export interface OperationView {
    /** The run this row links to; null/absent for a bare inbox row. */
    runId?: string | null;
    operationId: string | null;
    op: string | null;
    target: string | null;
    origin: string | null;
    caller: string | null;
    parentOperationId: string | null;
    workflow: string | null;
    stage: string | null;
    executor: string | null;
    message: { id: string; threadId: string | null; createdAt: string | null } | null;
    turn: OperationTurn;
    work: OperationWork;
    workDetail: string | null;
    cause: string | null;
    startedAt: string | null;
    durationMs: number | null;
    evidence: string[];
}

/** One action row inside a trace run (agent.run actions and any failed action). */
export interface TraceStep extends OperationView {
    childRunIds: string[];
}

/** Injected seams for {@link OperationTraceService}. */
export interface OperationTraceDeps {
    projectPath: string;
    openDb(projectPath: string): Promise<DbAdapter>;
    /** Server secret values redacted from a cause. */
    secrets?: readonly string[];
    /** Work evaluation deps; absent means every work reads `not-recorded`. */
    opDoneDeps?: () => SpurOpDoneDeps | undefined;
    /** Run-record inspector for the cause fallback (workflow service). */
    inspectRunRecord?: (runId: string) => WorkflowRunRecordInspection;
}

/** One list request filter. */
export interface OperationListFilter {
    since?: string;
    until?: string;
    limit?: number;
}

/** The bounded operation list + truncation flag. */
export interface OperationListResult {
    rows: OperationView[];
    truncated: boolean;
}

/** One trace node with its steps. */
export interface OperationTraceNode {
    runId: string;
    kind: 'workflow' | 'agent';
    status: string;
    parentRunId: string | null;
    /** Present only when the run has at least one step, so runs without steps keep their old shape. */
    steps?: TraceStep[];
}

/** The trace response the agent-trace route returns for one run. */
export interface OperationTraceResult {
    rootRunId: string;
    requestedRunId: string;
    nodes: OperationTraceNode[];
}

const CAUSE_LIMIT = 2000;
const DEFAULT_LIST_LIMIT = 100;

/** Map a stored status to the turn vocabulary. */
export function mapTurn(status: string | null | undefined): OperationTurn {
    switch ((status ?? '').toLowerCase()) {
        case 'exited':
        case 'completed':
        case 'done':
            return 'completed';
        case 'errored':
        case 'failed':
        case 'interrupted':
            return 'failed';
        case 'running':
        case 'pending':
            return 'running';
        case 'paused':
            return 'input-required';
        case 'cancelled':
            return 'cancelled';
        default:
            return 'not-recorded';
    }
}

/** Normalize a timestamp (epoch ms or ISO string) to epoch ms, or null. */
function toMs(value: number | string | null | undefined): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return value;
    const numeric = Number(value);
    if (!Number.isNaN(numeric) && /^\d+$/.test(value.trim())) return numeric;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
}

/** Bound a cause to 2,000 characters keeping both ends, after redacting secrets. */
export function boundAndRedactCause(value: string, secrets: readonly string[]): string {
    const redacted = redactAndBound(value, secrets, Number.MAX_SAFE_INTEGER);
    if (redacted.length <= CAUSE_LIMIT) return redacted;
    return `${redacted.slice(0, 999)}…${redacted.slice(-1000)}`;
}

/** The operation context in a run's metadata, or null. */
function metadataOperation(metadataJson: string | null): OperationContext | null {
    if (metadataJson === null || metadataJson === '') return null;
    try {
        const parsed = JSON.parse(metadataJson) as { operation?: OperationContext };
        const operation = parsed.operation;
        if (operation === undefined || typeof operation.operationId !== 'string') return null;
        return operation;
    } catch {
        return null;
    }
}

/** Empty operation fields. */
function emptyOperationView(): Pick<
    OperationView,
    'operationId' | 'op' | 'target' | 'origin' | 'caller' | 'parentOperationId'
> {
    return {
        operationId: null,
        op: null,
        target: null,
        origin: null,
        caller: null,
        parentOperationId: null,
    };
}

/**
 * The operation read model service. `trace(runId)` extends the agent trace with steps and
 * operation lineage; `list({since, until, limit})` returns the bounded operation list.
 */
export class OperationTraceService {
    constructor(private readonly deps: OperationTraceDeps) {}

    /** Build the trace with per-run steps and operation lineage joined. */
    async trace(runId: string): Promise<OperationTraceResult> {
        const db = await this.deps.openDb(this.deps.projectPath);
        const agentTrace = new AgentTraceService({
            projectPath: this.deps.projectPath,
            openDb: () => this.deps.openDb(this.deps.projectPath),
            ...(this.deps.inspectRunRecord === undefined ? {} : {}),
        });
        const tree = await agentTrace.trace(runId);
        const nodes: OperationTraceNode[] = [];
        for (const node of tree.nodes) {
            nodes.push(await this.nodeWithSteps(db, node));
        }
        const forward = tree.nodes.filter((node) => node.parentRunId !== null);
        for (const node of forward) {
            if (node.parentRunId === null) continue;
            if (!nodes.some((existing) => existing.runId === node.runId)) {
                nodes.push(await this.nodeWithSteps(db, node));
            }
        }
        // Lineage: runs whose operation id or parent id names an identity already in the tree join
        // it as children of the earliest run carrying that id.
        const identities = new Map<string, string>();
        for (const node of nodes) {
            const row = await this.runRow(db, node.runId);
            const operation = metadataOperation(row?.metadata_json ?? null);
            if (operation !== null && !identities.has(operation.operationId)) {
                identities.set(operation.operationId, node.runId);
            }
        }
        const runs = await new OperationTraceDao(db).runsWithOperation();
        for (const row of runs) {
            if (nodes.some((existing) => existing.runId === row.id)) continue;
            const operation = metadataOperation(row.metadata_json);
            if (operation === null) continue;
            const parentRunId =
                identities.get(operation.operationId) ??
                (operation.parentOperationId === undefined ? undefined : identities.get(operation.parentOperationId));
            if (parentRunId === undefined) continue;
            const node: TraceNode = {
                runId: row.id,
                kind: 'workflow',
                status: row.status,
                parentRunId,
                sessionIds: [],
                logPath: null,
            };
            identities.set(operation.operationId, parentRunId);
            nodes.push(await this.nodeWithSteps(db, node));
        }
        return { rootRunId: tree.rootRunId, requestedRunId: runId, nodes };
    }

    /**
     * List operations in `[since, until)`, newest first: runs carrying an operation identity plus
     * inbox rows carrying an `op` (with the message id as operation id), one row per id.
     */
    async list(filter: OperationListFilter = {}): Promise<OperationListResult> {
        const db = await this.deps.openDb(this.deps.projectPath);
        const sinceMs = filter.since === undefined ? null : toMs(filter.since);
        const untilMs = filter.until === undefined ? null : toMs(filter.until);
        const limit = filter.limit ?? DEFAULT_LIST_LIMIT;
        const inWindow = (ms: number | null): boolean => {
            if (ms === null) return false;
            if (sinceMs !== null && ms < sinceMs) return false;
            if (untilMs !== null && ms >= untilMs) return false;
            return true;
        };

        interface Candidate {
            operationId: string;
            startMs: number | null;
            view: OperationView;
        }
        const candidates: Candidate[] = [];
        const seen = new Set<string>();

        const runs = await new OperationTraceDao(db).runsWithOperation();
        for (const row of runs) {
            const operation = metadataOperation(row.metadata_json);
            if (operation === null) continue;
            if (seen.has(operation.operationId)) continue;
            const startMs = toMs(row.started_at);
            if (!inWindow(startMs)) continue;
            seen.add(operation.operationId);
            const view = await this.viewForRun(db, row, operation);
            candidates.push({ operationId: operation.operationId, startMs, view });
        }

        const inboxRows = await new InboxService({ getDb: async () => db }).operationRows();
        for (const row of inboxRows) {
            if (seen.has(row.id)) continue;
            const op = parseStoredSpurOp(row.op);
            if (op === null) continue;
            const startMs = toMs(row.created_at);
            if (!inWindow(startMs)) continue;
            seen.add(row.id);
            const view = await this.viewForInbox(db, row, op);
            candidates.push({ operationId: row.id, startMs, view });
        }

        candidates.sort((a, b) => (b.startMs ?? 0) - (a.startMs ?? 0));
        const rows = candidates.slice(0, limit).map((candidate) => candidate.view);
        return { rows, truncated: candidates.length > limit };
    }

    /** One trace node with its steps (agent.run actions and any failed action). */
    private async nodeWithSteps(db: DbAdapter, node: TraceNode): Promise<OperationTraceNode> {
        const row = await this.runRow(db, node.runId);
        const coordination = await new CoordinationRunDao(db).getByRunId(node.runId);
        const actions = await new OperationTraceDao(db).actionRowsByRunId(node.runId);
        const selected = actions.filter((action) => action.kind === 'agent.run' || action.status === 'failed');
        const coordinationRows: OperationCoordinationRow[] = await new OperationTraceDao(db).coordinationRows();
        const steps: TraceStep[] = [];
        for (const action of selected) {
            const stageNode = action.node;
            const baseOperation =
                metadataOperation(row?.metadata_json ?? null) ?? (node.parentRunId === null ? null : null);
            const result = parseResult(action.result_json);
            const messageId = result.messageId ?? result.message?.id ?? null;
            const childRunIds =
                messageId === null
                    ? []
                    : coordinationRows
                          .filter(
                              (candidate) =>
                                  candidate.run_id !== node.runId &&
                                  Array.isArray(parseJsonArray(candidate.message_ids_json)) &&
                                  (parseJsonArray(candidate.message_ids_json) as unknown[]).includes(messageId),
                          )
                          .map((candidate) => candidate.run_id);
            const work = await this.workFor({
                operation: baseOperation,
                stageNode,
                actionStatus: action.status,
                actionOk: action.ok,
            });
            steps.push({
                ...emptyOperationView(),
                ...(baseOperation === null
                    ? {}
                    : {
                          operationId: baseOperation.operationId,
                          op: baseOperation.op,
                          target: baseOperation.target,
                          origin: baseOperation.origin,
                          caller: baseOperation.caller,
                          parentOperationId: baseOperation.parentOperationId ?? null,
                      }),
                workflow: row?.workflow_name ?? null,
                stage: stageNode,
                executor: executorOf(result),
                message: messageOf(messageId, result),
                turn: mapTurn(coordination?.status ?? action.status ?? row?.status ?? null),
                work: work.work,
                workDetail: work.detail,
                cause: await this.causeFor(db, node.runId, coordination?.run_id ?? null, action.id),
                startedAt: action.started_at ?? isoOrNull(action.created_at),
                durationMs: action.duration_ms ?? null,
                evidence: evidenceOf(row?.id ?? node.runId, result),
                childRunIds,
            });
        }
        return {
            runId: node.runId,
            kind: node.kind,
            status: node.status,
            parentRunId: node.parentRunId,
            ...(steps.length > 0 ? { steps } : {}),
        };
    }

    private async runRow(db: DbAdapter, runId: string): Promise<OperationRunRow | null> {
        return (await new OperationTraceDao(db).runById(runId)) ?? null;
    }

    private async viewForRun(db: DbAdapter, row: OperationRunRow, operation: OperationContext): Promise<OperationView> {
        const coordination = await new CoordinationRunDao(db).getByRunId(row.id);
        const work = await this.workFor({
            operation,
            stageNode: null,
            actionStatus: coordination?.status ?? row.status,
            actionOk: null,
        });
        const startedAt = toMs(row.started_at);
        const completedAt = toMs(row.completed_at);
        const messageIds = parseJsonArray(coordination?.message_ids_json ?? null) as string[] | null;
        const messageId = messageIds?.[0] ?? null;
        return {
            runId: row.id,
            operationId: operation.operationId,
            op: operation.op,
            target: operation.target,
            origin: operation.origin,
            caller: operation.caller,
            parentOperationId: operation.parentOperationId ?? null,
            workflow: row.workflow_name,
            stage: null,
            executor: null,
            message:
                messageId === null
                    ? null
                    : {
                          id: messageId,
                          threadId: null,
                          createdAt: coordination?.started_at ?? null,
                      },
            turn: mapTurn(coordination?.status ?? row.status),
            work: work.work,
            workDetail: work.detail,
            cause: await this.causeFromRun(db, row.id),
            startedAt: startedAt === null ? null : new Date(startedAt).toISOString(),
            durationMs: startedAt !== null && completedAt !== null ? completedAt - startedAt : null,
            evidence: [`run:${row.id}`],
        };
    }

    private async viewForInbox(
        _db: DbAdapter,
        row: { id: string; op: string | null; thread_id: string | null; created_at: number | null },
        op: SpurOp,
    ): Promise<OperationView> {
        const operation: OperationContext = {
            operationId: row.id,
            op: `${op.type}.${op.action}`,
            target: op.id,
            origin: 'a2a',
            caller: 'a2a',
        };
        const work = await this.workFor({ operation, stageNode: null, actionStatus: 'pending', actionOk: null });
        return {
            runId: null,
            operationId: row.id,
            op: operation.op,
            target: operation.target,
            origin: null,
            caller: null,
            parentOperationId: null,
            workflow: null,
            stage: null,
            executor: null,
            message: {
                id: row.id,
                threadId: row.thread_id,
                createdAt:
                    toMs(row.created_at) === null ? null : new Date(toMs(row.created_at) as number).toISOString(),
            },
            turn: 'not-recorded',
            work: work.work,
            workDetail: work.detail,
            cause: null,
            startedAt: toMs(row.created_at) === null ? null : new Date(toMs(row.created_at) as number).toISOString(),
            durationMs: null,
            evidence: [`message:${row.id}`],
        };
    }

    /** Work condition (§3): stage result for stage.run, corpus evaluator for task/feature, else not-recorded. */
    private async workFor(input: {
        operation: OperationContext | null;
        stageNode: string | null;
        actionStatus: string | null;
        actionOk: number | null;
    }): Promise<{ work: OperationWork; detail: string | null }> {
        const operation = input.operation;
        if (operation === null) return { work: 'not-recorded', detail: null };
        if (operation.op === 'stage.run') {
            const status = (input.actionStatus ?? '').toLowerCase();
            if (status === 'done' && input.actionOk === 1) return { work: 'done', detail: null };
            if (status === 'done' || status === 'failed' || status === 'running' || status === 'paused') {
                return { work: 'not-done', detail: input.stageNode };
            }
            return { work: 'not-recorded', detail: null };
        }
        if (!operation.op.startsWith('task.') && !operation.op.startsWith('feature.')) {
            return { work: 'not-recorded', detail: null };
        }
        const parts = operation.op.split('.');
        const op: SpurOp = {
            schema: 'spur.op/v1',
            type: parts[0] ?? '',
            action: parts[1] ?? '',
            id: operation.target,
        } as SpurOp;
        const deps = this.deps.opDoneDeps?.();
        if (deps === undefined) return { work: 'not-recorded', detail: null };
        const result = await evaluateSpurOpDone(op, deps);
        if (result.unreadable === true) return { work: 'not-recorded', detail: result.detail };
        return { work: result.done ? 'done' : 'not-done', detail: result.detail };
    }

    /** Cause (§4): failed action of the member run or the step itself, then the run record, else null. */
    private async causeFor(
        db: DbAdapter,
        _nodeRunId: string,
        _coordinationRunId: string | null,
        actionId: string,
    ): Promise<string | null> {
        const row = await new OperationTraceDao(db).actionById(actionId);
        if (row === undefined) return null;
        const result = parseResult(row.result_json);
        const candidate = result.stderrTail ?? result.error ?? null;
        if (candidate !== null && !isGenericContractText(candidate)) {
            return boundAndRedactCause(candidate, this.deps.secrets ?? []);
        }
        return this.causeFromRun(db, _nodeRunId);
    }

    private async causeFromRun(db: DbAdapter, runId: string): Promise<string | null> {
        const failedAction = await new OperationTraceDao(db).firstFailedAction(runId);
        if (failedAction !== undefined) {
            const result = parseResult(failedAction.result_json);
            const candidate = result.stderrTail ?? result.error ?? null;
            if (candidate !== null && !isGenericContractText(candidate)) {
                return boundAndRedactCause(candidate, this.deps.secrets ?? []);
            }
        }
        if (this.deps.inspectRunRecord === undefined) return null;
        try {
            const inspected = this.deps.inspectRunRecord(runId);
            const text =
                'markdown' in inspected ? inspected.markdown : 'content' in inspected ? inspected.content : null;
            if (text === null) return null;
            const lines = text
                .split('\n')
                .filter((line) => /^\s*stderr\s*\|/.test(line))
                .map((line) => line.replace(/^\s*stderr\s*\|/, '').trim());
            if (lines.length === 0) return null;
            return boundAndRedactCause(lines.join('\n'), this.deps.secrets ?? []);
        } catch {
            return null;
        }
    }
}

/** The parent's generic failure text is never a cause (design §4); the real cause is read elsewhere. */
function isGenericContractText(value: string): boolean {
    return value.includes('Fleet work-item contract failed');
}

function parseResult(resultJson: string | null): Record<string, unknown> & {
    stderrTail?: string;
    error?: string;
    messageId?: string;
    message?: { id?: string; threadId?: string; createdAt?: string };
    surface?: string;
    agent?: string;
    memberId?: string;
    sessionIds?: string[];
    logPath?: string;
    artifacts?: string[];
} {
    if (resultJson === null || resultJson === '') return {};
    try {
        const parsed = JSON.parse(resultJson) as Record<string, unknown>;
        return parsed as Record<string, unknown> & {
            stderrTail?: string;
            error?: string;
            messageId?: string;
            message?: { id?: string; threadId?: string; createdAt?: string };
            surface?: string;
            agent?: string;
            memberId?: string;
            sessionIds?: string[];
            logPath?: string;
            artifacts?: string[];
        };
    } catch {
        return {};
    }
}

function parseJsonArray(raw: string | null): unknown[] | null {
    if (raw === null || raw === '') return null;
    try {
        const parsed = JSON.parse(raw);

        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function executorOf(result: { surface?: string; agent?: string; memberId?: string }): string | null {
    return result.memberId ?? result.agent ?? result.surface ?? null;
}

function messageOf(
    messageId: string | null,
    result: { message?: { id?: string; threadId?: string; createdAt?: string } },
): OperationView['message'] {
    if (messageId === null) return null;
    return {
        id: messageId,
        threadId: result.message?.threadId ?? null,
        createdAt: result.message?.createdAt ?? null,
    };
}

function evidenceOf(
    runId: string | null,
    result: { logPath?: string; sessionIds?: string[]; artifacts?: string[] },
): string[] {
    const evidence: string[] = [];
    if (runId !== null) evidence.push(`run:${runId}`);
    if (result.logPath !== undefined) evidence.push(result.logPath);
    for (const sessionId of result.sessionIds ?? []) evidence.push(`session:${sessionId}`);
    for (const artifact of result.artifacts ?? []) evidence.push(`artifact:${artifact}`);
    return evidence;
}

function isoOrNull(epochMs: number | null): string | null {
    const ms = toMs(epochMs);
    return ms === null ? null : new Date(ms).toISOString();
}
