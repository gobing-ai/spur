import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ManagedFleetIntent as ManagedAccessIntent, ManagedFleetPolicy } from '@gobing-ai/spur-config';
import {
    CoordinationRunDao,
    type CoordinationRunRow,
    type DbAdapter,
    type InboxMessage,
    type InboxMessageKind,
    RunDao,
    WorkerPullClaimDao,
} from '@gobing-ai/spur-domain';
import { type FileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { ValidationError } from '@gobing-ai/ts-utils';
import {
    type A2APart,
    type A2ATask,
    type A2ATaskState,
    type A2aInputRequiredMetadata,
    type A2aTaskMetadata,
    type A2aTaskOutcome,
    isTerminalTaskState,
    notStarted,
    outcomeUnknown,
    projectTaskState,
    taskOutcome,
} from './a2a-task-mapping';
import { type InboxMessageStatus, InboxService } from './inbox-service';
import {
    authorizeManagedAccess,
    isExternalOperation,
    type ManagedAccessAudit,
    type ManagedParentHop,
    TEXT_REQUEST_OPERATION,
} from './managed-access';
import { REMOTE_WRITER_ARTIFACT, REMOTE_WRITER_EXTENSION } from './remote-writer-receipt';
import {
    acceptsRow,
    evaluateSpurOpDone,
    findSpurOpRow,
    opSkillId,
    parseStoredSpurOp,
    renderSpurOp,
    SPUR_OP_MEDIA_TYPE,
    SPUR_OP_REGISTRY,
    type SpurOp,
    type SpurOpDoneDeps,
    validateSpurOp,
} from './spur-op';
import { createWorkerPullService } from './worker-pull-service';

/**
 * The one A2A task service (feature G81 R1/R2, task 1510).
 *
 * Every member dispatch — a workflow `agent.run`, a strategy tick, a CLI `spur agent run`, or the
 * remote transport — sends, reads and cancels work through this service, and local callers reach it
 * without an HTTP request. `apps/server` keeps only the HTTP binding: route shape, bearer auth,
 * header interpretation and error envelopes. The inbox and `coordination_runs` are still the store
 * (ADR-148, ADR-143): this service writes no second table and owns no state between calls, so a
 * restart changes nothing.
 *
 * Nothing here imports a server or CLI context. Ports carry the environment: the database, the
 * filesystem and run directory, member resolution, and an optional pre-enqueue admission check.
 */

/** The sender identity an A2A-originated request carries; callers read state, never replies. */
export const A2A_SENDER = 'a2a';

/** Work declarations that require a write-fenced tree; refused before any send (1337 R3/R7). */
export interface A2aWorkShape {
    expectFile?: string;
    expectFiles?: readonly string[];
    requireDiff?: boolean;
    ownedSections?: readonly string[];
}

/**
 * The read-only admission failure, or null for work an A2A member may take. A card that declares
 * Spur's write-fencing extension has fenced its own tree and may take write-shaped work.
 */
export function a2aMutationReason(work: A2aWorkShape | undefined, writeFenced = false): string | null {
    if (work === undefined || writeFenced) return null;
    const mutating =
        (work.expectFile !== undefined && work.expectFile !== '') ||
        (work.expectFiles?.length ?? 0) > 0 ||
        work.requireDiff === true ||
        (work.ownedSections?.length ?? 0) > 0;
    return mutating
        ? 'A2A members accept read-only work only: expectFile(s), requireDiff and owned sections are refused before any send'
        : null;
}

/** The member slice this service needs. Only the credential variable NAME is ever involved. */
export interface A2aMember {
    instanceId: string;
    localId?: string;
    /** G95 1750: trusted managed-access policy reference from the declaration's managed metadata. */
    policyRef?: string;
    /** `true` for an A2A-addressed member; `'pull'` (1656 R3) advertises the worker-pull extension. */
    remote?: true | 'pull';
    /** The member's declared card URL, when it is remote (a local member serves its own card). */
    a2a?: string;
    /** The local project and its member id, when the target is project-addressed (1395). */
    project?: string;
    member?: string;
    /** Name of the environment variable holding the bearer token; never the token. */
    authEnv?: string;
    executor?: string;
    role?: string;
    purpose?: string;
    /** `<type>.<action>` globs this member accepts; absent means every registered row (1581 R2). */
    accepts?: readonly string[];
}

/** One send. `messageId` is the client's identity for the request, not a Spur id. */
export interface A2aSendMessage {
    messageId: string;
    from: string;
    body: string;
    kind?: InboxMessageKind;
    /** Protocol identity, separate from the planning task carried by send options. */
    taskId?: string;
    contextId?: string;
    /**
     * G95 1749: parent ASSIGNMENT (an inbox message id). Separate from `taskId`, which names a
     * paused task continuation — a reply/continuation answer keeps using `taskId`.
     */
    parentAssignmentId?: string;
    /** G95 1749: project-qualified project-work link (`<project>:<wbs>`), never corpus completion. */
    wbs?: string;
    /**
     * Typed `spur.op/v1` work (1580 R3). The receiver validates it, renders the body from the
     * registry row and stores the op beside it; `body` is then display text only.
     */
    op?: SpurOp;
}

/** G95 1749: one managed ASSIGNMENT projected from an executable (`request`) inbox message. */
export interface A2aAssignment {
    /** Assignment id — the inbox message id the request was accepted under. */
    id: string;
    inboxMessageId: string;
    /** Verified requester when authenticated, else the claimed sender. */
    requester: string;
    verifiedCallerId?: string;
    /** Resolved member instance id the assignment targets. */
    member: string;
    /** Thread context: contextId, falling back to the thread root, then the message id. */
    contextId: string;
    parentAssignmentId: string | null;
    wbs: string | null;
    status: InboxMessageStatus;
    createdAt: number;
}

/** G95 1749: a correlated conversation event (notification / question / answer / chat). */
export interface A2aConversationEvent {
    id: string;
    kind: InboxMessageKind;
    from: string;
    to: string;
    contextId: string;
    inReplyTo: string | null;
    body: string;
    createdAt: number;
}

/** Context identity of one inbox message: contextId, thread root, then the message id. */
export function inboxContextId(message: { id: string; contextId?: string | null; threadId?: string | null }): string {
    return message.contextId ?? message.threadId ?? message.id;
}

/** Project an inbox message as an assignment — only executable `request` rows are assignments. */
export function projectAssignment(message: InboxMessage): A2aAssignment | null {
    if (message.kind !== 'request') return null;
    return {
        id: message.id,
        inboxMessageId: message.id,
        requester: message.verifiedCallerId ?? message.fromId,
        ...(message.verifiedCallerId === undefined ? {} : { verifiedCallerId: message.verifiedCallerId }),
        member: message.toId,
        contextId: inboxContextId(message),
        parentAssignmentId: message.parentAssignmentId ?? null,
        wbs: message.wbs ?? null,
        status: message.status,
        createdAt: message.createdAt,
    };
}

/** Project a correlated conversation event (anything that is not an executable request). */
export function projectConversationEvent(message: InboxMessage): A2aConversationEvent {
    return {
        id: message.id,
        kind: message.kind,
        from: message.verifiedCallerId ?? message.fromId,
        to: message.toId,
        contextId: inboxContextId(message),
        inReplyTo: message.inReplyTo,
        body: message.body,
        createdAt: message.createdAt,
    };
}

/** G95 1749: a full context view — assignments and conversation events in one thread. */
export interface A2aContextView {
    contextId: string;
    assignments: A2aAssignment[];
    events: A2aConversationEvent[];
}

/**
 * Per-send options. `admit` is the only hook that may refuse a request before it is written.
 */
export interface A2aSendOptions {
    /** Authenticated transport metadata, not supplied by the request body. */
    verifiedCallerId?: string;
    /** Existing work declarations, so a write-shaped request is refused before enqueue. */
    work?: A2aWorkShape;
    /** Request key; defaults to `a2a:<member>:<messageId>`. Never regenerated on replay. */
    requestKey?: string;
    /** G95 1750: explicit approval / live write fence for an approve-gated typed operation. */
    approved?: boolean;
    /** The task this request delivers (G11 R9). */
    taskId?: string;
    /** The dispatching run (ADR-132 lineage). */
    parentRunId?: string;
    /**
     * Card/auth/fencing preflight, run BEFORE the request is written. A non-null string is the
     * refusal reason and produces a `not-started` outcome with no task and no request row.
     */
    admit?: (member: A2aMember, message: A2aSendMessage, work: A2aWorkShape | undefined) => Promise<string | null>;
}

/** One request-recording observation, so an adapter can emit its surface event unchanged. */
export interface A2aRequestEvent {
    member: string;
    messageId: string;
    requestKey: string;
    outcome: 'accepted' | 'replayed' | 'conflict';
    /** The inbox row the request landed on; absent for a conflict, which recorded nothing new. */
    inboxMessageId?: string;
}

/** Durable handle the local receiver must continue when a task asks for input. */
export interface A2aInputRequiredHandle {
    prompt: string;
    contextId: string;
    taskId: string;
    memberId: string;
    round: number;
    /** Local coordination run that owns the paused remote task. */
    runId: string;
    /** Workflow run to resume for an in-process member (usually the coordination run id). */
    workflowRunId?: string;
    /** Workflow state/action that asked the question; retained for restart diagnostics. */
    workflowState?: string;
}

/**
 * The receiver seam for a same-task answer. Admission and answer persistence stay in this service;
 * the composition root supplies the real workflow/engine continuation, so HTTP and local callers
 * share the same identity checks without making this domain service depend on an engine.
 */
export interface A2aContinuationRequest {
    member: A2aMember;
    original: InboxMessage;
    answer: InboxMessage;
    answerText: string;
    contextId: string;
    round: number;
    handle: A2aInputRequiredHandle;
}

/** Injected seams. Nothing here resolves a config layer or opens its own database. */
export interface A2aTaskServiceDeps {
    /** The project database (inbox + coordination runs). */
    getDb: () => Promise<DbAdapter>;
    fs: FileSystem;
    /** The project run directory (`.spur/run`); cancel markers and branch files live under it. */
    runDir: string;
    cwd: string;
    /** The declared members that can be addressed. Absent means "no member can be resolved". */
    members?: () => Promise<A2aMember[]>;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /** Read the member's current branch when no run branch file exists (runner injectable). */
    process?: ProcessExecutor;
    /** Observation hook: one call per send attempt, naming the recording outcome. */
    onRequest?: (event: A2aRequestEvent) => void;
    /** Real local continuation receiver; absence is a configuration refusal before answer write. */
    continueTask?: (request: A2aContinuationRequest) => Promise<void>;
    /**
     * 1582: corpus readers for op done evaluation. Absent means the projection reports no
     * `opDone` rather than guessing — a receiver that cannot read the corpus claims nothing.
     */
    opDone?: SpurOpDoneDeps;
    /** G95 1750: resolve a managed policy by `policyRef`; null/absent = missing policy (deny). */
    managedPolicy?: (policyRef: string) => Promise<ManagedFleetPolicy | null>;
    /** G95 1750: audit sink for a refused managed call (actor, reason, correlation only). */
    onAccessDenied?: (event: ManagedAccessAudit) => void;
}

/** How many typed artifacts one task read projects (G82 1547 R1). */
const MAX_RUN_ARTIFACTS = 16;

/** One artifact file larger than this is not a task result; it is skipped. */
const MAX_ARTIFACT_BYTES = 256 * 1024;

/** How long a cancel waits for the run row to leave `running` (1422 R3). */
const CANCEL_WAIT_MS = 10_000;

/** How often that wait re-reads the coordination row (1422 R3; the member polls at 1s). */
const CANCEL_POLL_MS = 250;

/** Decode the path-only inbox correlation list without letting malformed evidence abort cleanup. */
function messageIdsOf(value: string): string[] {
    try {
        const parsed = JSON.parse(value) as unknown;
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
    } catch {
        return [];
    }
}

/** Only local inbox drains watch cancel markers. Nested subprocesses, remote workers and
 * ordinary agents also have coordination rows, but must not acquire an unobservable marker. */
export async function activeLocalMemberRuns(db: DbAdapter, parentRunId: string): Promise<CoordinationRunRow[]> {
    const rows = await new CoordinationRunDao(db).listByParentRunId(parentRunId);
    return rows.filter(
        (row) =>
            row.status === 'running' &&
            !row.remote_task_id &&
            !row.worker_caller_id &&
            row.spec_id !== '' &&
            messageIdsOf(row.message_ids_json).length > 0,
    );
}

/** Why a cancel was refused: only a WORKING task with a running row can be stopped (1422 R1). */
export interface A2aCancelRefusal {
    taskId: string;
    state: A2ATaskState;
}

/** Result of a cancel attempt: the refreshed task, or the refusal it answered. */
export type A2aCancelResult = { ok: true; outcome: A2aTaskOutcome } | { ok: false; refusal: A2aCancelRefusal };

/** The protocol surfaces this repository speaks (R2 of feature G9). */
export const A2A_PROTOCOL_VERSION = '1.0';

/** The only binding this surface speaks — streaming, push and gRPC are declared absent. */
export const A2A_PROTOCOL_BINDING = 'HTTP+JSON';

/** A Spur member that fences its own working tree may accept write-shaped work (1337 R3). */
export const A2A_WRITE_FENCING_EXTENSION = 'urn:spur:write-fencing:v1';

/** 1656 R3: the Spur A2A extension advertised on pull-lane member cards (claim/heartbeat/complete). */
export const A2A_WORKER_PULL_EXTENSION = 'urn:spur:worker-pull:v1';

/** The one A2A task service over the inbox and `coordination_runs` (design: WHAT/WHERE). */
export class A2aTaskService {
    private readonly now: () => number;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly process: ProcessExecutor;

    constructor(private readonly deps: A2aTaskServiceDeps) {
        this.now = deps.now ?? (() => Date.now());
        this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
        this.process = deps.process ?? new NodeProcessExecutor();
    }

    /**
     * Resolve a path segment to a declared member — by inbox address, or by its local id suffix.
     * A server route and a local caller address a member the same way, so the rule lives here.
     */
    async resolveMember(segment: string | undefined): Promise<A2aMember | null> {
        if (segment === undefined || segment === '') return null;
        const members = (await this.deps.members?.()) ?? [];
        const decode = (value: string) => {
            try {
                return decodeURIComponent(value);
            } catch {
                return value;
            }
        };
        const wanted = decode(segment);
        return (
            members.find((member) => member.instanceId === wanted) ??
            members.find((member) => (member.localId ?? '') === wanted) ??
            members.find((member) => member.localId === undefined && member.instanceId.endsWith(`-${wanted}`)) ??
            null
        );
    }

    /** The declared members that can be addressed by name. */
    async members(): Promise<A2aMember[]> {
        return (await this.deps.members?.()) ?? [];
    }

    /**
     * Send one request and project the resulting task. Admission runs BEFORE the write, so a refused
     * card, a missing credential or an unfenced write leaves no inbox request and no run row.
     */
    async send(member: A2aMember, message: A2aSendMessage, options: A2aSendOptions = {}): Promise<A2aTaskOutcome> {
        for (const value of [message.taskId, message.contextId]) {
            if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
                throw new ValidationError('A2A taskId/contextId must be non-empty strings');
            }
        }
        if (message.taskId !== undefined) {
            return await this.continueInput(member, message, options);
        }
        // 1580 R3: an op is validated before admission and before any write, so a refused pair
        // leaves no inbox request and no run row. A ValidationError becomes a 400 at the adapter.
        const op = message.op === undefined ? null : requireValidSpurOp(message.op);
        // 1581 R4: the RECEIVER enforces its allowlist before the write. A pinned target that
        // refuses fails the op; it never falls back to another member.
        const row = op === null ? undefined : findSpurOpRow(op.type, op.action);
        if (op !== null && row !== undefined && !acceptsRow(member.accepts, row)) {
            return notStarted(`op.not-accepted: member "${member.instanceId}" does not accept ${op.type}.${op.action}`);
        }
        if (
            member.remote === 'pull' &&
            (op?.payload?.vars?.gtdWriterBase !== undefined || a2aMutationReason(options.work) !== null)
        ) {
            return notStarted('pull member requires an explicitly fenced write lane');
        }
        // A pipeline-internal row (stage.run) declares no command, so renderSpurOp returns '' and
        // the request would reach an A2A member with neither text nor a forwardable op. Keep the
        // caller's display text in that case; the receiver renders the op when the row has one.
        const rendered = op === null ? null : renderSpurOp(op);
        const body = rendered === null || rendered === '' ? message.body : rendered;
        const refusal = await options.admit?.(member, message, options.work);
        if (refusal != null && refusal !== '') return notStarted(refusal);
        const linkRefusal = await this.validateAssignmentLinks(member, message, options);
        if (linkRefusal !== null) return notStarted(linkRefusal);
        const access = await this.authorizeManaged(member, {
            ...(options.verifiedCallerId === undefined ? {} : { principal: options.verifiedCallerId }),
            sender: message.from,
            intent: message.kind ?? 'request',
            ...(op !== null
                ? { operation: `${op.type}.${op.action}` }
                : (message.kind ?? 'request') === 'request'
                  ? { operation: TEXT_REQUEST_OPERATION }
                  : {}),
            ...(options.approved === true ? { approved: true } : {}),
            ...(message.parentAssignmentId === undefined ? {} : { parentAssignmentId: message.parentAssignmentId }),
        });
        if (!access.allowed) return notStarted(access.message);
        const requestKey = options.requestKey ?? this.requestKey(member, message.messageId);
        const inbox = new InboxService({ getDb: this.deps.getDb });
        // Keep the committed row outside the try's local scope. Once inbox.send has returned,
        // every later failure is an observation failure, not a refusal: callers must retain the
        // task id and avoid authorizing a second member to execute the same request (R15).
        let accepted: InboxMessage | undefined;
        try {
            const sent = await inbox.send({
                from: message.from,
                ...(options.verifiedCallerId === undefined ? {} : { verifiedCallerId: options.verifiedCallerId }),
                to: member.instanceId,
                body,
                kind: message.kind ?? 'request',
                requestKey,
                ...(message.contextId === undefined ? {} : { contextId: message.contextId }),
                ...(op === null ? {} : { op: JSON.stringify(op) }),
                ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
                ...(options.parentRunId === undefined ? {} : { parentRunId: options.parentRunId }),
                ...(message.parentAssignmentId === undefined ? {} : { parentAssignmentId: message.parentAssignmentId }),
                ...(message.wbs === undefined ? {} : { wbs: message.wbs }),
            });
            accepted = sent.message;
            this.deps.onRequest?.({
                member: member.instanceId,
                messageId: message.messageId,
                requestKey,
                outcome: sent.replayed ? 'replayed' : 'accepted',
                inboxMessageId: sent.message.id,
            });
            return await this.task(member, sent.message);
        } catch (error) {
            // A keyed conflict is a caller bug, not a delivery outcome: it is rethrown so the
            // adapter can answer 409 instead of inventing a task state (AC3).
            if (accepted !== undefined) {
                const task: A2ATask = {
                    id: accepted.id,
                    contextId: accepted.contextId ?? accepted.threadId ?? accepted.id,
                    status: { state: 'TASK_STATE_WORKING' },
                };
                return {
                    ...outcomeUnknown('TASK_STATE_WORKING', {
                        reason: `request accepted but its outcome could not be projected: ${text(error)}`,
                    }),
                    task,
                };
            }
            if (error instanceof ValidationError) throw error;
            if (isRequestKeyConflict(error)) {
                this.deps.onRequest?.({
                    member: member.instanceId,
                    messageId: message.messageId,
                    requestKey,
                    outcome: 'conflict',
                });
                throw error;
            }
            return notStarted(`member "${member.instanceId}" request could not be recorded: ${text(error)}`);
        }
    }

    /** G95 1750: persisted parent chain (nearest ancestor first) for the delegation guard. */
    private async managedParentChain(startId: string | undefined): Promise<ManagedParentHop[]> {
        if (startId === undefined) return [];
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const hops: ManagedParentHop[] = [];
        const seen = new Set<string>();
        let cursor: string | null = startId;
        for (let depth = 0; cursor !== null && depth < 64; depth++) {
            if (seen.has(cursor)) {
                hops.push({ assignmentId: cursor, member: null, requester: null });
                break;
            }
            seen.add(cursor);
            const row = await inbox.get(cursor);
            if (row === null) {
                hops.push({ assignmentId: cursor, member: null, requester: null });
                break;
            }
            hops.push({
                assignmentId: row.id,
                member: row.toId,
                requester: row.verifiedCallerId ?? row.fromId,
            });
            cursor = row.parentAssignmentId ?? null;
        }
        return hops;
    }

    /**
     * G95 1750: authorize one managed call against the member's trusted project policy. Unmanaged
     * members (no policyRef) pass through; a denial records an audit row (actor, reason) and
     * returns the disclosure-safe refusal message.
     */
    private async authorizeManaged(
        member: A2aMember,
        input: {
            principal?: string;
            sender: string;
            intent: ManagedAccessIntent;
            operation?: string;
            approved?: boolean;
            artifact?: 'read' | 'write';
            parentAssignmentId?: string;
        },
    ): Promise<{ allowed: true } | { allowed: false; message: string }> {
        if (member.policyRef === undefined && !isExternalOperation(input.operation)) return { allowed: true };
        const policy =
            this.deps.managedPolicy === undefined || member.policyRef === undefined
                ? null
                : await this.deps.managedPolicy(member.policyRef);
        const parents = await this.managedParentChain(input.parentAssignmentId);
        const decision = authorizeManagedAccess({
            ...(input.principal === undefined ? {} : { principal: input.principal }),
            claimedSender: input.sender,
            destination: member.instanceId,
            intent: input.intent,
            ...(input.operation === undefined ? {} : { operation: input.operation }),
            ...(input.approved === undefined ? {} : { approved: input.approved }),
            ...(input.artifact === undefined ? {} : { artifact: input.artifact }),
            parents,
            policyRef: member.policyRef,
            policy,
        });
        if (decision.allowed) return { allowed: true };
        this.deps.onAccessDenied?.({
            actor: input.principal ?? input.sender,
            destination: member.instanceId,
            intent: input.intent,
            reason: decision.reason,
            ...(input.parentAssignmentId === undefined ? {} : { correlationId: input.parentAssignmentId }),
        });
        return { allowed: false, message: decision.message };
    }

    /**
     * G95 1749: validate the optional parent-assignment and WBS links before acceptance. A refusal
     * string is returned (and becomes a `not-started` outcome with no write); null means clear.
     */
    private async validateAssignmentLinks(
        member: A2aMember,
        message: A2aSendMessage,
        options: A2aSendOptions,
    ): Promise<string | null> {
        if (message.wbs !== undefined) {
            const match = /^([A-Za-z0-9][A-Za-z0-9._-]*):(\d{4})$/.exec(message.wbs);
            if (match === null) {
                return `invalid WBS link "${message.wbs}" — expected <project>:<wbs> (four digits)`;
            }
            const project = basename(this.deps.cwd);
            if (match[1] !== project) {
                return `invalid WBS link "${message.wbs}" — the project qualifier must be "${project}"`;
            }
            if (this.deps.opDone && (await this.deps.opDone.taskStatus(message.wbs.slice(-4))) === null) {
                return 'invalid WBS link — task not found in this project';
            }
        }
        if (message.parentAssignmentId !== undefined) {
            const inbox = new InboxService({ getDb: this.deps.getDb });
            const parent = await inbox.get(message.parentAssignmentId);
            if (parent === null || parent.kind !== 'request') {
                return `invalid parent assignment "${message.parentAssignmentId}" — no such assignment in this project`;
            }
            const visible =
                parent.fromId === message.from ||
                (options.verifiedCallerId !== undefined && parent.verifiedCallerId === options.verifiedCallerId) ||
                (parent.verifiedCallerId === undefined && parent.fromId === message.from);
            if (
                !visible ||
                (parent.verifiedCallerId !== undefined && parent.verifiedCallerId !== options.verifiedCallerId)
            ) {
                return `invalid parent assignment "${message.parentAssignmentId}" — not visible to this caller`;
            }
            if (message.parentAssignmentId === message.messageId) {
                return `invalid parent assignment "${message.parentAssignmentId}" — an assignment cannot be its own parent`;
            }
            const parentContext = inboxContextId(parent);
            if (message.contextId !== undefined && parentContext !== message.contextId) {
                return `invalid parent assignment "${message.parentAssignmentId}" — it belongs to another context`;
            }
            const seen = new Set<string>([message.parentAssignmentId]);
            let cursor: string | null = parent.parentAssignmentId;
            for (let depth = 0; cursor !== null && depth < 64; depth++) {
                if (seen.has(cursor)) {
                    return `invalid parent assignment "${message.parentAssignmentId}" — parent chain contains a cycle`;
                }
                seen.add(cursor);
                const next = await inbox.get(cursor);
                if (next?.kind !== 'request') return 'invalid parent assignment — incomplete parent chain';
                cursor = next.parentAssignmentId;
            }
            if (cursor !== null) {
                return `invalid parent assignment "${message.parentAssignmentId}" — parent chain exceeds 64 hops`;
            }
        }
        void member;
        return null;
    }

    /**
     * G95 1749: the context view of one A2A thread — assignments (`request` rows, keyed by inbox
     * message id) and correlated conversation events (notification/question/answer/chat). Reading
     * never claims work, and a notification never becomes a fourth assignment.
     */
    async contextView(contextId: string): Promise<A2aContextView> {
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const assignments: A2aAssignment[] = [];
        const events: A2aConversationEvent[] = [];
        for await (const message of inbox.timelineMessages({ contextId })) {
            const assignment = projectAssignment(message);
            if (assignment !== null) assignments.push(assignment);
            else events.push(projectConversationEvent(message));
        }
        return { contextId, assignments, events };
    }

    /** Admit and persist one answer for a paused task, then hand it to the real local receiver. */
    private async continueInput(
        member: A2aMember,
        message: A2aSendMessage,
        options: A2aSendOptions,
    ): Promise<A2aTaskOutcome> {
        const taskId = message.taskId as string;
        // An answer resumes existing work; a typed op names new work. Ignoring one beside the other
        // would silently drop the sender's payload, so it is refused instead (1580 review finding).
        if (message.op !== undefined) {
            throw new ValidationError('an op cannot accompany a task continuation answer');
        }
        const originalMessage = await this.message(taskId);
        if (originalMessage === null || originalMessage.toId !== member.instanceId) {
            throw new ValidationError('A2A continuation task/member/context identity does not match an existing task');
        }
        {
            const access = await this.authorizeManaged(member, {
                ...(options.verifiedCallerId === undefined ? {} : { principal: options.verifiedCallerId }),
                sender: message.from,
                intent: 'continue',
            });
            if (!access.allowed) {
                return {
                    state: 'TASK_STATE_REJECTED',
                    metadata: { outcome: 'not-started' as const, reason: access.message },
                };
            }
        }
        const original = await this.get(member, taskId);
        if (original === null || message.contextId !== original.task?.contextId) {
            throw new ValidationError('A2A continuation task/member/context identity does not match an existing task');
        }
        const requestKey = options.requestKey ?? this.requestKey(member, message.messageId);
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const replayed = await inbox.replay({
            from: message.from,
            to: member.instanceId,
            body: message.body,
            kind: message.kind ?? 'request',
            requestKey,
            contextId: message.contextId,
            ...(originalMessage.taskId === null ? {} : { taskId: originalMessage.taskId }),
            ...(originalMessage.parentRunId === null ? {} : { parentRunId: originalMessage.parentRunId }),
            inReplyTo: originalMessage.id,
        });
        // A retry after a completed continuation is a read-only replay. If the task is still
        // INPUT_REQUIRED, however, keep going with the persisted answer row: this is the restart
        // recovery path when the process died after writing the answer but before invoking the
        // workflow receiver.
        if (replayed === null && original.state !== 'TASK_STATE_INPUT_REQUIRED') {
            throw new ValidationError(
                `A2A continuation task "${taskId}" is not waiting for input (state ${original.state})`,
            );
        }
        // A delivered answer already reached the receiver. When the task remains input-required,
        // only queued/claimed answer rows are restart-recovery candidates; replaying a delivered
        // round would send the same answer into the next question and break round sequencing.
        if (replayed !== null && (original.state !== 'TASK_STATE_INPUT_REQUIRED' || replayed.status === 'delivered'))
            return await this.task(member, originalMessage);
        if (this.deps.continueTask === undefined) {
            throw new ValidationError('A2A continuation receiver is not configured');
        }
        const runId = original.metadata.runId;
        if (runId === undefined) {
            throw new ValidationError(`A2A continuation task "${taskId}" has no resumable local run`);
        }
        const handle = await this.readInputRequired(runId, taskId, member.instanceId, message.contextId);
        if (handle === null || handle.contextId !== message.contextId) {
            throw new ValidationError(
                'A2A continuation task/member/context identity does not match the persisted input-required handle',
            );
        }
        const refusal = await options.admit?.(member, message, options.work);
        if (refusal != null && refusal !== '') return notStarted(refusal);
        const sent =
            replayed === null
                ? await inbox.send({
                      from: message.from,
                      ...(options.verifiedCallerId === undefined ? {} : { verifiedCallerId: options.verifiedCallerId }),
                      to: member.instanceId,
                      body: message.body,
                      kind: message.kind ?? 'request',
                      requestKey,
                      contextId: message.contextId,
                      ...(originalMessage.taskId === null ? {} : { taskId: originalMessage.taskId }),
                      ...(originalMessage.parentRunId === null ? {} : { parentRunId: originalMessage.parentRunId }),
                      inReplyTo: originalMessage.id,
                  })
                : { message: replayed, replayed: true };
        try {
            this.deps.onRequest?.({
                member: member.instanceId,
                messageId: message.messageId,
                requestKey,
                outcome: sent.replayed ? 'replayed' : 'accepted',
                inboxMessageId: sent.message.id,
            });
            await this.deps.continueTask({
                member,
                original: originalMessage,
                answer: sent.message,
                answerText: message.body,
                contextId: message.contextId as string,
                round: handle.round,
                handle,
            });
            return await this.task(member, (await this.message(taskId)) ?? originalMessage);
        } catch (error) {
            // The answer row is durable at this point. A receiver/observer/projection failure is
            // therefore an accepted-but-uncertain continuation, never a refusal that may be sent
            // to a backup member or replayed into a second engine turn.
            let latest: A2aTaskOutcome | null = null;
            try {
                latest = await this.task(member, (await this.message(taskId)) ?? originalMessage);
            } catch {
                // Keep the conservative input-required projection below when the read itself is
                // the post-commit failure.
            }
            const task: A2ATask = latest?.task ?? {
                id: originalMessage.id,
                contextId: originalMessage.contextId ?? originalMessage.threadId,
                status: { state: latest?.state ?? 'TASK_STATE_INPUT_REQUIRED' },
            };
            return {
                ...outcomeUnknown(latest?.state ?? 'TASK_STATE_INPUT_REQUIRED', {
                    ...(latest?.metadata ?? {}),
                    reason: `answer accepted but its outcome could not be projected: ${text(error)}`,
                }),
                task,
            };
        }
    }

    /** Read one member's task. A task addressed to another member is not found (scoped lookup). */
    async get(member: A2aMember, taskId: string): Promise<A2aTaskOutcome | null> {
        let message = await this.message(taskId);
        if (message === null || message.toId !== member.instanceId) return null;
        if (member.remote === 'pull') {
            const pull = await new WorkerPullClaimDao(await this.deps.getDb()).getByTask(this.deps.cwd, taskId);
            if (pull?.state === 'active' && pull.expiresAt <= this.now()) {
                const inbox = new InboxService({ getDb: this.deps.getDb });
                await createWorkerPullService({
                    getDb: this.deps.getDb,
                    projectPath: this.deps.cwd,
                    inbox,
                    now: this.now,
                }).sweep();
                message = (await this.message(taskId)) ?? message;
            }
        }
        return await this.task(member, message);
    }

    /**
     * Project one stored message onto a task. Exposed because a member loop and an HTTP route both
     * need it and must agree byte for byte.
     */
    async task(member: A2aMember, message: InboxMessage): Promise<A2aTaskOutcome> {
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const selected = await this.runForTask(message.id, member.instanceId, message.contextId ?? message.threadId);
        const run = selected?.run ?? null;
        const inputRequired = selected?.handle ?? null;
        const pull =
            member.remote === 'pull'
                ? await new WorkerPullClaimDao(await this.deps.getDb()).getByTask(this.deps.cwd, message.id)
                : undefined;
        let state = projectTaskState({
            canceled: pull?.outcome === 'canceled' || (await this.readCanceled(message.id)),
            runStatus: (run?.status as 'running' | 'exited' | 'errored' | undefined) ?? null,
            messageStatus: message.status,
            inputRequired: inputRequired !== null,
        });
        if (
            state === 'TASK_STATE_COMPLETED' &&
            (message.fromId === A2A_SENDER || message.verifiedCallerId !== undefined) &&
            parseStoredSpurOp(message.op)?.payload?.vars?.gtdWriterBase !== undefined &&
            !(await this.deps.fs.exists(
                join(this.deps.runDir, run?.run_id ?? '', 'artifacts', `${REMOTE_WRITER_ARTIFACT}.json`),
            ))
        ) {
            state = message.status === 'delivered' ? 'TASK_STATE_FAILED' : 'TASK_STATE_WORKING';
        }
        let task = await this.projectTask(inbox, message, run, state, inputRequired);
        if (pull?.artifactsJson != null && state === 'TASK_STATE_COMPLETED') {
            const paths: unknown = JSON.parse(pull.artifactsJson);
            if (Array.isArray(paths))
                task = {
                    ...task,
                    artifacts: [
                        ...(task.artifacts ?? []),
                        ...paths
                            .filter((path): path is string => typeof path === 'string')
                            .map((path, index) => ({
                                artifactId: `${message.id}-pull-${index}`,
                                parts: [{ data: { path } }],
                            })),
                    ],
                };
        }
        const exitMeta = run === null ? null : await this.readExitMeta(run.run_id);
        const metadata: A2aTaskMetadata = {
            ...(run === null ? {} : { runId: run.run_id }),
            ...(inputRequired === null
                ? {}
                : {
                      inputRequired: {
                          prompt: inputRequired.prompt,
                          contextId: inputRequired.contextId,
                          taskId: inputRequired.taskId,
                          memberId: inputRequired.memberId,
                          round: inputRequired.round,
                          ...(inputRequired.workflowRunId === undefined
                              ? {}
                              : { workflowRunId: inputRequired.workflowRunId }),
                          ...(inputRequired.workflowState === undefined
                              ? {}
                              : { workflowState: inputRequired.workflowState }),
                      } satisfies A2aInputRequiredMetadata,
                  }),
            ...(task.metadata?.remoteBranch === undefined ? {} : { remoteBranch: task.metadata.remoteBranch }),
            ...(exitMeta?.exitCode === undefined ? {} : { exitCode: exitMeta.exitCode }),
            ...(exitMeta?.reason === undefined ? {} : { reason: exitMeta.reason }),
        };
        if (pull?.outcome === 'outcome-unknown')
            return { ...outcomeUnknown(state, { ...metadata, reason: 'worker lease expired' }), task };
        return taskOutcome(state, metadata, task);
    }

    /**
     * Wait boundedly for a local task to reach a terminal state (G81 1511 R3).
     * Never resends: wait expiry after claim or running receipt returns `outcome-unknown`
     * with `runId` and partial artifacts intact; pre-claim expiry returns `not-started`
     * so durable queued work remains claimable.
     */
    async awaitOutcome(
        member: A2aMember,
        taskId: string,
        options: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal } = {},
    ): Promise<A2aTaskOutcome> {
        const pollMs = options.pollMs ?? 50;
        const deadline =
            options.timeoutMs === undefined || !Number.isFinite(options.timeoutMs)
                ? Number.POSITIVE_INFINITY
                : this.now() + options.timeoutMs;
        for (;;) {
            const current = await this.get(member, taskId);
            if (current !== null && current.state === 'TASK_STATE_INPUT_REQUIRED') return current;
            if (current !== null && isTerminalTaskState(current.state)) return current;
            if (options.signal?.aborted === true || this.now() >= deadline) {
                const message = await this.message(taskId);
                if (message === null || message.toId !== member.instanceId) {
                    return notStarted(`task "${taskId}" was not found for member "${member.instanceId}"`);
                }
                const latest = await this.get(member, taskId);
                if (latest !== null && latest.state === 'TASK_STATE_INPUT_REQUIRED') return latest;
                if (latest !== null && isTerminalTaskState(latest.state)) return latest;
                if (message.status === 'queued' && latest?.metadata.runId === undefined) {
                    return notStarted(`member "${member.instanceId}" did not claim request ${taskId}`);
                }
                return {
                    state: latest?.state ?? 'TASK_STATE_WORKING',
                    metadata: {
                        ...(latest?.metadata ?? {}),
                        outcome: 'outcome-unknown',
                        reason: options.signal?.aborted === true ? 'aborted' : 'wait-expired',
                    },
                    ...(latest?.task === undefined ? {} : { task: latest.task }),
                };
            }
            const remaining = deadline === Number.POSITIVE_INFINITY ? pollMs : Math.max(0, deadline - this.now());
            await this.sleep(Math.min(pollMs, remaining));
        }
    }

    /**
     * Cancel one task.
     * - Queued (`TASK_STATE_SUBMITTED`, no run): atomically claim + settle `not-started` before any
     *   member loop claims it, write the cancel intent marker, and return `TASK_STATE_CANCELED`
     *   with `runStopped: false` and 0 `coordination_runs` rows (G81 R9 / 1515 R2).
     * - Working (`TASK_STATE_WORKING`, live `running` row): write the cancel intent + per-run
     *   `cancel-requested` marker and wait boundedly for the run row to clear (1422 R2/R3).
     * - Terminal or claimed-without-run: refused (`TASK_NOT_CANCELABLE`).
     */
    async cancel(
        member: A2aMember,
        taskId: string,
        options: { verifiedCallerId?: string } = {},
    ): Promise<A2aCancelResult> {
        const access = await this.authorizeManaged(member, {
            ...(options.verifiedCallerId === undefined ? {} : { principal: options.verifiedCallerId }),
            sender: options.verifiedCallerId ?? member.instanceId,
            intent: 'cancel',
        });
        if (!access.allowed) return { ok: false, refusal: { taskId, state: 'TASK_STATE_UNSPECIFIED' } };
        const message = await this.message(taskId);
        if (message === null || message.toId !== member.instanceId) {
            return { ok: false, refusal: { taskId, state: 'TASK_STATE_UNSPECIFIED' } };
        }
        const current = await this.task(member, message);
        const run = await this.latestRun(taskId);
        if (current.state === 'TASK_STATE_SUBMITTED' && run === null) {
            const inbox = new InboxService({ getDb: this.deps.getDb });
            const claim = await inbox.claimById(taskId);
            if (claim !== null) {
                await this.deps.fs.ensureDir(this.deps.runDir);
                await this.deps.fs.writeFile(
                    this.cancelMarkerPath(taskId),
                    `${new Date(this.now()).toISOString()} ${member.instanceId}\n`,
                );
                await inbox.settle([claim], 'not-started', 'canceled before claim');
                const after = await this.task(member, (await this.message(taskId)) ?? message);
                const task: A2ATask | undefined =
                    after.task === undefined
                        ? undefined
                        : { ...after.task, metadata: { ...after.task.metadata, runStopped: false } };
                return {
                    ok: true,
                    outcome: {
                        state: after.state,
                        metadata: { ...after.metadata, runStopped: false },
                        ...(task === undefined ? {} : { task }),
                    },
                };
            }
        }
        const latest = await this.task(member, (await this.message(taskId)) ?? message);
        const latestRun = await this.latestRun(taskId);
        if (member.remote === 'pull' && latest.state === 'TASK_STATE_WORKING') {
            const inbox = new InboxService({ getDb: this.deps.getDb });
            const workers = createWorkerPullService({ getDb: this.deps.getDb, projectPath: this.deps.cwd, inbox });
            if (await workers.requestCancel(member.instanceId, taskId)) {
                return { ok: true, outcome: { ...latest, metadata: { ...latest.metadata, runStopped: false } } };
            }
            return { ok: false, refusal: { taskId, state: (await this.get(member, taskId))?.state ?? latest.state } };
        }
        // A local member's input-required row owns a real nested workflow run. Treating it as
        // merely "not cancelable" leaves that child resumable after the outer task is abandoned,
        // especially when the outer lane is released and later reused. Cancel through the public
        // RunDao CAS, then close the coordination receipt and recovery handles before projecting
        // the task. Remote rows keep using the peer transport path below because their child is
        // owned by the remote project.
        if (latest.state === 'TASK_STATE_INPUT_REQUIRED' && latestRun !== null && latestRun.remote_task_id == null) {
            const owner = await this.runForTask(taskId, member.instanceId);
            const workflowRunId = owner?.handle?.workflowRunId;
            if (owner?.handle !== null && workflowRunId !== undefined && workflowRunId !== '') {
                await this.deps.fs.ensureDir(this.deps.runDir);
                await this.deps.fs.writeFile(
                    this.cancelMarkerPath(taskId),
                    `${new Date(this.now()).toISOString()} ${member.instanceId}\n`,
                );
                const db = await this.deps.getDb();
                const workflow = new RunDao(db);
                await workflow.cancelRun(workflowRunId);
                const child = await workflow.traceRowById(workflowRunId);
                const original = (await this.message(taskId)) ?? message;
                await new CoordinationRunDao(db).updateExit(
                    latestRun.run_id,
                    'errored',
                    new Date(this.now()).toISOString(),
                    '[]',
                    {
                        messageIds: messageIdsOf(latestRun.message_ids_json),
                        ...(original.taskId === null ? {} : { taskId: original.taskId }),
                        outcome: 'errored',
                    },
                );
                await this.clearInputRequired(latestRun.run_id, await this.workspaceForRun(workflowRunId));
                const after = await this.task(member, (await this.message(taskId)) ?? message);
                const task: A2ATask | undefined =
                    after.task === undefined
                        ? undefined
                        : {
                              ...after.task,
                              metadata: { ...after.task.metadata, runStopped: child?.status === 'failed' },
                          };
                return {
                    ok: true,
                    outcome: {
                        state: after.state,
                        metadata: {
                            ...after.metadata,
                            runId: latestRun.run_id,
                            runStopped: child?.status === 'failed',
                        },
                        ...(task === undefined ? {} : { task }),
                    },
                };
            }
        }
        if (latest.state !== 'TASK_STATE_WORKING' || latestRun === null || latestRun.status !== 'running') {
            return { ok: false, refusal: { taskId, state: latest.state } };
        }
        await this.deps.fs.ensureDir(this.deps.runDir);
        await this.deps.fs.writeFile(
            this.cancelMarkerPath(taskId),
            `${new Date(this.now()).toISOString()} ${member.instanceId}\n`,
        );
        const runStopped = await this.requestRunCancel(latestRun.run_id);
        const after = await this.task(member, (await this.message(taskId)) ?? message);
        const task: A2ATask | undefined =
            after.task === undefined ? undefined : { ...after.task, metadata: { ...after.task.metadata, runStopped } };
        return {
            ok: true,
            outcome: {
                state: after.state,
                metadata: { ...after.metadata, runId: latestRun.run_id, runStopped },
                ...(task === undefined ? {} : { task }),
            },
        };
    }

    /** Build one member's Agent Card. Protocol 1.0, HTTP+JSON only, streaming/push absent. */
    card(member: A2aMember, origin: string, writeFenced = false, authenticated = false): Record<string, unknown> {
        const executor = member.executor ?? '';
        const description = `Spur fleet member ${member.instanceId}${executor === '' ? '' : ` (${executor})`}`;
        // An A2A caller selects work by skill, so the card advertises the member's declared role —
        // and a member with no role still offers one skill rather than an empty array.
        const skill = member.role ?? 'general';
        return {
            name: member.instanceId,
            description,
            version: '1.0.0',
            supportedInterfaces: [
                {
                    url: `${origin}/a2a/members/${encodeURIComponent(member.instanceId)}`,
                    protocolBinding: A2A_PROTOCOL_BINDING,
                    protocolVersion: A2A_PROTOCOL_VERSION,
                },
            ],
            capabilities: {
                streaming: false,
                pushNotifications: false,
                extensions: [
                    ...(member.remote === 'pull'
                        ? [
                              {
                                  uri: A2A_WORKER_PULL_EXTENSION,
                                  description:
                                      'Spur pull lane: worker claim/heartbeat/complete over the member extension routes',
                              },
                          ]
                        : []),
                    ...(writeFenced
                        ? [
                              {
                                  uri: A2A_WRITE_FENCING_EXTENSION,
                                  description: 'The member fences its own working tree',
                              },
                              ...(authenticated ? [{ uri: REMOTE_WRITER_EXTENSION }] : []),
                          ]
                        : []),
                ],
            },
            defaultInputModes: ['text/plain'],
            defaultOutputModes: ['text/plain'],
            skills: [
                {
                    id: skill,
                    name: skill,
                    description: member.purpose ?? description,
                    tags: [skill],
                },
                // 1581 R4: the allowlist is advertised, one skill per accepted, non-internal row,
                // so a sender can discover eligibility without a speculative send.
                ...SPUR_OP_REGISTRY.filter(
                    (candidate) => candidate.internal !== true && acceptsRow(member.accepts, candidate),
                ).map((candidate) => ({
                    id: opSkillId(candidate),
                    name: `${candidate.type}.${candidate.action}`,
                    description: `Run ${candidate.command === '' ? candidate.action : candidate.command}`,
                    tags: [candidate.type, candidate.action],
                })),
            ],
        };
    }

    /** The keyed request identity for one message id. Never regenerated on replay. */
    requestKey(member: A2aMember, messageId: string): string {
        return `a2a:${member.instanceId}:${messageId}`;
    }

    /** Newest run row for one message id: the receipt the task state is read from (R4). */
    async latestRun(messageId: string): Promise<CoordinationRunRow | null> {
        const rows = await new CoordinationRunDao(await this.deps.getDb()).listByMessageId(messageId);
        const sorted = [...rows].sort((a, b) =>
            a.started_at === b.started_at ? b.generation - a.generation : a.started_at < b.started_at ? 1 : -1,
        );
        return sorted[0] ?? null;
    }

    /** Prefer the live input-required owner over a newer child action row sharing the message id. */
    private async runForTask(
        messageId: string,
        memberId: string,
        publicContextId?: string,
    ): Promise<{ run: CoordinationRunRow; handle: A2aInputRequiredHandle | null } | null> {
        const rows = await new CoordinationRunDao(await this.deps.getDb()).listByMessageId(messageId);
        const sorted = [...rows].sort((a, b) =>
            a.started_at === b.started_at ? b.generation - a.generation : a.started_at < b.started_at ? 1 : -1,
        );
        for (const run of sorted) {
            const handle = await this.readInputRequired(run.run_id, messageId, memberId, publicContextId);
            if (handle !== null) return { run, handle };
        }
        const latest = sorted[0];
        return latest === undefined ? null : { run: latest, handle: null };
    }

    private async message(id: string): Promise<InboxMessage | null> {
        return await new InboxService({ getDb: this.deps.getDb }).get(id);
    }

    /** The member's answer: its newest reply on this thread (cancellation is a separate marker). */
    /**
     * Typed artifacts one run wrote under `<runDir>/<runId>/artifacts/*.json` (G82 1547 R1). Bounded
     * to {@link MAX_RUN_ARTIFACTS} files so one runaway run cannot turn a task read into a directory
     * walk; a malformed or oversized file is skipped rather than failing the task projection.
     */
    /** Reject path-traversal tokens before joining under `runDir`. */
    private safeRunSubpath(token: string, ...segments: string[]): string | null {
        if (token === '' || token === '.' || token === '..' || /[\\/\0]/.test(token)) return null;
        const candidate = join(this.deps.runDir, token, ...segments);
        const lexical = relative(resolve(this.deps.runDir), resolve(candidate));
        return lexical !== '' && lexical !== '..' && !lexical.startsWith(`..${sep}`) && !isAbsolute(lexical)
            ? candidate
            : null;
    }

    private async runArtifacts(runId: string | undefined): Promise<{ artifactId: string; parts: A2APart[] }[]> {
        if (runId === undefined || runId === '') return [];
        const dir = this.safeRunSubpath(runId, 'artifacts');
        if (dir === null) return [];
        let names: string[];
        try {
            names = (await this.deps.fs.readDir(dir))
                .filter((name) => name.endsWith('.json'))
                .sort()
                .slice(0, MAX_RUN_ARTIFACTS);
        } catch {
            // No artifacts directory is the normal case, not an error.
            return [];
        }
        const artifacts: { artifactId: string; parts: A2APart[] }[] = [];
        for (const name of names) {
            try {
                const raw = await this.deps.fs.readFile(join(dir, name));
                if (raw.length > MAX_ARTIFACT_BYTES) continue;
                const parsed = JSON.parse(raw) as unknown;
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
                artifacts.push({
                    artifactId: name.replace(/\.json$/, ''),
                    parts: [{ data: parsed as Record<string, unknown>, mediaType: 'application/json' }],
                });
            } catch {}
        }
        return artifacts;
    }

    private async answerText(inbox: InboxService, messageId: string, memberId: string): Promise<string | null> {
        const thread = await inbox.thread(messageId);
        const reply = thread.filter((row) => row.inReplyTo === messageId && row.fromId === memberId).at(-1);
        return reply === undefined ? null : reply.body;
    }

    /** A cancel intent, written before the request so a restart still reads `canceled` (R4/R5). */
    private cancelMarkerPath(messageId: string): string {
        if (messageId === '' || /[\\/\0]/.test(messageId) || messageId.includes('..')) {
            throw new Error(`invalid message id for cancel marker: ${messageId}`);
        }
        return join(this.deps.runDir, `a2a-canceled-${messageId}`);
    }

    /** The project-side alias for a local input-required handle. */
    private inputRequiredPath(runId: string): string {
        const path = this.safeRunSubpath(runId, 'input-required.json');
        if (path === null) throw new Error(`invalid run id for input-required handle: ${runId}`);
        return path;
    }

    private async readCanceled(messageId: string): Promise<boolean> {
        try {
            return (await this.deps.fs.exists(this.cancelMarkerPath(messageId))) === true;
        } catch {
            return false;
        }
    }

    /** Read the durable local pause handle and bind it to the task/member that owns the run. */
    private async readInputRequired(
        runId: string,
        publicTaskId: string,
        memberId: string,
        publicContextId?: string,
    ): Promise<A2aInputRequiredHandle | null> {
        try {
            // Run ids are generated identities, never path expressions. Reject a tampered row
            // before any filesystem read so metadata cannot turn a task projection into a
            // traversal (the lane path is loaded from the persisted definition source below).
            // Keep safe legacy ids such as `phase:review`; only path expressions are refused.
            if (runId.trim() === '' || runId === '.' || runId === '..' || /[\\/]/.test(runId)) return null;
            const run = await new CoordinationRunDao(await this.deps.getDb()).getByRunId(runId);
            const persistedTaskId = run?.remote_task_id ?? publicTaskId;
            const persistedContextId = run?.remote_context_id ?? publicContextId;
            const paths = [
                { path: join(this.deps.runDir, runId, 'input-required.json'), root: dirname(this.deps.runDir) },
            ];
            const sourceWorkspace = await this.workspaceForRun(runId);
            if (sourceWorkspace !== null) {
                paths.push({
                    path: join(sourceWorkspace, '.spur', 'run', runId, 'input-required.json'),
                    root: sourceWorkspace,
                });
            }
            let raw: string | undefined;
            for (const candidate of paths) {
                if (await this.pathIsConfined(candidate.path, candidate.root)) {
                    raw = await this.deps.fs.readFile(candidate.path);
                    break;
                }
            }
            if (raw === undefined) return null;
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            if (
                typeof parsed.prompt !== 'string' ||
                typeof parsed.contextId !== 'string' ||
                parsed.taskId !== persistedTaskId ||
                parsed.memberId !== memberId ||
                (persistedContextId !== undefined && parsed.contextId !== persistedContextId)
            ) {
                return null;
            }
            const round =
                parsed.round === undefined
                    ? 1
                    : typeof parsed.round === 'number' && Number.isInteger(parsed.round) && parsed.round > 0
                      ? parsed.round
                      : null;
            if (round === null) return null;
            return {
                prompt: parsed.prompt,
                contextId: publicContextId ?? parsed.contextId,
                taskId: publicTaskId,
                memberId,
                round,
                runId,
                ...(typeof parsed.workflowRunId === 'string' ? { workflowRunId: parsed.workflowRunId } : {}),
                ...(typeof parsed.workflowState === 'string' ? { workflowState: parsed.workflowState } : {}),
            };
        } catch {
            return null;
        }
    }

    /** Read the workflow's pinned lane from durable run metadata, never from a caller-supplied cwd. */
    private async workspaceForRun(runId: string): Promise<string | null> {
        try {
            const row = await new RunDao(await this.deps.getDb()).traceRowById(runId);
            if (row === undefined) return null;
            const metadata = JSON.parse(row.metadata_json) as Record<string, unknown>;
            const source = metadata.definitionSource;
            if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;
            const workdir = (source as { workdir?: unknown }).workdir;
            if (typeof workdir !== 'string' || workdir === '') return null;
            const root = resolve(workdir);
            const sourcePath = (source as { path?: unknown }).path;
            if (typeof sourcePath !== 'string' || sourcePath === '') return null;
            const definition = isAbsolute(sourcePath) ? resolve(sourcePath) : resolve(root, sourcePath);
            const lexical = relative(root, definition);
            if (lexical === '..' || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) return null;
            if (!(await this.deps.fs.exists(definition))) return null;
            const realRoot = this.deps.fs.realPath?.(root) ?? root;
            const realDefinition = this.deps.fs.realPath?.(definition) ?? definition;
            const physical = relative(realRoot, realDefinition);
            if (physical === '..' || physical.startsWith(`..${sep}`) || isAbsolute(physical)) return null;
            return root;
        } catch {
            return null;
        }
    }

    /** Remove both the project alias and the lane-pinned recovery handle for a local child. */
    private async clearInputRequired(runId: string, workspace: string | null): Promise<void> {
        const paths = [
            this.inputRequiredPath(runId),
            ...(workspace === null ? [] : [join(workspace, '.spur', 'run', runId, 'input-required.json')]),
        ];
        for (const path of paths.filter((candidate, index) => paths.indexOf(candidate) === index)) {
            try {
                await this.deps.fs.deleteFile(path);
            } catch {
                // An already removed recovery alias does not weaken the authoritative cancellation.
            }
        }
    }

    /** Read only an input handle physically contained by its pinned workspace. */
    private async pathIsConfined(path: string, workspace: string): Promise<boolean> {
        if (!(await this.deps.fs.exists(path))) return false;
        const root = resolve(workspace);
        const lexical = relative(root, resolve(path));
        if (lexical === '..' || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) return false;
        try {
            const realRoot = this.deps.fs.realPath?.(root) ?? root;
            const realPath = this.deps.fs.realPath?.(path) ?? path;
            const physical = relative(realRoot, realPath);
            return physical !== '..' && !physical.startsWith(`..${sep}`) && !isAbsolute(physical);
        } catch {
            // Virtual FileSystem adapters may report an in-memory file without a host inode. The
            // lexical guard still applies; real Node filesystems take the physical branch above.
            return true;
        }
    }

    /** Stop only local turns dispatched by this workflow, sharing the existing bounded cancel wait. */
    async cancelLocalMembers(parentRunId: string): Promise<Array<{ runId: string; stopped: boolean }>> {
        const active = await activeLocalMemberRuns(await this.deps.getDb(), parentRunId);
        return Promise.all(
            active.map(async ({ run_id: runId }) => ({
                runId,
                stopped: await this.requestRunCancel(runId),
            })),
        );
    }

    /** The per-run marker a live drain polls; the run id makes it impossible to abort a later run. */
    private cancelRequestPath(runId: string): string {
        const path = this.safeRunSubpath(runId, 'cancel-requested');
        if (path === null) throw new Error(`invalid run id for cancel marker: ${runId}`);
        return path;
    }

    /**
     * Ask ONE run to stop (1422 R2/R3): write its `cancel-requested` marker, then wait — bounded —
     * for its coordination row to leave `running`. Nothing here touches the member process, so the
     * loop keeps running and claims its next request; `false` means the row did not clear in time.
     */
    private async requestRunCancel(runId: string): Promise<boolean> {
        const runSubdir = this.safeRunSubpath(runId);
        if (runSubdir === null) return false;
        try {
            await this.deps.fs.ensureDir(runSubdir);
            await this.deps.fs.writeFile(this.cancelRequestPath(runId), `${new Date(this.now()).toISOString()}\n`);
        } catch {
            return false;
        }
        const deadline = this.now() + CANCEL_WAIT_MS;
        const runs = new CoordinationRunDao(await this.deps.getDb());
        while (this.now() < deadline) {
            await this.sleep(Math.min(CANCEL_POLL_MS, Math.max(0, deadline - this.now())));
            const row = await runs.getByRunId(runId);
            if (row === null || row.status !== 'running') return true;
        }
        return false;
    }

    /** The member's current working branch, exposed only on completed tasks (1337 R4, 1421 R5). */
    private async remoteBranch(runId: string | undefined): Promise<string | null> {
        try {
            if (runId !== undefined) {
                const path = this.safeRunSubpath(runId, 'a2a-branch');
                if (path !== null && (await this.deps.fs.exists(path))) {
                    const branch = (await this.deps.fs.readFile(path)).trim();
                    if (branch !== '') return branch;
                }
            }
            const result = await this.process.run({
                command: 'git',
                args: ['branch', '--show-current'],
                cwd: this.deps.cwd,
                timeout: 5_000,
                rejectOnError: false,
            });
            if (result.exitCode !== 0) return null;
            const branch = result.stdout.trim();
            return branch === '' ? null : branch;
        } catch {
            return null;
        }
    }

    private async readExitMeta(runId: string): Promise<{ exitCode?: number; reason?: string } | null> {
        try {
            const path = this.safeRunSubpath(runId, 'exit.json');
            if (path === null || !(await this.deps.fs.exists(path))) return null;
            const parsed = JSON.parse(await this.deps.fs.readFile(path)) as { exitCode?: unknown; reason?: unknown };
            return {
                ...(typeof parsed.exitCode === 'number' ? { exitCode: parsed.exitCode } : {}),
                ...(typeof parsed.reason === 'string' ? { reason: parsed.reason } : {}),
            };
        } catch {
            return null;
        }
    }

    /** Project one inbox request onto the A2A `Task` object. */
    private async projectTask(
        inbox: InboxService,
        message: InboxMessage,
        run: CoordinationRunRow | null,
        state: A2ATaskState,
        inputRequired: A2aInputRequiredHandle | null = null,
    ): Promise<A2ATask> {
        const history = [
            {
                messageId: message.requestKey ?? message.id,
                role: 'ROLE_USER' as const,
                // 1580 R5: the stored op rides the request message as a data part beside the body,
                // so a sender reads back the work it dispatched instead of scraping the text.
                parts: [...storedOpParts(message.op), { text: message.body }] as A2APart[],
            },
        ];
        const status: A2ATask['status'] = { state };
        if (state === 'TASK_STATE_INPUT_REQUIRED' && inputRequired !== null) {
            status.message = {
                messageId: message.id,
                role: 'ROLE_AGENT',
                parts: [{ text: inputRequired.prompt }],
            };
        }
        if (state === 'TASK_STATE_FAILED') {
            const reason =
                message.error ??
                (run?.status === 'errored' ? 'the member run failed' : 'the member run did not complete');
            status.message = { messageId: message.id, role: 'ROLE_AGENT', parts: [{ text: reason }] };
        }
        if (state === 'TASK_STATE_COMPLETED' || state === 'TASK_STATE_CANCELED') {
            const timestamp = run?.completed_at;
            if (typeof timestamp === 'string') status.timestamp = timestamp;
        }
        const answer = state === 'TASK_STATE_COMPLETED' ? await this.answerText(inbox, message.id, message.toId) : null;
        const branch = state === 'TASK_STATE_COMPLETED' ? await this.remoteBranch(run?.run_id) : null;
        // G82 1547: a completed run's typed artifacts ride the task as A2A data parts, so a caller
        // reads `spur.delegation-result/v1` (and any other structured result) instead of scraping
        // the reply text. A run with no artifact directory contributes nothing.
        const structured = state === 'TASK_STATE_COMPLETED' ? await this.runArtifacts(run?.run_id) : [];
        const artifacts = [
            ...(answer === null
                ? []
                : [{ artifactId: `${message.id}-answer`, parts: [{ text: answer }] as A2APart[] }]),
            ...structured,
        ];
        const op = parseStoredSpurOp(message.op);
        // 1582 R2: an A2A COMPLETED state only means the turn ended. Evaluate the row's corpus
        // condition lazily on read, so a task that lands later flips to `done` on the next get.
        const opDone =
            op === null || state !== 'TASK_STATE_COMPLETED' || this.deps.opDone === undefined
                ? null
                : await evaluateSpurOpDone(op, this.deps.opDone);
        const metadata: A2aTaskMetadata = {
            ...(op === null ? {} : { op: { type: op.type, id: op.id, action: op.action } }),
            ...(opDone === null
                ? {}
                : {
                      opDone: opDone.done ? ('done' as const) : ('turn-finished-not-done' as const),
                      opDoneDetail: opDone.detail,
                  }),
            ...(branch === null ? {} : { remoteBranch: branch }),
        };
        return {
            id: message.id,
            contextId: message.contextId ?? message.threadId,
            status,
            ...(artifacts.length === 0 ? {} : { artifacts }),
            ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
            history,
        };
    }
}

/** True for the inbox's keyed-request conflict, which an adapter answers 409 (never a task state). */
function isRequestKeyConflict(error: unknown): boolean {
    return error instanceof Error && error.name === 'RequestKeyConflictError';
}

/** Validate one op or throw the adapter-visible refusal; never persist an op that failed. */
function requireValidSpurOp(input: unknown): SpurOp {
    const validated = validateSpurOp(input);
    if (!validated.ok) throw new ValidationError(`${validated.code}: ${validated.reason}`);
    return validated.op;
}

/** The op as an A2A data part list; a text-only row contributes no data part. */
function storedOpParts(raw: string | null): A2APart[] {
    const op = parseStoredSpurOp(raw);
    return op === null ? [] : [{ data: op as unknown as Record<string, unknown>, mediaType: SPUR_OP_MEDIA_TYPE }];
}

function text(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
