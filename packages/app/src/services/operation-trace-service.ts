import type { DbAdapter } from '@gobing-ai/spur-domain';
import {
    type OperationActionRow,
    type OperationCoordinationRow,
    type OperationRunRow,
    OperationTraceDao,
} from '@gobing-ai/spur-domain';
import { redactAndBound } from '../observability/agent-execution';
import type { WorkflowRunRecordInspection } from '../workflow/run-record';
import { AgentTraceService, type TraceNode } from './agent-trace-service';
import { InboxService } from './inbox-service';
import type { OperationContext } from './operation-context';
import { evaluateSpurOpDone, findSpurOpRow, parseStoredSpurOp, type SpurOp, type SpurOpDoneDeps } from './spur-op';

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
    /** The run that dispatched this one, when it was dispatched. */
    parentRunId?: string | null;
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

/** The identity fields of a view; an absent operation is null in every field. */
function identityFields(
    operation: OperationContext | null,
): Pick<OperationView, 'operationId' | 'op' | 'target' | 'origin' | 'caller' | 'parentOperationId'> {
    return {
        operationId: operation?.operationId ?? null,
        op: operation?.op ?? null,
        target: operation?.target ?? null,
        origin: operation?.origin ?? null,
        caller: operation?.caller ?? null,
        parentOperationId: operation?.parentOperationId ?? null,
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
        const reader = await OperationReader.open(db, this.deps);
        const agentTrace = new AgentTraceService({
            projectPath: this.deps.projectPath,
            openDb: () => this.deps.openDb(this.deps.projectPath),
        });
        const tree = await agentTrace.trace(runId);
        const nodes = new Map<string, TraceNode>(tree.nodes.map((node) => [node.runId, node]));

        // Lineage: a run whose operation id or parent id names an identity already in the tree joins
        // it under the earliest run carrying that id. `runs` is earliest first; a joined run can
        // itself be a parent, so repeat until nothing joins.
        const runs = (await reader.dao.runsWithOperation()).flatMap((row) => {
            const operation = metadataOperation(row.metadata_json);
            return operation === null ? [] : [{ id: row.id, operation }];
        });
        const identities = new Map<string, string>();
        for (let joined = true; joined; ) {
            joined = false;
            for (const { id, operation } of runs) {
                if (nodes.has(id) && !identities.has(operation.operationId)) {
                    identities.set(operation.operationId, id);
                }
            }
            for (const { id, operation } of runs) {
                if (nodes.has(id)) continue;
                const parentRunId =
                    identities.get(operation.operationId) ?? identities.get(operation.parentOperationId ?? '');
                if (parentRunId === undefined) continue;
                for (const node of (await agentTrace.trace(id)).nodes) {
                    if (nodes.has(node.runId)) continue;
                    nodes.set(node.runId, { ...node, parentRunId: node.parentRunId ?? parentRunId });
                }
                joined = true;
            }
        }

        const result: OperationTraceNode[] = [];
        for (const node of nodes.values()) result.push(await reader.nodeWithSteps(node));
        return { rootRunId: tree.rootRunId, requestedRunId: runId, nodes: result };
    }

    /**
     * List operations in `[since, until)`, newest first: runs carrying an operation identity plus
     * inbox rows carrying an `op` (with the message id as operation id), one row per id. Only the
     * returned rows are joined and evaluated.
     */
    async list(filter: OperationListFilter = {}): Promise<OperationListResult> {
        const db = await this.deps.openDb(this.deps.projectPath);
        const sinceMs = toMs(filter.since) ?? Number.NEGATIVE_INFINITY;
        const untilMs = toMs(filter.until) ?? Number.POSITIVE_INFINITY;
        const limit = filter.limit ?? DEFAULT_LIST_LIMIT;
        const reader = await OperationReader.open(db, this.deps);

        const candidates: Array<{ startMs: number; view: () => Promise<OperationView> }> = [];
        const seen = new Set<string>();
        const add = (operationId: string, start: number | string | null, view: () => Promise<OperationView>) => {
            if (seen.has(operationId)) return;
            seen.add(operationId);
            const startMs = toMs(start);
            if (startMs !== null && startMs >= sinceMs && startMs < untilMs) candidates.push({ startMs, view });
        };
        for (const row of await reader.dao.runsWithOperation()) {
            const operation = metadataOperation(row.metadata_json);
            if (operation !== null) add(operation.operationId, row.started_at, () => reader.viewForRun(row, operation));
        }
        for (const row of reader.messages.values()) {
            const op = parseStoredSpurOp(row.op);
            if (op !== null) add(row.id, row.created_at, () => reader.viewForInbox(row, op));
        }

        candidates.sort((a, b) => b.startMs - a.startMs);
        const rows: OperationView[] = [];
        for (const candidate of candidates.slice(0, limit)) rows.push(await candidate.view());
        return { rows, truncated: candidates.length > limit };
    }
}

type InboxOperationRow = Awaited<ReturnType<InboxService['operationRows']>>[number];

/** The joins of one response: linkage is loaded once and each target is evaluated once (§3). */
class OperationReader {
    private readonly work = new Map<string, Promise<{ work: OperationWork; detail: string | null }>>();
    private readonly byRun = new Map<string, OperationCoordinationRow>();

    private constructor(
        private readonly deps: OperationTraceDeps,
        readonly dao: OperationTraceDao,
        private readonly coordination: readonly OperationCoordinationRow[],
        readonly messages: ReadonlyMap<string, InboxOperationRow>,
    ) {
        for (const row of coordination) this.byRun.set(row.run_id, row);
    }

    static async open(db: DbAdapter, deps: OperationTraceDeps): Promise<OperationReader> {
        const dao = new OperationTraceDao(db);
        const messages = await new InboxService({ getDb: async () => db }).operationRows();
        return new OperationReader(
            deps,
            dao,
            await dao.coordinationRows(),
            new Map(messages.map((row) => [row.id, row])),
        );
    }

    /** One trace node with its steps (agent.run actions and any failed action). */
    async nodeWithSteps(node: TraceNode): Promise<OperationTraceNode> {
        const row = await this.dao.runById(node.runId);
        const operation = metadataOperation(row?.metadata_json ?? null);
        const actions = await this.dao.actionRowsByRunId(node.runId);
        const steps: TraceStep[] = [];
        for (const action of actions) {
            if (action.kind !== 'agent.run' && action.status !== 'failed') continue;
            const result = parseResult(action.result_json);
            const members = this.membersOf(result.messageId, node.runId);
            const member = members[0];
            const work = await this.workFor(operation, action);
            steps.push({
                ...identityFields(operation),
                workflow: row?.workflow_name ?? null,
                stage: action.node,
                executor: executorOf(result),
                message: this.messageOf(result.messageId),
                turn: mapTurn(member?.status ?? action.status),
                work: work.work,
                workDetail: work.detail,
                cause: action.status === 'failed' ? await this.causeOfAction(action, node.runId) : null,
                startedAt: action.started_at ?? isoOrNull(action.created_at),
                durationMs: action.duration_ms,
                evidence: [
                    `run:${node.runId}`,
                    ...(node.logPath === null ? [] : [node.logPath]),
                    ...node.sessionIds.map((id) => `session:${id}`),
                    ...artifactsOf(member),
                ],
                childRunIds: members.map((candidate) => candidate.run_id),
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

    /** The list row of an operation that has a run. */
    async viewForRun(row: OperationRunRow, operation: OperationContext): Promise<OperationView> {
        const coordination = this.byRun.get(row.id);
        const messageId = stringArray(coordination?.message_ids_json)[0];
        const turn = mapTurn(coordination?.status ?? row.status);
        const parent = await this.dispatchingAction(coordination, messageId);
        const work = await this.workFor(operation, parent);
        const failed = turn === 'failed' || mapTurn(row.status) === 'failed';
        return {
            runId: row.id,
            parentRunId: coordination?.parent_run_id ?? null,
            ...identityFields(operation),
            workflow: row.workflow_name,
            stage: parent?.node ?? null,
            executor: coordination?.spec_id ?? (await this.executorsOf(row.id)),
            message: this.messageOf(messageId),
            turn,
            work: work.work,
            workDetail: work.detail,
            cause: failed ? await this.causeOfRun(row.id) : null,
            startedAt: isoOrNull(row.started_at),
            durationMs: elapsed(row),
            evidence: [`run:${row.id}`, ...artifactsOf(coordination)],
        };
    }

    /** The list row of a message whose run, if any, carries no operation identity. */
    async viewForInbox(row: InboxOperationRow, op: SpurOp): Promise<OperationView> {
        const member = this.membersOf(row.id, null)[0];
        const parent = await this.dispatchingAction(member, row.id);
        const identity = { operationId: row.id, op: `${op.type}.${op.action}`, target: op.id };
        const work = await this.workFor({ ...identity, origin: 'a2a', caller: 'a2a' }, parent);
        const turn = mapTurn(member?.status);
        return {
            ...identityFields(null),
            ...identity,
            runId: member?.run_id ?? null,
            parentRunId: member?.parent_run_id ?? null,
            workflow: null,
            stage: parent?.node ?? null,
            executor: member?.spec_id ?? null,
            message: this.messageOf(row.id),
            turn,
            work: work.work,
            workDetail: work.detail,
            cause: member !== undefined && turn === 'failed' ? await this.causeOfRun(member.run_id) : null,
            startedAt: isoOrNull(row.created_at),
            durationMs: member === undefined ? null : elapsed(member),
            evidence: [
                `message:${row.id}`,
                ...(member === undefined ? [] : [`run:${member.run_id}`]),
                ...artifactsOf(member),
            ],
        };
    }

    /** The member runs a message started, other than the run that sent it. */
    private membersOf(messageId: string | undefined, senderRunId: string | null): OperationCoordinationRow[] {
        if (messageId === undefined) return [];
        return this.coordination.filter(
            (row) => row.run_id !== senderRunId && stringArray(row.message_ids_json).includes(messageId),
        );
    }

    /** The parent run's action that sent `messageId`: the stage a `stage.run` stands for. */
    private async dispatchingAction(
        member: OperationCoordinationRow | undefined,
        messageId: string | undefined,
    ): Promise<OperationActionRow | undefined> {
        if (member === undefined || member.parent_run_id === null || messageId === undefined) return undefined;
        return (await this.dao.actionRowsByRunId(member.parent_run_id)).findLast(
            (action) => parseResult(action.result_json).messageId === messageId,
        );
    }

    /** Every executor the run's agent steps used, in first-use order. */
    private async executorsOf(runId: string): Promise<string | null> {
        const names = (await this.dao.actionRowsByRunId(runId))
            .filter((action) => action.kind === 'agent.run')
            .flatMap((action) => executorOf(parseResult(action.result_json)) ?? []);
        return names.length === 0 ? null : [...new Set(names)].join(', ');
    }

    private messageOf(messageId: string | undefined): OperationView['message'] {
        if (messageId === undefined) return null;
        const row = this.messages.get(messageId);
        return { id: messageId, threadId: row?.thread_id ?? null, createdAt: isoOrNull(row?.created_at) };
    }

    /** Work condition (§3): stage result for stage.run, corpus evaluator for task/feature, else not-recorded. */
    private workFor(
        operation: OperationContext | null,
        action: OperationActionRow | undefined,
    ): Promise<{ work: OperationWork; detail: string | null }> {
        const missing = Promise.resolve({ work: 'not-recorded' as const, detail: null });
        if (operation === null) return missing;
        if (operation.op === 'stage.run') {
            if (action === undefined || !['done', 'failed', 'running', 'paused'].includes(action.status)) {
                return missing;
            }
            const done = action.status === 'done' && action.ok === 1;
            return Promise.resolve({ work: done ? 'done' : 'not-done', detail: done ? null : action.node });
        }
        const [type = '', verb = ''] = operation.op.split('.');
        if (findSpurOpRow(type, verb) === undefined) return missing;
        const key = `${operation.op} ${operation.target}`;
        const cached = this.work.get(key);
        if (cached !== undefined) return cached;
        const deps = this.deps.opDoneDeps?.();
        if (deps === undefined) return missing;
        const op = { schema: 'spur.op/v1', type, action: verb, id: operation.target } as SpurOp;
        const evaluated = evaluateSpurOpDone(op, deps).then(({ done, detail, unreadable }) => {
            const work: OperationWork = unreadable === true ? 'not-recorded' : done ? 'done' : 'not-done';
            return { work, detail };
        });
        this.work.set(key, evaluated);
        return evaluated;
    }

    /**
     * Cause of one failed action (§4): the member run's own failure when it dispatched one, else the
     * action's stderr or error, else the run record's stderr lines, else null.
     */
    private async causeOfAction(action: OperationActionRow, runId: string): Promise<string | null> {
        const result = parseResult(action.result_json);
        const member = this.membersOf(result.messageId, runId)[0];
        const memberCause = member === undefined ? null : await this.causeOfRun(member.run_id);
        if (memberCause !== null) return memberCause;
        const own = [result.stderrTail, result.error].find((text) => text && !isGenericContractText(text));
        if (own) return boundAndRedactCause(own, this.deps.secrets ?? []);
        return member === undefined ? this.recordedStderr(runId) : null;
    }

    /** Cause of a failed run: its last failed action (an earlier one was recovered from), else its record. */
    private async causeOfRun(runId: string): Promise<string | null> {
        const failed = (await this.dao.actionRowsByRunId(runId)).findLast((action) => action.status === 'failed');
        return failed === undefined ? this.recordedStderr(runId) : this.causeOfAction(failed, runId);
    }

    /** The stderr lines of the run record, through the confined inspector. */
    private recordedStderr(runId: string): string | null {
        try {
            const inspected = this.deps.inspectRunRecord?.(runId);
            if (inspected === undefined) return null;
            const text = 'markdown' in inspected ? inspected.markdown : 'content' in inspected ? inspected.content : '';
            const lines = text
                .split('\n')
                .filter((line) => /^\s*stderr\s*\|/.test(line))
                .map((line) => line.replace(/^\s*stderr\s*\|/, '').trim());
            return lines.length === 0 ? null : boundAndRedactCause(lines.join('\n'), this.deps.secrets ?? []);
        } catch {
            return null;
        }
    }
}

/** The parent's generic failure text is never a cause (design §4); the real cause is read elsewhere. */
function isGenericContractText(value: string): boolean {
    return value.includes('Fleet work-item contract failed');
}

/** The action result fields the view reads. The engine stores them under `data`, beside `error`. */
interface ActionResultFields {
    error?: string;
    stderrTail?: string;
    messageId?: string;
    surface?: string;
    agent?: string;
    memberId?: string;
}

function parseResult(resultJson: string | null): ActionResultFields {
    if (resultJson === null || resultJson === '') return {};
    try {
        const parsed = JSON.parse(resultJson) as ActionResultFields & { data?: ActionResultFields };
        return { ...parsed.data, ...parsed };
    } catch {
        return {};
    }
}

function parseArray(raw: string | null | undefined): unknown[] {
    try {
        const parsed: unknown = JSON.parse(raw ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function stringArray(raw: string | null | undefined): string[] {
    return parseArray(raw).filter((item): item is string => typeof item === 'string');
}

function artifactsOf(row: OperationCoordinationRow | undefined): string[] {
    return parseArray(row?.artifact_refs_json).flatMap((ref) => {
        const path = (ref as { path?: unknown } | null)?.path;
        return typeof path === 'string' ? [`artifact:${path}`] : [];
    });
}

function executorOf(result: ActionResultFields): string | null {
    return result.memberId ?? result.agent ?? result.surface ?? null;
}

function elapsed(row: { started_at: number | string | null; completed_at: number | string | null }): number | null {
    const start = toMs(row.started_at);
    const end = toMs(row.completed_at);
    return start === null || end === null ? null : end - start;
}

function isoOrNull(value: number | string | null | undefined): string | null {
    const ms = toMs(value);
    return ms === null ? null : new Date(ms).toISOString();
}
