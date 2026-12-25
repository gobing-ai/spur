import { createHash, randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { CoordinationRunDao, type DbAdapter, type InboxClaim } from '@gobing-ai/spur-domain';
import {
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import { type A2ATaskState, type A2aTaskOutcome, notStarted, outcomeUnknown } from './a2a-task-mapping';
import {
    A2A_WRITE_FENCING_EXTENSION,
    type A2aContinuationRequest,
    type A2aWorkShape,
    a2aMutationReason,
} from './a2a-task-service';

export {
    A2A_WRITE_FENCING_EXTENSION,
    type A2aContinuationRequest,
    type A2aWorkShape,
    a2aMutationReason,
} from './a2a-task-service';

import type { ResolvedFleetMember } from './fleet-service';
import { InboxService } from './inbox-service';
import { loopbackAuthorization } from './loopback-client';
import type { ImportedMemberRow } from './peer-imports';
import {
    REMOTE_WRITER_ARTIFACT,
    REMOTE_WRITER_EXTENSION,
    remoteWriterBinding,
    remoteWriterReceipt,
} from './remote-writer-receipt';
import { findSpurOpRow, parseStoredSpurOp, SPUR_OP_MEDIA_TYPE, type SpurOp, workForRow } from './spur-op';

/** The declaration slice an A2A member needs. Only the credential variable NAME is ever read here. */
export interface A2aMemberRef {
    instanceId: string;
    a2a?: string;
    /** Registered local project owning the target member (1395); resolved per dispatch, never stored. */
    project?: string;
    /** Target member's local id inside {@link project}. */
    member?: string;
    /** G93 1710: the paired-peer inventory row when this member was imported, never declared. */
    imported?: ImportedMemberRow;
    authEnv?: string;
    /** Credential command (argv, no shell) whose stdout is the bearer token (1546 R1/R3). */
    tokenCommand?: string[];
}

/**
 * One remote task as this adapter reads it off the wire. The protocol task the service and the wire
 * speak is `A2ATask` in `a2a-task-mapping.ts`; this shape is the transport's own projection of it.
 */
export interface A2aClientTask {
    id: string;
    contextId: string;
    state: string;
    statusMessage?: string;
    artifactText?: string;
    /** Typed data parts the remote attached (G82 1547): an artifact id → its JSON payload. */
    dataArtifacts?: Array<{ artifactId: string; data: Record<string, unknown> }>;
    remoteBranch?: string;
}

/**
 * One Agent Card, reduced to the facts the transport acts on. `streaming` is the card's own
 * `capabilities.streaming` (G82 1547 will subscribe when it is true).
 */
export interface A2aCard {
    protocolVersion: string;
    capabilities?: { extensions?: Array<{ uri: string; description?: string }>; streaming?: boolean };
    /** Card-advertised skills (G82 1547 R3): an id or tag can stand in for a declared role. */
    skills?: Array<{ id?: string; tags?: string[] }>;
}

/**
 * The A2A v1.0 client seam (R2). One HTTP+JSON implementation ships ({@link A2aHttpClient}); tests
 * inject their own. Every method takes the member so auth and the card URL stay per-member.
 *
 * 1555 R9: every call takes an optional abort signal and budget, because a dispatch deadline is one
 * absolute instant — a client that could outlive it turned a bounded wait into an unbounded one.
 */
export interface A2aClient {
    card(member: A2aMemberRef, options?: A2aCallBudget): Promise<A2aCard>;
    send(
        member: A2aMemberRef,
        text: string,
        messageId: string,
        options?: { taskId?: string; contextId?: string } & A2aCallBudget,
    ): Promise<{ taskId: string; contextId: string }>;
    get(member: A2aMemberRef, taskId: string, options?: A2aCallBudget): Promise<A2aClientTask>;
    cancel(member: A2aMemberRef, taskId: string, options?: A2aCallBudget): Promise<void>;
    /** Resolve the member's bearer token, or undefined when it declares no credential (doctor R4). */
    token?(member: A2aMemberRef, options?: { refresh?: boolean } & A2aCallBudget): Promise<string | undefined>;
    /**
     * Optional status stream (G82 1547 R2). Yields the task as each status event arrives; a caller
     * that sees it throw — or a client that does not implement it — falls back to bounded polling.
     */
    subscribe?(member: A2aMemberRef, taskId: string, signal?: AbortSignal): AsyncGenerator<A2aClientTask>;
}

/**
 * The remaining dispatch budget one call may spend (1555 R9). `signal` aborts in-flight fetch/body
 * reads, `timeoutMs` bounds work that cannot observe a signal (a `tokenCommand` process).
 */
export interface A2aCallBudget {
    signal?: AbortSignal;
    timeoutMs?: number;
}

/**
 * The dispatch service's member view for one roster row. The id is the only fact the service
 * needs; the card facts ride along so a project-addressed member keeps its resolved target.
 */
export function a2aMemberOf(member: ResolvedFleetMember): import('./a2a-task-service').A2aMember {
    const targetMember = member.member ?? member.localId;
    return {
        instanceId: member.instanceId,
        ...(member.a2a !== undefined ? { a2a: member.a2a } : {}),
        ...(member.project !== undefined ? { project: member.project } : {}),
        ...(targetMember === undefined ? {} : { member: targetMember }),
        ...(member.authEnv !== undefined ? { authEnv: member.authEnv } : {}),
        ...(member.tokenCommand !== undefined ? { tokenCommand: member.tokenCommand } : {}),
        ...(member.accepts !== undefined ? { accepts: member.accepts } : {}),
        ...(member.executor !== undefined && member.executor !== '' ? { executor: member.executor } : {}),
        ...(member.role !== undefined ? { role: member.role } : {}),
    };
}

/** Return whether the card declares Spur's write-fencing extension. */
export function a2aWriteFencingSupported(card: A2aCard | undefined): boolean {
    return card?.capabilities?.extensions?.some((extension) => extension.uri === A2A_WRITE_FENCING_EXTENSION) ?? false;
}

/**
 * Result of one inbox request's A2A turn: the shared `A2aTaskOutcome` vocabulary plus the delivery
 * facts a sender reports (its message, the answer text, the remote ids). The state is the protocol's
 * `TaskState`; an uncertainty marker, when present, lives in `metadata.outcome` (ADR-126 A4).
 */
export interface A2aTurnOutcome extends A2aTaskOutcome {
    messageId: string;
    output?: string;
    remoteTaskId?: string;
    remoteContextId?: string;
    /** Present when the member asked for input: the question the caller must relay (G82 1547 R4). */
    inputRequired?: {
        prompt: string;
        contextId: string;
        taskId: string;
        runId: string;
        workflowRunId?: string;
        round?: number;
    };
}

interface A2aAnswerRoundEvidence {
    taskId: string;
    contextId: string;
    round: number;
    answerDigest: string;
    answerMessageId?: string;
}

/** One refreshed delegated receipt (1396). `refreshError` is set when the remote could not be read. */
export interface A2aRefreshResult {
    runId: string;
    /** Run-status word for the trace row, derived from the shared A2A vocabulary. */
    status: 'completed' | 'failed' | 'outcome-unknown';
    member?: string;
    remoteTaskId?: string;
    remoteContextId?: string;
    remoteBranch?: string;
    /** The remote task state as reported (`TASK_STATE_WORKING`, …), when one was read. */
    remoteState?: string;
    reason?: string;
    refreshError?: string;
}

/**
 * The sender's read of one remote task (design §4.2): terminal state, or `null` while it is still
 * being worked. The state is the shared vocabulary; `cancel` marks the two protocol states that ask
 * the caller to cancel the remote task before reporting a failure.
 */
export function terminalOf(
    task: A2aClientTask,
): { state: A2ATaskState; output?: string; reason?: string; cancel: boolean; remoteBranch?: string } | null {
    switch (task.state) {
        case 'TASK_STATE_COMPLETED':
            return {
                state: 'TASK_STATE_COMPLETED',
                output: task.artifactText ?? '',
                cancel: false,
                ...(task.remoteBranch === undefined ? {} : { remoteBranch: task.remoteBranch }),
            };
        case 'TASK_STATE_FAILED':
        case 'TASK_STATE_REJECTED':
            return { state: 'TASK_STATE_FAILED', reason: task.statusMessage ?? task.state, cancel: false };
        case 'TASK_STATE_CANCELED':
            return { state: 'TASK_STATE_CANCELED', reason: 'canceled', cancel: false };
        // G82 1547 R4: a member asking for input is NOT a failure and must not be cancelled —
        // the caller relays the operator's answer into the same contextId and keeps waiting.
        case 'TASK_STATE_INPUT_REQUIRED':
            return {
                state: 'TASK_STATE_INPUT_REQUIRED',
                reason: task.statusMessage ?? 'the member needs input',
                cancel: false,
            };
        case 'TASK_STATE_AUTH_REQUIRED':
            return { state: 'TASK_STATE_FAILED', reason: 'needs-auth', cancel: true };
        default:
            return null;
    }
}

/** Parse one wire task (`{ task: {...} }` or a bare task) into the transport's projection. */
export function parseClientTask(raw: unknown): A2aClientTask {
    const envelope = raw as { task?: unknown } | null;
    const task = (envelope?.task ?? raw ?? {}) as {
        id?: unknown;
        contextId?: unknown;
        status?: { state?: unknown; message?: { parts?: unknown } };
        artifacts?: Array<{ parts?: unknown }>;
        metadata?: { remoteBranch?: unknown };
    };
    if (typeof task.id !== 'string' || typeof task.contextId !== 'string' || typeof task.status?.state !== 'string') {
        throw new Error('A2A task payload has an unknown shape');
    }
    return {
        id: task.id,
        contextId: task.contextId,
        state: task.status.state,
        ...(task.status.message !== undefined
            ? { statusMessage: textParts(task.status.message.parts).join('\n') }
            : {}),
        artifactText: (task.artifacts ?? []).flatMap((artifact) => textParts(artifact.parts)).join('\n'),
        ...dataArtifactsOf(task.artifacts),
        ...(typeof task.metadata?.remoteBranch === 'string' ? { remoteBranch: task.metadata.remoteBranch } : {}),
    };
}

/** Typed data parts of a remote task, as `{ dataArtifacts }` or `{}` when there are none. */
function dataArtifactsOf(artifacts: unknown): {
    dataArtifacts?: Array<{ artifactId: string; data: Record<string, unknown> }>;
} {
    if (!Array.isArray(artifacts)) return {};
    const found: Array<{ artifactId: string; data: Record<string, unknown> }> = [];
    for (const artifact of artifacts) {
        const entry = artifact as { artifactId?: unknown; parts?: unknown };
        if (typeof entry.artifactId !== 'string' || !Array.isArray(entry.parts)) continue;
        for (const part of entry.parts) {
            const candidate = part as { data?: unknown };
            if (candidate.data !== null && typeof candidate.data === 'object' && !Array.isArray(candidate.data)) {
                found.push({ artifactId: entry.artifactId, data: candidate.data as Record<string, unknown> });
            }
        }
    }
    return found.length === 0 ? {} : { dataArtifacts: found };
}

function writerArtifactRefs(
    task: A2aClientTask,
): Array<{ kind: string; receipt: NonNullable<ReturnType<typeof remoteWriterReceipt>> }> {
    if (task.state !== 'TASK_STATE_COMPLETED') return [];
    const parts = task.dataArtifacts?.filter((part) => part.artifactId === REMOTE_WRITER_ARTIFACT);
    const receipt = parts?.length === 1 ? remoteWriterReceipt(parts[0]?.data) : undefined;
    return receipt === undefined ? [] : [{ kind: REMOTE_WRITER_ARTIFACT, receipt }];
}

function textParts(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((part) =>
        part !== null && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
            ? [(part as { text: string }).text]
            : [],
    );
}

function errorText(error: unknown, secret?: string): string {
    const raw = error instanceof Error ? error.message : String(error);
    return secret !== undefined && secret !== '' ? raw.split(secret).join('[redacted]') : raw;
}

function digestAnswer(answer: string): string {
    return createHash('sha256').update(answer, 'utf8').digest('hex');
}

/** The bounded part of a call's options, without the caller's own fields (1555 R9). */
function budgetOf(budget: A2aCallBudget): A2aCallBudget {
    return {
        ...(budget.signal === undefined ? {} : { signal: budget.signal }),
        ...(budget.timeoutMs === undefined ? {} : { timeoutMs: budget.timeoutMs }),
    };
}

/**
 * One dispatch outcome for a not-started send: nothing reached the member, so another member may be
 * chosen (ADR-126 A4). No task is attached — there is nothing durable to read.
 */
function notStartedTurn(messageId: string, reason: string): A2aTurnOutcome {
    return { ...notStarted(reason), messageId };
}

/** One dispatch outcome for a wait that ended without terminal evidence. */
function unknownTurn(
    messageId: string,
    metadata: { runId?: string; remoteTaskId?: string; reason?: string },
): A2aTurnOutcome {
    const base = outcomeUnknown('TASK_STATE_UNSPECIFIED', {
        ...(metadata.runId === undefined ? {} : { runId: metadata.runId }),
        ...(metadata.reason === undefined ? {} : { reason: metadata.reason }),
    });
    return {
        ...base,
        messageId,
        ...(metadata.remoteTaskId === undefined ? {} : { remoteTaskId: metadata.remoteTaskId }),
    };
}

/** Outcome vocabulary for one outbound A2A request (task 1667 R2). */
export type A2aRequestOutcome = 'success' | 'failed' | 'refused' | 'cancelled' | 'unknown';

/** Normalized outbound operation token (paths never leak into telemetry). */
export type A2aRequestOperation = 'card' | 'send' | 'get' | 'cancel' | 'subscribe';

/** Optional structural events sink for outbound A2A telemetry; best-effort, never protocol-fatal. */
export interface A2aEventSink {
    emit(name: string, payload: Record<string, unknown>): unknown;
}

/** Bounded safe member label: member ids/instanceIds only, never a URL or free text. */
function safeMemberLabel(value: string | undefined): string | undefined {
    return value !== undefined && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) ? value : undefined;
}

function outcomeForStatus(status: number): A2aRequestOutcome {
    if (status >= 200 && status < 300) return 'success';
    if (status === 401 || status === 403) return 'refused';
    return 'failed';
}

/** Why an outbound A2A request failed when no HTTP error status explains it (1681 R6). */
type A2aFailureReason = 'credential' | 'unreachable' | 'timeout' | 'invalid_response';

/**
 * The A2A v1.0 HTTP+JSON client (G82 1546). It speaks the protocol directly with Bun's `fetch`, so
 * no external `a2a` binary is required: card discovery, `message:send`, `tasks/<id>` and
 * `tasks/<id>:cancel` are plain HTTP calls against the member's Agent Card base URL.
 *
 * Auth is per request and never at rest (R3): an `authEnv` variable or a `tokenCommand` argv (run
 * without a shell) yields a bearer token that lives only in memory, is cached for a short TTL, is
 * refreshed once on 401, and is redacted from every error string this class produces.
 */
export class A2aHttpClient implements A2aClient {
    private readonly process: ProcessExecutor;
    private readonly env: Record<string, string | undefined>;
    private readonly fetchImpl: typeof fetch;
    private readonly now: () => number;
    private readonly events: A2aEventSink | undefined;
    private readonly cache = new Map<string, { token: string; expiresAt: number }>();

    constructor(
        options: {
            env?: Record<string, string | undefined>;
            process?: ProcessExecutor;
            fetch?: typeof fetch;
            now?: () => number;
            events?: A2aEventSink;
        } = {},
    ) {
        this.process = options.process ?? new NodeProcessExecutor();
        this.env = options.env ?? getEnvVars();
        this.fetchImpl = options.fetch ?? fetch;
        this.now = options.now ?? (() => Date.now());
        this.events = options.events;
    }

    /**
     * 1667 R2: record one logical outbound operation. Best-effort — a throwing or absent sink never
     * changes the protocol outcome; the payload stays structural (no URL, token, path or body).
     */
    private async recordRequest(
        operation: A2aRequestOperation,
        member: A2aMemberRef,
        startedAt: number,
        outcome: A2aRequestOutcome,
        statusCode: number | undefined,
        reason?: A2aFailureReason,
    ): Promise<void> {
        if (this.events === undefined) return;
        const label = safeMemberLabel(member.instanceId);
        try {
            await this.events.emit('a2a.request.completed', {
                direction: 'outbound',
                operation,
                outcome,
                durationMs: Math.round(this.now() - startedAt),
                ...(label === undefined ? {} : { member: label }),
                ...(statusCode === undefined ? {} : { statusCode }),
                ...(reason === undefined ? {} : { reason }),
            });
        } catch {
            /* best-effort: observability must never change the protocol outcome (1667 R2). */
        }
    }

    /**
     * The bearer token for one member, or undefined when the member declares no auth. The resolved
     * secret is cached per (member, credential identity) for {@link TOKEN_TTL_MS}; `refresh` drops
     * the cached value so a 401 can re-mint it once (R3).
     */
    async token(
        member: A2aMemberRef,
        options: { refresh?: boolean } & A2aCallBudget = {},
    ): Promise<string | undefined> {
        const command = member.tokenCommand;
        if (command === undefined) {
            if (member.authEnv === undefined) return undefined;
            const value = this.env[member.authEnv];
            if (value === undefined || value === '') {
                throw new Error(`member "${member.instanceId}" auth environment variable "${member.authEnv}" is unset`);
            }
            return value;
        }
        const cacheKey = `${member.instanceId}:${command.join('\u0000')}`;
        if (options.refresh !== true) {
            const cached = this.cache.get(cacheKey);
            if (cached !== undefined && cached.expiresAt > this.now()) return cached.token;
        }
        // 1555 R9: a credential helper is part of the dispatch, not outside it — its own timeout can
        // never exceed the budget that is left.
        const budgetMs = Math.min(TOKEN_COMMAND_TIMEOUT_MS, options.timeoutMs ?? TOKEN_COMMAND_TIMEOUT_MS);
        if (budgetMs <= 0) {
            throw new Error(`member "${member.instanceId}" tokenCommand was not run: the dispatch budget is spent`);
        }
        let result: ProcessResult;
        try {
            result = await this.process.run({
                // No shell: the argv is executed exactly as declared (R3 — argv injection is impossible).
                command: command[0] as string,
                args: command.slice(1),
                cwd: process.cwd(),
                timeout: budgetMs,
                ...(options.signal === undefined ? {} : { signal: options.signal }),
                maxOutput: 64 * 1024,
                rejectOnError: false,
                forceBuffered: true,
            });
        } catch (error) {
            throw new Error(
                `member "${member.instanceId}" tokenCommand could not run: ${command[0] ?? '(empty)'} (${errorText(error)})`,
            );
        }
        const token = result.stdout.trim();
        if (result.exitCode !== 0 || token === '') {
            // The command's own output may contain the credential; never echo it (R3).
            throw new Error(`member "${member.instanceId}" tokenCommand produced no token (exit ${result.exitCode})`);
        }
        this.cache.set(cacheKey, { token, expiresAt: this.now() + TOKEN_TTL_MS });
        return token;
    }

    /** Base URL of a member's Agent Card; a URL with a path keeps its path prefix. */
    private baseUrl(member: A2aMemberRef): string {
        const ref = this.cardRef(member).trim();
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(ref) ? ref : `http://${ref}`;
        return withScheme.replace(/\/+$/, '').replace(/\/\.well-known\/agent-card\.json$/, '');
    }

    private cardRef(member: A2aMemberRef): string {
        if (member.a2a === undefined || member.a2a === '') {
            throw new Error(`member "${member.instanceId}" has no a2a Agent Card declaration`);
        }
        return member.a2a;
    }

    private async request<T>(
        operation: A2aRequestOperation,
        member: A2aMemberRef,
        path: string,
        init: {
            method: 'GET' | 'POST';
            body?: unknown;
            authenticated?: boolean;
            signal?: AbortSignal;
            timeoutMs?: number;
        } = { method: 'GET' },
        parse: (raw: unknown) => T = (raw) => raw as T,
    ): Promise<T> {
        // Resolved before the measured call: a member with no address is a local lookup, not a request (1681 R6).
        const url = `${this.baseUrl(member)}${path}`;
        const localController =
            init.signal === undefined && init.timeoutMs !== undefined && Number.isFinite(init.timeoutMs)
                ? new AbortController()
                : undefined;
        const signal = init.signal ?? localController?.signal;
        const startedAt = this.now();
        const deadline =
            init.timeoutMs === undefined || !Number.isFinite(init.timeoutMs)
                ? Number.POSITIVE_INFINITY
                : startedAt + Math.max(0, init.timeoutMs);
        const remaining = (): A2aCallBudget => ({
            ...(signal === undefined ? {} : { signal }),
            ...(deadline === Number.POSITIVE_INFINITY ? {} : { timeoutMs: Math.max(0, deadline - this.now()) }),
        });
        const timer =
            localController === undefined || deadline === Number.POSITIVE_INFINITY
                ? undefined
                : setTimeout(() => localController.abort(), Math.max(0, deadline - this.now()));
        let statusCode: number | undefined;
        let outcome: A2aRequestOutcome = 'failed';
        let reason: A2aFailureReason | undefined;
        try {
            const send = async (token: string | undefined): Promise<Response> => {
                reason = 'unreachable';
                // G93 1710 R2: an imported member is reached through the LOCAL gateway with the
                // machine-local loopback credential and never with a peer token; a declared member
                // keeps its own credential only (loopback helper returns null for any non-loopback URL).
                const authorization =
                    token !== undefined
                        ? `Bearer ${token}`
                        : member.imported === undefined
                          ? null
                          : loopbackAuthorization(url, { env: this.env });
                return await this.fetchImpl(url, {
                    method: init.method,
                    headers: {
                        accept: 'application/json',
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                        ...(authorization === null ? {} : { authorization }),
                    },
                    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
                    // 1555 R9: a silent response body is aborted by the same signal that bounds the call.
                    ...(signal === undefined ? {} : { signal }),
                });
            };
            // Card discovery is public (ADR-148 §3.5): no credential is minted for it.
            let token: string | undefined;
            let response: Response;
            reason = 'credential';
            try {
                token = init.authenticated === false ? undefined : await this.token(member, remaining());
                response = await send(token);
                if (response.status === 401 && token !== undefined && member.tokenCommand !== undefined) {
                    // One refresh per request: an OIDC token can expire mid-turn (R3). The refresh
                    // belongs to this logical call and emits no separate telemetry (1667 R2).
                    reason = 'credential';
                    token = await this.token(member, { ...remaining(), refresh: true });
                    response = await send(token);
                }
            } catch (error) {
                outcome = signal?.aborted === true ? 'cancelled' : 'failed';
                throw new Error(
                    `A2A ${init.method} ${path} to "${member.instanceId}" failed: ${errorText(error, token)}`,
                );
            }
            statusCode = response.status;
            // A non-2xx status is its own reason; readers derive `http_<status>` from it.
            reason = response.ok ? 'invalid_response' : undefined;
            if (!response.ok) {
                const body = await response.text().catch(() => '');
                const rawMessage = errorEnvelopeMessage(body);
                const message = rawMessage === undefined ? undefined : errorText(rawMessage, token);
                outcome = outcomeForStatus(response.status);
                const refused = new Error(
                    `A2A ${init.method} ${path} to "${member.instanceId}" answered ${response.status}${
                        message === undefined ? '' : `: ${message}`
                    }`,
                ) as Error & { a2aStatus?: number };
                // 1710 R4: an answered refusal is definite (nothing accepted the work), unlike a lost
                // response, so the transport can tell the two apart.
                refused.a2aStatus = response.status;
                throw refused;
            }
            let raw: unknown;
            try {
                raw = await response.json();
            } catch {
                outcome = signal?.aborted === true ? 'cancelled' : 'failed';
                throw new Error(`A2A ${init.method} ${path} to "${member.instanceId}" returned a non-JSON body`);
            }
            // 1667 R2: parsing and validation run inside the measured call, so a malformed body is
            // a failed request, not a silent success.
            const parsed = parse(raw);
            outcome = 'success';
            return parsed;
        } catch (error) {
            if (outcome !== 'success' && statusCode !== undefined && statusCode >= 200 && statusCode < 300) {
                outcome = signal?.aborted === true ? 'cancelled' : 'failed';
            }
            throw error;
        } finally {
            if (timer !== undefined) clearTimeout(timer);
            if (outcome === 'success') reason = undefined;
            if (outcome === 'cancelled') reason = localController?.signal.aborted === true ? 'timeout' : undefined;
            await this.recordRequest(operation, member, startedAt, outcome, statusCode, reason);
        }
    }

    async card(member: A2aMemberRef, budget: A2aCallBudget = {}): Promise<A2aCard> {
        return await this.request(
            'card',
            member,
            '/.well-known/agent-card.json',
            {
                method: 'GET',
                authenticated: false,
                ...budget,
            },
            (raw): A2aCard => {
                const body = raw as {
                    supportedInterfaces?: Array<{ protocolVersion?: unknown }>;
                    protocolVersion?: unknown;
                    capabilities?: {
                        extensions?: Array<{ uri?: unknown; description?: unknown }>;
                        streaming?: unknown;
                    };
                    skills?: unknown;
                };
                const protocolVersion =
                    body.supportedInterfaces?.find((entry) => typeof entry.protocolVersion === 'string')
                        ?.protocolVersion ??
                    (typeof body.protocolVersion === 'string' ? body.protocolVersion : undefined);
                if (typeof protocolVersion !== 'string') {
                    throw new Error('A2A card returned no supported protocol version');
                }
                const extensions = (body.capabilities?.extensions ?? []).flatMap((extension) =>
                    typeof extension.uri === 'string'
                        ? [
                              {
                                  uri: extension.uri,
                                  ...(typeof extension.description === 'string'
                                      ? { description: extension.description }
                                      : {}),
                              },
                          ]
                        : [],
                );
                const rawSkills = Array.isArray(body.skills) ? body.skills : [];
                const skills = rawSkills.flatMap((skill: unknown) => {
                    if (skill === null || typeof skill !== 'object') return [];
                    const entry = skill as { id?: unknown; tags?: unknown };
                    const tags = Array.isArray(entry.tags)
                        ? entry.tags.filter((tag): tag is string => typeof tag === 'string' && tag !== '')
                        : [];
                    return [
                        {
                            ...(typeof entry.id === 'string' && entry.id !== '' ? { id: entry.id } : {}),
                            ...(tags.length === 0 ? {} : { tags }),
                        },
                    ];
                });
                return {
                    protocolVersion,
                    capabilities: {
                        extensions,
                        ...(body.capabilities?.streaming === true ? { streaming: true } : {}),
                    },
                    ...(skills.length === 0 ? {} : { skills }),
                };
            },
        );
    }

    async send(
        member: A2aMemberRef,
        text: string,
        messageId: string,
        options: { taskId?: string; contextId?: string; op?: SpurOp } & A2aCallBudget = {},
    ): Promise<{ taskId: string; contextId: string }> {
        return await this.request(
            'send',
            member,
            '/message:send',
            {
                method: 'POST',
                ...budgetOf(options),
                body: {
                    message: {
                        messageId,
                        role: 'user',
                        // 1580 R4: the typed op rides beside the rendered text, so a peer that reads
                        // parts executes the same row and a peer that reads text still shows the work.
                        parts: [
                            { text },
                            ...(options.op === undefined
                                ? []
                                : [
                                      {
                                          data: options.op as unknown as Record<string, unknown>,
                                          mediaType: SPUR_OP_MEDIA_TYPE,
                                      },
                                  ]),
                        ],
                        // A resume continues the SAME conversation the member asked its question in.
                        ...(options.contextId === undefined ? {} : { contextId: options.contextId }),
                        ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
                    },
                    configuration: { returnImmediately: true },
                },
            },
            (raw): { taskId: string; contextId: string } => {
                const body = raw as { task?: { id?: unknown; contextId?: unknown } };
                if (typeof body.task?.id !== 'string' || typeof body.task.contextId !== 'string') {
                    throw new Error('A2A message:send returned no task id/context id');
                }
                return { taskId: body.task.id, contextId: body.task.contextId };
            },
        );
    }

    async get(member: A2aMemberRef, taskId: string, budget: A2aCallBudget = {}): Promise<A2aClientTask> {
        return await this.request(
            'get',
            member,
            `/tasks/${encodeURIComponent(taskId)}`,
            { method: 'GET', ...budget },
            parseClientTask,
        );
    }

    /**
     * Server-Sent-Event status stream (G82 1547 R2). Each `data:` frame carries the task; `[DONE]`
     * or the connection closing ends the stream. Anything the transport cannot read is thrown so the
     * caller falls back to polling — a stream is an optimisation, never the only way to observe work.
     */
    async *subscribe(member: A2aMemberRef, taskId: string, signal?: AbortSignal): AsyncGenerator<A2aClientTask> {
        const base = this.baseUrl(member);
        const startedAt = this.now();
        let token: string | undefined;
        let response: Response;
        let reason: A2aFailureReason = 'credential';
        try {
            token = await this.token(member, signal === undefined ? {} : { signal });
            reason = 'unreachable';
            response = await this.fetchImpl(`${base}/tasks/${encodeURIComponent(taskId)}:subscribe`, {
                method: 'POST',
                headers: {
                    accept: 'text/event-stream',
                    'content-type': 'application/json',
                    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
                },
                body: JSON.stringify({}),
                ...(signal === undefined ? {} : { signal }),
            });
        } catch (error) {
            await this.recordRequest(
                'subscribe',
                member,
                startedAt,
                signal?.aborted === true ? 'cancelled' : 'failed',
                undefined,
                signal?.aborted === true ? undefined : reason,
            );
            throw error;
        }
        if (!response.ok || response.body === null) {
            await this.recordRequest(
                'subscribe',
                member,
                startedAt,
                response.ok ? 'failed' : outcomeForStatus(response.status),
                response.status,
                response.ok ? 'invalid_response' : undefined,
            );
            throw new Error(`A2A subscribe to "${member.instanceId}" answered ${response.status}`);
        }
        // 1667 R2: connection establishment only — frames and later task outcomes emit nothing.
        await this.recordRequest('subscribe', member, startedAt, 'success', response.status);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        // 1555 R9: aborting the call must release the PENDING read, not wait for the next chunk — a
        // silent stream that is merely signalled keeps `reader.read()` parked forever.
        const cancelRead = (): void => {
            void reader.cancel().catch(() => undefined);
        };
        signal?.addEventListener('abort', cancelRead, { once: true });
        try {
            for (;;) {
                const chunk = await reader.read();
                if (chunk.done) return;
                // Normalize CRLF line endings on the accumulated buffer so even a `\r` | `\n` split across chunks frames cleanly.
                buffer = (buffer + decoder.decode(chunk.value, { stream: true })).replaceAll('\r\n', '\n');
                let boundary = buffer.indexOf('\n\n');
                while (boundary !== -1) {
                    const frame = buffer.slice(0, boundary);
                    buffer = buffer.slice(boundary + 2);
                    const payload = frame
                        .split('\n')
                        .filter((line) => line.startsWith('data:'))
                        .map((line) => line.slice(5).trim())
                        .join('\n');
                    if (payload === '[DONE]') return;
                    if (payload !== '') yield parseClientTask(JSON.parse(payload) as unknown);
                    boundary = buffer.indexOf('\n\n');
                }
            }
        } finally {
            signal?.removeEventListener('abort', cancelRead);
            await reader.cancel().catch(() => undefined);
        }
    }

    async cancel(member: A2aMemberRef, taskId: string, budget: A2aCallBudget = {}): Promise<void> {
        await this.request(
            'cancel',
            member,
            `/tasks/${encodeURIComponent(taskId)}:cancel`,
            {
                method: 'POST',
                body: {},
                ...budget,
            },
            () => undefined,
        );
    }
}

/** How long a card's advertised skills stay cached for member resolution (G82 1547 R3). */
export const CARD_SKILL_TTL_MS = 5 * 60 * 1000;

/** Credential cache TTL: short enough that a rotated OIDC token is picked up, long enough to matter. */
export const TOKEN_TTL_MS = 5 * 60 * 1000;

/** A `tokenCommand` gets one bounded chance; a hung helper must not stall a dispatch. */
export const TOKEN_COMMAND_TIMEOUT_MS = 10_000;

/**
 * 1555 R9: a subscription's own cancellable budget — min(this, remaining dispatch budget). A stream
 * that stays silent past it aborts alone and the turn continues polling within its original budget.
 */
export const SUBSCRIBE_BUDGET_MS = 5_000;

/** The `google.rpc.ErrorInfo` message in an A2A error body, when one is present. */
function errorEnvelopeMessage(body: string): string | undefined {
    if (body.trim() === '') return undefined;
    try {
        const parsed = JSON.parse(body) as { error?: { message?: unknown; status?: unknown } };
        if (typeof parsed.error?.message === 'string' && parsed.error.message !== '') return parsed.error.message;
        if (typeof parsed.error?.status === 'string') return parsed.error.status;
        return undefined;
    } catch {
        return undefined;
    }
}

/** Injected seams for the member turn driver. */
export interface A2aMemberTransportDeps {
    cwd: string;
    getDb(): Promise<DbAdapter>;
    env?: Record<string, string | undefined>;
    client?: A2aClient;
    /** Process seam for `tokenCommand` (never a shell). */
    process?: ProcessExecutor;
    fs?: FileSystem;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollIntervalMs?: number;
    /**
     * Resolve a member's card reference per invocation (1395 R2). Injected by the composition root,
     * which owns the project registry and the gateway port; absent means "use the declared `a2a`".
     */
    cardRefs?: (member: A2aMemberRef) => Promise<string>;
    /** The declared members by instance id, so a receipt can be refreshed from its `spec_id` (1396). */
    members?: () => Promise<ResolvedFleetMember[]>;
    /** 1667 R2: optional durable events sink for outbound A2A request telemetry (best-effort). */
    events?: A2aEventSink;
}

/** Options for an in-process dispatch from `spur agent run` or a workflow stage. */
export interface A2aDispatchOptions {
    /** The one dispatch plane: the request is written through `A2aTaskService.send`. */
    tasks: Pick<import('./a2a-task-service').A2aTaskService, 'send'>;
    fromId: string;
    requestKey?: string;
    taskId?: string;
    parentRunId?: string;
    timeoutMs?: number;
    work?: A2aWorkShape;
}

/**
 * A2A is a member turn driver under the keyed inbox, never a fourth dispatch surface (ADR-148).
 * The durable request is the inbox row; remote identity is on coordination_runs before polling.
 */
export class A2aMemberTransport {
    private readonly client: A2aClient;
    private readonly fs: FileSystem;
    private readonly env: Record<string, string | undefined>;
    private readonly now: () => number;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly pollIntervalMs: number;
    /** Single per-member TTL cache for fetched Agent Cards (shared by streaming/skills/fencing checks). */
    private readonly cardCache = new Map<string, { card: A2aCard; expiresAt: number }>();

    constructor(private readonly deps: A2aMemberTransportDeps) {
        // Native HTTP+JSON by default: no external binary is required (G82 1546).
        this.client =
            deps.client ??
            new A2aHttpClient({
                env: deps.env ?? getEnvVars(),
                ...(deps.process !== undefined ? { process: deps.process } : {}),
                ...(deps.events !== undefined ? { events: deps.events } : {}),
            });
        this.fs = deps.fs ?? createNodeFileSystem(deps.cwd);
        this.env = deps.env ?? getEnvVars();
        this.now = deps.now ?? (() => Date.now());
        this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
        this.pollIntervalMs = deps.pollIntervalMs ?? 2_000;
    }

    /**
     * The member view the A2A CLI runs against (1395 R2). A project-addressed member has no literal
     * card, so its URL is resolved here — once per turn, never cached — and handed on exactly as a
     * declared `a2a` value would be. Every failure propagates as the turn's `failed` receipt.
     */
    private async withCardRef(member: ResolvedFleetMember): Promise<ResolvedFleetMember> {
        if (this.deps.cardRefs === undefined || member.a2a !== undefined) {
            return member;
        }
        if (member.project === undefined && member.imported === undefined) {
            return member;
        }
        return { ...member, a2a: await this.deps.cardRefs(member) };
    }

    /**
     * Refresh one delegated receipt (1396 R1): read the remote task once and apply the §4.2 mapping.
     *
     * Read-on-demand instead of a poller, and never a send — a row that already carries a remote task
     * id must never re-deliver. A terminal row costs no network call, and a failure keeps the last
     * known receipt so the row still renders (R3).
     */
    async refresh(runId: string): Promise<A2aRefreshResult> {
        const runs = new CoordinationRunDao(await this.deps.getDb());
        const row = await runs.getByRunId(runId);
        if (row === null) return { runId, status: 'outcome-unknown', refreshError: `no coordination run "${runId}"` };
        const base: A2aRefreshResult = {
            runId,
            status: row.status === 'exited' ? 'completed' : row.status === 'errored' ? 'failed' : 'outcome-unknown',
            member: row.spec_id,
            ...(row.remote_task_id !== null ? { remoteTaskId: row.remote_task_id } : {}),
            ...(row.remote_context_id !== null ? { remoteContextId: row.remote_context_id } : {}),
            ...(remoteBranchOf(row.artifact_refs_json) !== undefined
                ? { remoteBranch: remoteBranchOf(row.artifact_refs_json) as string }
                : {}),
        };
        // Terminal rows and rows that never reached the remote are already final: no network call.
        if (row.status !== 'running' || row.remote_task_id === null || row.remote_task_id === undefined) {
            return base;
        }

        const member = (await this.deps.members?.())?.find((candidate) => candidate.instanceId === row.spec_id);
        if (member === undefined) {
            return { ...base, refreshError: `member "${row.spec_id}" is no longer declared — cannot refresh` };
        }
        const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
        if (member.authEnv !== undefined && (secret === undefined || secret === '')) {
            return {
                ...base,
                refreshError: `auth environment variable "${member.authEnv}" is unset — cannot refresh`,
            };
        }
        const remoteTaskId = row.remote_task_id;
        try {
            const target = await this.withCardRef(member);
            const messageId = messageIdsOf(row.message_ids_json)[0];
            const message =
                messageId === undefined ? null : await new InboxService({ getDb: this.deps.getDb }).get(messageId);
            const writer = parseStoredSpurOp(message?.op ?? null)?.payload?.vars;
            const gtd = writer?.gtdWriterBase !== undefined;
            if (gtd && (await remoteWriterBinding(this.deps.cwd, member)) !== writer.gtdWriterBinding) {
                return { ...base, refreshError: 'GTD writer no longer matches its authenticated Git binding' };
            }
            const task = await this.client.get(target, remoteTaskId, gtd ? { timeoutMs: 5000 } : undefined);
            if (gtd && (task.id !== remoteTaskId || task.contextId !== row.remote_context_id)) {
                throw new Error('GTD writer response does not match the accepted A2A task and context');
            }
            const mapped = terminalOf(task);
            if (mapped === null || (gtd && mapped.state === 'TASK_STATE_INPUT_REQUIRED')) {
                return { ...base, remoteState: task.state };
            }
            const refs = JSON.stringify([
                {
                    kind: 'result',
                    path: this.fs.resolve('.spur/run', runId, 'a2a-result.md'),
                    mediaType: 'text/markdown',
                    ...(mapped.remoteBranch !== undefined ? { remoteBranch: mapped.remoteBranch } : {}),
                },
                ...(gtd ? writerArtifactRefs(task) : []),
            ]);
            await this.fs.writeFile(this.fs.resolve('.spur/run', runId, 'a2a-result.md'), mapped.output ?? '');
            await runs.updateExit(
                runId,
                mapped.state === 'TASK_STATE_COMPLETED' ? 'exited' : 'errored',
                new Date(this.now()).toISOString(),
                refs,
                {
                    messageIds: messageIdsOf(row.message_ids_json),
                    ...(row.task_id === null ? {} : { taskId: row.task_id }),
                    outcome: mapped.state === 'TASK_STATE_COMPLETED' ? 'run-exit-only' : 'errored',
                },
                gtd,
            );
            return {
                ...base,
                status: mapped.state === 'TASK_STATE_COMPLETED' ? 'completed' : 'failed',
                remoteState: task.state,
                ...(mapped.remoteBranch !== undefined ? { remoteBranch: mapped.remoteBranch } : {}),
                ...(mapped.reason !== undefined ? { reason: mapped.reason } : {}),
            };
        } catch (error) {
            return { ...base, refreshError: errorText(error, secret) };
        }
    }

    /**
     * Persist a paused turn's handle under `<runDir>/<runId>/input-required.json` (G82 1547 R4) so the
     * resumed stage answers the same conversation instead of re-dispatching the prompt.
     */
    private async persistInputRequired(
        runId: string,
        handle: { prompt: string; contextId: string; taskId: string },
        memberId: string,
    ): Promise<void> {
        try {
            const path = this.inputRequiredPath(runId);
            // 1555 R7: the round is what makes a replayed answer idempotent WITHOUT swallowing a
            // second, different answer to the same conversation — the key is per round, not per task.
            await this.fs.writeFile(
                path,
                `${JSON.stringify({ ...handle, memberId, round: await this.nextAnswerRound(runId, handle.taskId) }, null, 2)}\n`,
            );
        } catch {
            // A missing run dir must not fail the turn: the outcome still carries the handle.
        }
    }

    /**
     * The answer round a handle is written under (1555 R7).
     *
     * A member may ask twice in the same conversation: the first answer settles round 1, and the next
     * question must be answerable without the previous answer's key suppressing it. The previous
     * handle's round is the only persisted evidence, so a new question continues the sequence; a
     * missing or unreadable handle starts at 1.
     */
    private async nextAnswerRound(runId: string, taskId: string): Promise<number> {
        const previous = await this.inputRequired(runId);
        if (previous === null || previous.taskId !== taskId) return 1;
        return Math.max(1, previous.round) + 1;
    }

    /** The paused-turn handle path for one run. */
    private inputRequiredPath(runId: string): string {
        return this.fs.resolve('.spur/run', runId, 'input-required.json');
    }

    /** The durable answer identity for one task round (1555 R7 accepted uncertainty). */
    private answerRoundPath(runId: string, round: number): string {
        if (runId === '' || runId === '.' || runId === '..' || /[\\/]/.test(runId)) {
            throw new Error(`invalid A2A continuation run id "${runId}"`);
        }
        if (!Number.isInteger(round) || round < 1) throw new Error(`invalid A2A answer round ${round}`);
        return this.fs.resolve('.spur/run', runId, `a2a-answer-round-${round}.json`);
    }

    private async readAnswerRound(
        runId: string,
        taskId: string,
        round: number,
    ): Promise<A2aAnswerRoundEvidence | null> {
        try {
            const raw = await this.fs.readFile(this.answerRoundPath(runId, round));
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            if (
                parsed.taskId !== taskId ||
                typeof parsed.contextId !== 'string' ||
                parsed.round !== round ||
                typeof parsed.answerDigest !== 'string' ||
                !/^[a-f0-9]{64}$/.test(parsed.answerDigest)
            ) {
                return null;
            }
            return {
                taskId,
                contextId: parsed.contextId,
                round,
                answerDigest: parsed.answerDigest,
                ...(typeof parsed.answerMessageId === 'string' ? { answerMessageId: parsed.answerMessageId } : {}),
            };
        } catch {
            return null;
        }
    }

    private async writeAnswerRound(
        runId: string,
        taskId: string,
        contextId: string,
        round: number,
        answerDigest: string,
        answerMessageId?: string,
    ): Promise<void> {
        const path = this.answerRoundPath(runId, round);
        await this.fs.writeFile(
            path,
            `${JSON.stringify(
                {
                    schema: 'spur.a2a-answer-round/v1',
                    taskId,
                    contextId,
                    round,
                    answerDigest,
                    ...(answerMessageId === undefined ? {} : { answerMessageId }),
                    recordedAt: new Date(this.now()).toISOString(),
                },
                null,
                2,
            )}\n`,
        );
    }

    /** Read a paused turn's handle, or null when this run has none. */
    async inputRequired(runId: string): Promise<{
        prompt: string;
        contextId: string;
        taskId: string;
        memberId: string;
        round: number;
        runId: string;
    } | null> {
        try {
            const raw = await this.fs.readFile(this.inputRequiredPath(runId));
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            if (
                typeof parsed.taskId !== 'string' ||
                typeof parsed.contextId !== 'string' ||
                typeof parsed.memberId !== 'string'
            ) {
                return null;
            }
            return {
                prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
                contextId: parsed.contextId,
                taskId: parsed.taskId,
                memberId: parsed.memberId,
                round:
                    typeof parsed.round === 'number' && Number.isInteger(parsed.round) && parsed.round > 0
                        ? parsed.round
                        : 1,
                runId,
            };
        } catch {
            return null;
        }
    }

    /** Drop a paused-turn handle once its task is answered (success or terminal failure). */
    async clearInputRequired(runId: string): Promise<void> {
        try {
            await this.fs.deleteFile(this.inputRequiredPath(runId));
        } catch {
            // Absent is the normal case.
        }
    }

    /**
     * Relay an operator answer into the paused conversation and wait for the terminal state
     * (G82 1547 R4). The member keeps its taskId; only the contextId is reused for the resume.
     *
     * 1555 R7 — before anything is sent or written, the paused task is re-read and must still be the
     * same conversation: an answer addressed to a wrong/terminal/unknown task, or one whose context
     * moved, never reaches the member. The answer key is per ROUND, so replaying the same answer
     * re-attaches to that round's request while a second question is still answerable.
     */
    async resumeInput(
        member: ResolvedFleetMember,
        handle: { taskId: string; contextId: string; round?: number; runId?: string; prompt?: string },
        answer: string,
        options: { timeoutMs?: number; answerMessageId?: string } = {},
    ): Promise<A2aTurnOutcome> {
        const target = await this.withCardRef(member);
        const round = handle.round ?? 1;
        const messageId = `${handle.taskId}:answer:${round}`;
        const answerDigest = digestAnswer(answer);
        const secret = this.secretOf(member);
        // 1555 R9: the resume wait is bounded by the same single deadline as a dispatch.
        const deadline = this.now() + (options.timeoutMs ?? 600_000);
        // 1555 R7: read the paused task first. A mismatch (unknown task, another conversation, an
        // already-terminal task) produces NO request and NO write — the answer would otherwise be
        // delivered into a conversation that is not the one that asked.
        let pausedContext: string;
        try {
            const current = await this.withinBudget(deadline, (budget) =>
                this.client.get(target, handle.taskId, budget),
            );
            const evidence =
                handle.runId === undefined ? null : await this.readAnswerRound(handle.runId, handle.taskId, round);
            if (evidence !== null && evidence.answerDigest !== answerDigest) {
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" already has a different answer recorded for task ${handle.taskId} round ${round}; the new answer was not sent`,
                    remoteTaskId: handle.taskId,
                });
            }
            if (current.contextId !== handle.contextId) {
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" task ${handle.taskId} belongs to another conversation (context ${current.contextId}, expected ${handle.contextId}); the answer was not sent`,
                    remoteTaskId: handle.taskId,
                });
            }
            if (current.state !== 'TASK_STATE_INPUT_REQUIRED') {
                // A POST can succeed while its response is lost.  The round marker is written before
                // that POST, so a rebuilt transport can safely re-attach to the terminal task for
                // the same answer.  Without matching durable evidence a terminal task is never
                // treated as permission to send a new answer.
                if (evidence !== null && evidence.answerDigest === answerDigest) {
                    const mapped = terminalOf(current);
                    if (mapped !== null && mapped.state !== 'TASK_STATE_INPUT_REQUIRED') {
                        return {
                            state: mapped.state,
                            messageId,
                            remoteTaskId: handle.taskId,
                            remoteContextId: current.contextId,
                            ...(mapped.output === undefined ? {} : { output: mapped.output }),
                            metadata: {
                                ...(mapped.remoteBranch === undefined ? {} : { remoteBranch: mapped.remoteBranch }),
                                ...(mapped.reason === undefined ? {} : { reason: mapped.reason }),
                            },
                        };
                    }
                }
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" task ${handle.taskId} is not waiting for input (state ${current.state}); the answer was not sent`,
                    remoteTaskId: handle.taskId,
                });
            }
            pausedContext = current.contextId;

            // If the original answer was accepted and the remote has already advanced to another
            // question, do not deliver the old round into that question again.  The status message
            // is the only protocol-level prompt identity available over A2A; when a peer omits it,
            // replaying the deterministic round key remains safe because the receiver's inbox
            // deduplicates the same key.
            if (
                evidence !== null &&
                evidence.answerDigest === answerDigest &&
                current.statusMessage !== undefined &&
                (handle.prompt ?? '') !== '' &&
                current.statusMessage !== handle.prompt
            ) {
                const inputRequired = {
                    prompt: current.statusMessage,
                    contextId: current.contextId,
                    taskId: handle.taskId,
                    runId: handle.runId ?? '',
                    round: round + 1,
                };
                if (handle.runId !== undefined) {
                    await this.persistInputRequired(handle.runId, inputRequired, member.instanceId);
                }
                return {
                    state: 'TASK_STATE_INPUT_REQUIRED',
                    messageId,
                    remoteTaskId: handle.taskId,
                    remoteContextId: current.contextId,
                    inputRequired,
                    metadata: { reason: inputRequired.prompt },
                };
            }
        } catch (error) {
            return unknownTurn(messageId, {
                reason: `member "${member.instanceId}" could not confirm ${handle.taskId} is waiting for input: ${errorText(error, secret)}`,
                remoteTaskId: handle.taskId,
            });
        }
        if (handle.runId !== undefined) {
            try {
                // Persist the round before sending.  A lost POST response is therefore an honest
                // accepted-uncertainty marker that a restarted transport can reconcile by GET;
                // the marker never authorizes a different answer body for this round.
                await this.writeAnswerRound(
                    handle.runId,
                    handle.taskId,
                    handle.contextId,
                    round,
                    answerDigest,
                    options.answerMessageId,
                );
            } catch (error) {
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" could not persist answer round ${round}: ${errorText(error, secret)}; the answer was not sent`,
                    remoteTaskId: handle.taskId,
                });
            }
        }
        try {
            await this.withinBudget(deadline, (budget) =>
                this.client.send(target, answer, messageId, {
                    taskId: handle.taskId,
                    contextId: pausedContext,
                    ...budget,
                }),
            );
        } catch (error) {
            return unknownTurn(messageId, {
                reason: `member "${member.instanceId}" could not resume ${handle.taskId}: ${errorText(error, secret)}`,
                remoteTaskId: handle.taskId,
            });
        }
        // The resume is a fresh message on the same conversation, so the wait is on the REMOTE task,
        // not on an inbox row: poll its state to terminal within the caller's budget.
        for (;;) {
            let mapped: ReturnType<typeof terminalOf> = null;
            let contextId = handle.contextId;
            try {
                const task = await this.withinBudget(deadline, (budget) =>
                    this.client.get(target, handle.taskId, budget),
                );
                contextId = task.contextId;
                mapped = terminalOf(task);
            } catch (error) {
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" could not read ${handle.taskId} after the answer: ${errorText(error, secret)}`,
                    remoteTaskId: handle.taskId,
                });
            }
            if (mapped !== null) {
                if (mapped.state === 'TASK_STATE_INPUT_REQUIRED') {
                    const inputRequired = {
                        prompt: mapped.reason ?? 'the member needs input',
                        contextId,
                        taskId: handle.taskId,
                        runId: handle.runId ?? '',
                        round: round + 1,
                    };
                    if (handle.runId !== undefined) {
                        await this.persistInputRequired(handle.runId, inputRequired, member.instanceId);
                    }
                    return {
                        state: 'TASK_STATE_INPUT_REQUIRED',
                        messageId,
                        remoteTaskId: handle.taskId,
                        remoteContextId: contextId,
                        inputRequired,
                        metadata: { reason: inputRequired.prompt },
                    };
                }
                let reason = mapped.reason;
                if (mapped.cancel) {
                    try {
                        await this.withinBudget(deadline, (budget) =>
                            this.client.cancel(target, handle.taskId, budget),
                        );
                    } catch (error) {
                        reason = `${reason ?? 'interrupted'} (cancel failed: ${errorText(error, secret)})`;
                    }
                }
                if (handle.runId !== undefined) {
                    await this.clearInputRequired(handle.runId);
                }
                return {
                    state: mapped.state,
                    messageId,
                    remoteTaskId: handle.taskId,
                    remoteContextId: contextId,
                    ...(mapped.output === undefined ? {} : { output: mapped.output }),
                    metadata: {
                        ...(mapped.remoteBranch === undefined ? {} : { remoteBranch: mapped.remoteBranch }),
                        ...(reason === undefined ? {} : { reason }),
                    },
                };
            }
            if (this.now() >= deadline) break;
            await this.sleep(Math.min(this.pollIntervalMs, Math.max(0, deadline - this.now())));
        }
        return unknownTurn(messageId, {
            reason: 'the resumed task did not reach a terminal state within the wait budget',
            remoteTaskId: handle.taskId,
        });
    }

    /**
     * Resume one nested task and settle the receiver's original Inbox/coordination row.
     *
     * `resumeInput` owns the wire identity and deadline. This boundary owns the durable receiver
     * receipt because only it has the originating message id; keeping both operations here prevents
     * an HTTP continuation from returning a terminal task while its claimed Inbox row remains stuck.
     */
    async resumeInputForMessage(
        member: ResolvedFleetMember,
        messageId: string,
        handle: { taskId: string; contextId: string; round?: number; runId: string; prompt?: string },
        answer: string,
        options: { timeoutMs?: number; answerMessageId?: string } = {},
    ): Promise<A2aTurnOutcome> {
        const outcome = await this.resumeInput(member, handle, answer, options);
        if (outcome.state === 'TASK_STATE_INPUT_REQUIRED') return outcome;
        if (
            outcome.state !== 'TASK_STATE_COMPLETED' &&
            outcome.state !== 'TASK_STATE_FAILED' &&
            outcome.state !== 'TASK_STATE_CANCELED' &&
            outcome.state !== 'TASK_STATE_REJECTED'
        ) {
            // A deadline or transport error is not terminal evidence. Keep the receiver's
            // coordination row and input handle live so a later retry can re-attach safely.
            return { ...outcome, metadata: { ...outcome.metadata, runId: handle.runId } };
        }

        const db = await this.deps.getDb();
        const runs = new CoordinationRunDao(db);
        const row = await runs.getByRunId(handle.runId);
        if (row === null || row.status !== 'running' || !messageIdsOf(row.message_ids_json).includes(messageId)) {
            return { ...outcome, metadata: { ...outcome.metadata, runId: handle.runId } };
        }
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const message = await inbox.get(messageId);
        if (message === null) {
            throw new Error(`A2A continuation receiver message ${messageId} disappeared before settlement`);
        }
        const completed = outcome.state === 'TASK_STATE_COMPLETED';
        let artifactRefs = '[]';
        if (completed) {
            const outputPath = this.fs.resolve('.spur/run', handle.runId, 'a2a-result.md');
            await this.fs.writeFile(outputPath, outcome.output ?? '');
            artifactRefs = JSON.stringify([
                {
                    kind: 'result',
                    path: outputPath,
                    mediaType: 'text/markdown',
                    ...(outcome.metadata.remoteBranch === undefined
                        ? {}
                        : { remoteBranch: outcome.metadata.remoteBranch }),
                },
            ]);
        }
        await runs.updateExit(
            handle.runId,
            completed ? 'exited' : 'errored',
            new Date(this.now()).toISOString(),
            artifactRefs,
            {
                messageIds: [messageId],
                ...(message.taskId === null ? {} : { taskId: message.taskId }),
                outcome: completed ? 'run-exit-only' : 'errored',
            },
        );
        if (message.status === 'claimed') {
            await inbox.settle([{ id: message.id, attempts: message.attempts }], 'accepted');
        }
        if (completed) await inbox.reply(messageId, member.instanceId, outcome.output ?? '');
        await this.clearInputRequired(handle.runId);
        return { ...outcome, metadata: { ...outcome.metadata, runId: handle.runId } };
    }

    /**
     * Copy a completed remote task's data parts into `<runDir>/<parentRunId>/artifacts/` (G82 1547).
     * The file stem is the artifact id, sanitized to a single path segment; nothing here throws.
     */
    private async persistDataArtifacts(parentRunId: string, task: A2aClientTask): Promise<void> {
        for (const artifact of task.dataArtifacts ?? []) {
            const stem = artifact.artifactId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 96);
            if (stem === '') continue;
            try {
                const dir = this.fs.resolve('.spur/run', parentRunId, 'artifacts');
                await this.fs.writeFile(`${dir}/${stem}.json`, `${JSON.stringify(artifact.data, null, 2)}\n`);
            } catch {
                // A read-only or missing run dir must not fail a completed turn.
            }
        }
    }

    /** Read a completed run's artifact text (the warm-path counterpart of runMessage's output). */
    async outputForRun(runId: string): Promise<string | undefined> {
        const row = await new CoordinationRunDao(await this.deps.getDb()).getByRunId(runId);
        if (row === null) return undefined;
        try {
            const refs = JSON.parse(row.artifact_refs_json) as Array<{ kind?: unknown; path?: unknown }>;
            const resultPath = refs.find((ref) => ref.kind === 'result' && typeof ref.path === 'string')?.path;
            if (typeof resultPath !== 'string' || !(await this.fs.exists(resultPath))) return undefined;
            return await this.fs.readFile(resultPath);
        } catch {
            return undefined;
        }
    }

    /**
     * Run one client call inside the remaining dispatch budget (1555 R9).
     *
     * The deadline is ONE absolute instant for the whole turn: card, credential, send, poll and
     * cancel all draw from it, so a hung endpoint cannot extend the wait past it. The abort timer is
     * unref'd so a pending dispatch never keeps the process alive.
     */
    private async withinBudget<T>(deadline: number, call: (budget: A2aCallBudget) => Promise<T>): Promise<T> {
        const remaining = deadline - this.now();
        if (!Number.isFinite(remaining)) {
            return await call({});
        }
        if (remaining <= 0) throw new Error('the A2A dispatch budget is spent');
        // Clamp to signed 32-bit int ceiling so large deadlines never overflow setTimeout into 1ms.
        const timerMs = Math.min(remaining, 2_147_483_647);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timerMs);
        (timer as { unref?: () => void }).unref?.();
        try {
            return await call({ signal: controller.signal, timeoutMs: remaining });
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * A status stream with its OWN cancellable budget (1555 R9): min(5s, half the remaining budget). A silent or
     * malformed stream aborts alone — it is an optimisation, so it may never spend the turn's budget
     * nor license a resubscribe loop.
     */
    private async *subscription(target: A2aMemberRef, taskId: string, budgetMs: number): AsyncGenerator<A2aClientTask> {
        const subscribe = this.client.subscribe;
        if (subscribe === undefined || budgetMs <= 0) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), budgetMs);
        (timer as { unref?: () => void }).unref?.();
        try {
            yield* subscribe.call(this.client, target, taskId, controller.signal);
        } finally {
            clearTimeout(timer);
        }
    }

    /** Fetch and TTL-cache one member's Agent Card (shared by streaming, skills, and fencing checks). */
    private async cachedCard(member: ResolvedFleetMember, deadline?: number): Promise<A2aCard> {
        const cached = this.cardCache.get(member.instanceId);
        if (cached !== undefined && cached.expiresAt > this.now()) return cached.card;
        const target = await this.withCardRef(member);
        const card =
            deadline === undefined
                ? await this.client.card(target)
                : await this.withinBudget(deadline, (budget) => this.client.card(target, budget));
        this.cardCache.set(member.instanceId, { card, expiresAt: this.now() + CARD_SKILL_TTL_MS });
        return card;
    }

    /** Whether the member's card advertises `capabilities.streaming` (G82 1547 R2). */
    private async streamsCard(member: ResolvedFleetMember, deadline?: number): Promise<boolean> {
        try {
            return (await this.cachedCard(member, deadline)).capabilities?.streaming === true;
        } catch {
            return false;
        }
    }

    /**
     * The skill ids and tags a member's card advertises (G82 1547 R3), cached for
     * {@link CARD_SKILL_TTL_MS}. A card that cannot be read yields an empty list — skill matching is
     * an ADDITIVE selector, so an unreachable card never silently re-points a role dispatch.
     */
    async cardSkills(member: ResolvedFleetMember): Promise<string[]> {
        try {
            const card = await this.cachedCard(member);
            return (card.skills ?? []).flatMap((skill) => [
                ...(skill.id === undefined ? [] : [skill.id]),
                ...(skill.tags ?? []),
            ]);
        } catch {
            return [];
        }
    }

    /** Doctor readiness: binary, card and protocol are observed independently (R10). */
    async supportsWriteFencing(member: ResolvedFleetMember): Promise<boolean> {
        return a2aWriteFencingSupported(await this.client.card(await this.withCardRef(member)));
    }

    async supportsGtdWriter(member: ResolvedFleetMember): Promise<boolean> {
        return await this.withinBudget(this.now() + 5_000, async (budget) => {
            const target = await this.withCardRef(member);
            if (!(await this.client.token?.(target, budget))) return false;
            const card = await this.client.card(target, budget);
            return (
                a2aWriteFencingSupported(card) &&
                (card.capabilities?.extensions?.some((extension) => extension.uri === REMOTE_WRITER_EXTENSION) ?? false)
            );
        });
    }

    /** Doctor readiness: binary, card and protocol are observed independently (R10). */
    /**
     * A2A readiness without any external binary (G82 1546 R4): the card is discovered over HTTP and
     * the credential is *resolved* (never printed) so an unset variable or a failing `tokenCommand`
     * is reported before a dispatch is attempted.
     */
    async doctor(member: ResolvedFleetMember): Promise<{
        cardReachable: boolean;
        protocolVersion?: string;
        /** `bearer` | `token-command` | `loopback` | `none`, or `unready` when the credential did not resolve. */
        auth: 'bearer' | 'token-command' | 'loopback' | 'none' | 'unready';
        /** True when the member's credential resolved (or it declares none). */
        authReady: boolean;
        reason?: string;
    }> {
        const auth =
            member.imported !== undefined
                ? 'loopback'
                : member.tokenCommand !== undefined
                  ? 'token-command'
                  : member.authEnv !== undefined
                    ? 'bearer'
                    : 'none';
        // G93 1710: an imported member's credential is the machine-local loopback token on the
        // local gateway hop, minted by the helper on the request — there is no member variable to probe.
        if (member.imported === undefined) {
            try {
                await this.client.token?.(await this.withCardRef(member));
            } catch (error) {
                return {
                    cardReachable: false,
                    auth: 'unready',
                    authReady: false,
                    reason: errorText(error, this.secretOf(member)),
                };
            }
        }
        try {
            const card = await this.client.card(await this.withCardRef(member));
            return {
                cardReachable: true,
                protocolVersion: card.protocolVersion,
                auth,
                authReady: true,
            };
        } catch (error) {
            return { cardReachable: false, auth, authReady: true, reason: errorText(error, this.secretOf(member)) };
        }
    }

    /** The credential value to redact from an error, when the member uses an env variable. */
    private secretOf(member: A2aMemberRef): string | undefined {
        if (member.authEnv === undefined) return undefined;
        const value = this.env[member.authEnv];
        return value === undefined || value === '' ? undefined : value;
    }

    /** Enqueue one keyed request, then complete it in this process (the no-serve path, R3). */
    async dispatch(member: ResolvedFleetMember, prompt: string, options: A2aDispatchOptions): Promise<A2aTurnOutcome> {
        // The client message identity: the keyed request when the caller minted one, else the
        // member turn's own key (the service derives `a2a:<member>:<messageId>` from it).
        const clientMessageId = options.requestKey ?? `${member.instanceId}/turn`;
        try {
            const sent = await options.tasks.send(
                a2aMemberOf(member),
                { messageId: clientMessageId, from: options.fromId, body: prompt },
                {
                    ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
                    ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
                    ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
                },
            );
            if (sent.task === undefined) {
                const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
                return notStartedTurn(
                    clientMessageId,
                    `member "${member.instanceId}" A2A dispatch could not enqueue: ${errorText(
                        sent.metadata.reason ?? 'request was not recorded',
                        secret,
                    )}`,
                );
            }
            const messageId = sent.task.id;
            try {
                return await this.runMessage(member, messageId, {
                    ...options,
                    ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
                });
            } catch (error) {
                // The request is durable already; an unexpected post-enqueue error is never proof
                // that no remote work started, so it cannot become a not-started retry (AC3).
                const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
                return unknownTurn(messageId, {
                    reason: `member "${member.instanceId}" A2A turn could not be read after enqueue: ${errorText(error, secret)}`,
                });
            }
        } catch (error) {
            const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
            return notStartedTurn(
                clientMessageId,
                `member "${member.instanceId}" A2A dispatch could not enqueue: ${errorText(error, secret)}`,
            );
        }
    }

    /** Complete messages already claimed by a live member loop (R3). */
    async runClaimed(
        member: ResolvedFleetMember,
        claimed: readonly InboxClaim[],
        options: { timeoutMs?: number; work?: A2aWorkShape } = {},
    ): Promise<A2aTurnOutcome[]> {
        const results: A2aTurnOutcome[] = [];
        for (const claim of claimed)
            results.push(await this.runMessage(member, claim.id, { ...options, claimed: true }));
        return results;
    }

    /** Run or re-attach one durable inbox request. A stored task id always suppresses send (R4). */
    async runMessage(
        member: ResolvedFleetMember,
        messageId: string,
        options: { timeoutMs?: number; work?: A2aWorkShape; claimed?: boolean; parentRunId?: string } = {},
    ): Promise<A2aTurnOutcome> {
        // A project-addressed member (1395) or an imported peer member (1710) has no literal declaration: the resolver supplies its card.
        if (
            member.a2a === undefined &&
            !((member.project !== undefined || member.imported !== undefined) && this.deps.cardRefs !== undefined)
        ) {
            return {
                state: 'TASK_STATE_FAILED',
                messageId,
                metadata: { reason: `member "${member.instanceId}" has no a2a declaration` },
            };
        }
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const runs = new CoordinationRunDao(await this.deps.getDb());
        const existing = (await runs.listByMessageId(messageId))
            .filter((row) => row.spec_id === member.instanceId)
            .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.run_id.localeCompare(a.run_id))[0];
        if (existing?.status === 'exited') {
            let remoteBranch: string | undefined;
            try {
                const refs = JSON.parse(existing.artifact_refs_json) as Array<{ remoteBranch?: unknown }>;
                remoteBranch = refs.find((ref) => typeof ref.remoteBranch === 'string')?.remoteBranch as
                    | string
                    | undefined;
            } catch {
                remoteBranch = undefined;
            }
            return {
                state: 'TASK_STATE_COMPLETED',
                messageId,
                metadata: {
                    runId: existing.run_id,
                    ...(remoteBranch === undefined ? {} : { remoteBranch }),
                },
            };
        }
        if (existing?.status === 'errored') {
            return {
                state: 'TASK_STATE_FAILED',
                messageId,
                metadata: {
                    runId: existing.run_id,
                    ...(existing.outcome === null ? {} : { reason: existing.outcome }),
                },
            };
        }
        const message = await inbox.get(messageId);
        if (message === null) {
            return { state: 'TASK_STATE_FAILED', messageId, metadata: { reason: 'inbox request not found' } };
        }
        const claim: InboxClaim | null =
            options.claimed === true && message.status === 'claimed'
                ? { id: message.id, attempts: message.attempts }
                : message.status === 'queued'
                  ? await inbox.claimById(message.id)
                  : null;
        let runId = existing?.run_id;
        let remoteTaskId = existing?.remote_task_id ?? undefined;
        let remoteContextId = existing?.remote_context_id ?? undefined;
        const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
        // 1710 R4: once an imported member's send left through the local gateway, a lost response is
        // ambiguous, never a definite refusal — it must not become a not-started retry.
        let sendAttempted = false;
        // 1555 R9: ONE absolute deadline for the whole turn, computed before the first call — card
        // preflight, credential, send and every poll draw from it, so a silent endpoint on any hop
        // cannot extend the wait past the caller's budget.
        const deadline = this.now() + (options.timeoutMs ?? 600_000);
        try {
            const target = await this.withCardRef(member);
            const card = await this.withinBudget(deadline, (budget) => this.client.card(target, budget));
            // 1581 R5: a code-shaped op needs a fenced tree. Derived only when the caller passed no
            // explicit work declaration, so a local in-project send keeps today's behavior.
            const rowOfOp = parseStoredSpurOp(message.op);
            const row = rowOfOp === null ? undefined : findSpurOpRow(rowOfOp.type, rowOfOp.action);
            const writer = rowOfOp?.payload?.vars;
            if (writer?.gtdWriterBase !== undefined) {
                const binding = await remoteWriterBinding(this.deps.cwd, member);
                if (
                    binding === undefined ||
                    binding !== writer.gtdWriterBinding ||
                    (remoteTaskId === undefined && !(await this.supportsGtdWriter(member)))
                ) {
                    const reason = 'GTD writer no longer matches its authenticated Git binding';
                    if (remoteTaskId !== undefined) return unknownTurn(messageId, { reason, remoteTaskId });
                    if (claim !== null) await inbox.settle([claim], 'not-started', reason);
                    return notStartedTurn(messageId, reason);
                }
            }
            const derivedWork = options.work ?? (row === undefined ? undefined : workForRow(row));
            const mutation = a2aMutationReason(derivedWork, a2aWriteFencingSupported(card));
            if (mutation !== null) {
                if (claim !== null) await inbox.settle([claim], 'not-started', mutation);
                return notStartedTurn(messageId, `member "${member.instanceId}": ${mutation}`);
            }
            if (remoteTaskId === undefined || runId === undefined) {
                if (claim === null) {
                    const reason = message.error ?? 'the request could not be claimed';
                    return message.status === 'failed'
                        ? notStartedTurn(messageId, reason)
                        : unknownTurn(messageId, { reason });
                }
                // The pin belongs to the sending roster. The peer's member URL already carries the resolved target.
                const remoteOp = rowOfOp === null || row?.internal === true ? undefined : { ...rowOfOp, to: undefined };
                sendAttempted = true;
                const sent = await this.withinBudget(deadline, (budget) =>
                    this.client.send(target, message.body, message.requestKey ?? message.id, {
                        ...budget,
                        ...(remoteOp === undefined ? {} : { op: remoteOp }),
                    }),
                );
                remoteTaskId = sent.taskId;
                remoteContextId = sent.contextId;
                runId = randomUUID();
                const generation = ((await runs.maxGeneration(member.instanceId)) ?? 0) + 1;
                // Persistence deliberately precedes the first GetTask: a crash from here onward
                // re-attaches by message id and can never send the same work twice (R4).
                await runs.insertStart({
                    specId: member.instanceId,
                    agentKind: 'a2a',
                    processId: null,
                    runId,
                    generation,
                    startedAt: new Date(this.now()).toISOString(),
                    messageIds: [messageId],
                    ...(message.taskId !== null ? { taskId: message.taskId } : {}),
                    ...(message.parentRunId !== null ? { parentRunId: message.parentRunId } : {}),
                    remoteTaskId,
                    remoteContextId,
                });
            }
            // 1555 R9: closures below read these bindings, so the post-send identity is narrowed once.
            if (remoteTaskId === undefined || runId === undefined) {
                throw new Error('A2A remote task identity is missing after the send');
            }
            const remoteId: string = remoteTaskId;
            // G82 1547 R2: when the card advertises streaming, follow the status stream; any stream
            // failure before the first event drops to the bounded poll below (never a failure).
            // 1555 R9: the stream gets its own min(5s, remaining) budget and is aborted alone.
            let stream: AsyncGenerator<A2aClientTask> | null = null;
            if (this.client.subscribe !== undefined && (await this.streamsCard(target, deadline))) {
                stream = this.subscription(
                    target,
                    remoteId,
                    Math.min(SUBSCRIBE_BUDGET_MS, (deadline - this.now()) / 2),
                );
            }
            try {
                for (;;) {
                    let task: A2aClientTask;
                    if (stream !== null) {
                        const open = stream;
                        try {
                            const next = await open.next();
                            if (next.done === true) {
                                // The stream closed without a terminal event: poll for the final state.
                                stream = null;
                                task = await this.withinBudget(deadline, (budget) =>
                                    this.client.get(target, remoteId, budget),
                                );
                            } else {
                                task = next.value;
                            }
                        } catch {
                            // A silent, malformed or aborted stream is advisory evidence only. Drop it and
                            // continue on the SAME remaining dispatch budget — never a resubscribe loop.
                            void open.return(undefined);
                            stream = null;
                            task = await this.withinBudget(deadline, (budget) =>
                                this.client.get(target, remoteId, budget),
                            );
                        }
                    } else {
                        task = await this.withinBudget(deadline, (budget) => this.client.get(target, remoteId, budget));
                    }
                    const mapped = terminalOf(task);
                    if (
                        writer?.gtdWriterBase !== undefined &&
                        (task.id !== remoteId || task.contextId !== remoteContextId)
                    )
                        throw new Error('GTD writer response does not match the accepted A2A task and context');
                    if (mapped !== null && mapped.state === 'TASK_STATE_INPUT_REQUIRED') {
                        // G82 1547 R4: keep the remote task alive. The question and its context are
                        // persisted so the resumed stage can answer the SAME contextId; the inbox row
                        // stays claimed (the work is not finished, and it is not ours to cancel).
                        const inputRequired = {
                            prompt: mapped.reason ?? 'the member needs input',
                            contextId: remoteContextId ?? task.contextId,
                            taskId: remoteTaskId,
                            runId,
                        };
                        await this.persistInputRequired(runId, inputRequired, member.instanceId);
                        return {
                            state: 'TASK_STATE_INPUT_REQUIRED',
                            messageId,
                            remoteTaskId,
                            remoteContextId: inputRequired.contextId,
                            inputRequired,
                            metadata: { runId, reason: inputRequired.prompt },
                        };
                    }
                    if (mapped !== null) {
                        let reason = mapped.reason;
                        if (mapped.cancel) {
                            try {
                                await this.withinBudget(deadline, (budget) =>
                                    this.client.cancel(target, remoteId, budget),
                                );
                            } catch (error) {
                                reason = `${reason ?? 'interrupted'} (cancel failed: ${errorText(error, secret)})`;
                            }
                        }
                        // G82 1547 R1/R5: the remote's typed artifacts are copied into the DISPATCHING
                        // run's directory, so a workflow reads a structured result instead of scraping
                        // the reply text. Bounded and best-effort: a copy failure never fails the turn.
                        if (mapped.state === 'TASK_STATE_COMPLETED' && options.parentRunId !== undefined) {
                            await this.persistDataArtifacts(options.parentRunId, task);
                        }
                        let artifactRefs = '[]';
                        if (mapped.state === 'TASK_STATE_COMPLETED') {
                            const outputPath = this.fs.resolve('.spur/run', runId, 'a2a-result.md');
                            await this.fs.writeFile(outputPath, mapped.output ?? '');
                            artifactRefs = JSON.stringify([
                                {
                                    kind: 'result',
                                    path: outputPath,
                                    mediaType: 'text/markdown',
                                    ...(mapped.remoteBranch !== undefined ? { remoteBranch: mapped.remoteBranch } : {}),
                                },
                                ...(writer?.gtdWriterBase === undefined ? [] : writerArtifactRefs(task)),
                            ]);
                        }
                        await runs.updateExit(
                            runId,
                            mapped.state === 'TASK_STATE_COMPLETED' ? 'exited' : 'errored',
                            new Date(this.now()).toISOString(),
                            artifactRefs,
                            {
                                messageIds: [messageId],
                                ...(message.taskId !== null ? { taskId: message.taskId } : {}),
                                outcome: mapped.state === 'TASK_STATE_COMPLETED' ? 'run-exit-only' : 'errored',
                            },
                            writer?.gtdWriterBase !== undefined,
                        );
                        if (claim !== null) await inbox.settle([claim], 'accepted');
                        if (mapped.state === 'TASK_STATE_COMPLETED')
                            await inbox.reply(messageId, member.instanceId, mapped.output ?? '');
                        return {
                            state: mapped.state,
                            messageId,
                            remoteTaskId,
                            metadata: {
                                runId,
                                ...(mapped.remoteBranch === undefined ? {} : { remoteBranch: mapped.remoteBranch }),
                                ...(reason === undefined ? {} : { reason }),
                            },
                            ...(mapped.output !== undefined ? { output: mapped.output } : {}),
                        };
                    }
                    if (this.now() >= deadline) {
                        if (claim !== null) await inbox.settle([claim], 'accepted');
                        return unknownTurn(messageId, { runId, remoteTaskId });
                    }
                    await this.sleep(Math.min(this.pollIntervalMs, Math.max(0, deadline - this.now())));
                }
            } finally {
                if (stream !== null) void stream.return(undefined);
            }
        } catch (error) {
            const reason = `member "${member.instanceId}" A2A turn: ${errorText(error, secret)}`;
            if (remoteTaskId !== undefined && runId !== undefined) {
                // A task id exists: the remote may still be working. Keep the run row running and
                // never turn this into a definite failure or a second send (R5/AC3).
                if (claim !== null) await inbox.settle([claim], 'accepted');
                return unknownTurn(messageId, { runId, remoteTaskId, reason });
            }
            if (
                member.imported !== undefined &&
                sendAttempted &&
                typeof (error as { a2aStatus?: unknown } | null)?.a2aStatus !== 'number'
            ) {
                if (claim !== null) await inbox.settle([claim], 'accepted');
                return unknownTurn(messageId, { reason });
            }
            if (claim !== null) await inbox.settle([claim], 'not-started', reason);
            return notStartedTurn(messageId, reason);
        }
    }
}

/** Ports needed by the production receiver that owns nested A2A continuation settlement. */
export interface A2aContinuationReceiverDeps {
    getDb: () => Promise<DbAdapter>;
    members: () => Promise<ResolvedFleetMember[]>;
    transport: Pick<A2aMemberTransport, 'resumeInputForMessage'>;
    /** In-process continuation for a member with no A2A/project address. */
    local?: (request: A2aContinuationRequest) => Promise<void>;
}

/**
 * The app-side port used when an A2A task targets a member in this install.  Keeping the port
 * narrower than WorkflowAppService avoids making the protocol service depend on the workflow
 * implementation, while still making the continuation a real engine resume rather than an HTTP
 * or card-shaped fake.
 */
export interface A2aLocalContinuationPort {
    continuePaused(workflowRunId: string, options: { answerText: string; hitlVar?: string }): Promise<unknown>;
    /** Member-side nested engine resume; unlike the public workflow path it does not take a lane lease. */
    continueMember?(workflowRunId: string, options: { answerText: string; hitlVar?: string }): Promise<unknown>;
    /** Read the next operator-input gate when a local answer advances to another question. */
    pendingGate?(workflowRunId: string): Promise<{ kind: string; prompt?: string } | null>;
    /** Resolve the durable workspace pinned to the nested workflow run. */
    workspacePath?(workflowRunId: string): Promise<string | null>;
}

/** Project persistence and the lane-pinned member engine used for local answers. */
export interface A2aLocalContinuationReceiverDeps {
    getDb: () => Promise<DbAdapter>;
    fs: FileSystem;
    runDir: string;
    workflow: A2aLocalContinuationPort;
}

/**
 * Bind a local member to the app's workflow resume port.  This path deliberately never resolves a
 * card and never calls `withCardRef`: local rows have no remote task/context columns, and the
 * coordination receipt is completed here only after the real engine continuation returns.
 */
export function createA2aLocalContinuationReceiver(
    deps: A2aLocalContinuationReceiverDeps,
): (request: A2aContinuationRequest) => Promise<void> {
    return async (request) => {
        if (request.handle.memberId !== request.member.instanceId) {
            throw new Error(`A2A local continuation member ${request.member.instanceId} does not own its handle`);
        }
        const workflowRunId = request.handle.workflowRunId;
        if (workflowRunId === undefined || workflowRunId === '') {
            throw new Error(
                `A2A local continuation run ${request.handle.runId} has no persisted workflowRunId; refusing to infer it from the coordination row`,
            );
        }
        const result =
            deps.workflow.continueMember === undefined
                ? await deps.workflow.continuePaused(workflowRunId, {
                      answerText: request.answerText,
                      hitlVar: '__hitlInput',
                  })
                : await deps.workflow.continueMember(workflowRunId, {
                      answerText: request.answerText,
                      hitlVar: '__hitlInput',
                  });
        const status =
            result !== null && typeof result === 'object' && 'status' in result
                ? String((result as { status?: unknown }).status)
                : '';
        const completed = status === 'done' || status === 'completed';
        const terminal = completed || status === 'failed' || status === 'errored' || status === 'interrupted';
        const inbox = new InboxService({ getDb: deps.getDb });
        const answerClaim = await inbox.claimById(request.answer.id);
        const workspace = (await deps.workflow.workspacePath?.(workflowRunId)) ?? dirname(dirname(deps.runDir));
        const projectAliasPath = deps.fs.resolve(deps.runDir, request.handle.runId, 'input-required.json');
        const laneHandlePaths = [
            deps.fs.resolve(workspace, '.spur', 'run', request.handle.runId, 'input-required.json'),
            deps.fs.resolve(workspace, '.spur', 'run', workflowRunId, 'input-required.json'),
        ].filter((path, index, paths) => paths.indexOf(path) === index);
        if (!terminal) {
            const nextGate = await deps.workflow.pendingGate?.(workflowRunId);
            if (nextGate?.kind === 'hitl.input') {
                const nextHandle = {
                    ...request.handle,
                    prompt: nextGate.prompt ?? 'the member needs input',
                    round: Math.max(1, request.handle.round ?? 1) + 1,
                    workflowRunId,
                };
                const serialized = `${JSON.stringify(nextHandle, null, 2)}\n`;
                for (const handlePath of laneHandlePaths) {
                    await deps.fs.writeFile(handlePath, serialized);
                }
                // Only refresh a project-side alias if one already existed (never create one for a lane-owned handle).
                if (!laneHandlePaths.includes(projectAliasPath) && (await deps.fs.exists(projectAliasPath))) {
                    await deps.fs.writeFile(projectAliasPath, serialized);
                }
            }
            if (answerClaim !== null) await inbox.settle([answerClaim], 'accepted');
            return;
        }

        const runId = request.handle.runId;
        const completedAt = new Date().toISOString();
        const output =
            result !== null && typeof result === 'object' && 'output' in result && typeof result.output === 'string'
                ? result.output
                : '';
        const outputPath = deps.fs.resolve(workspace, '.spur', 'run', workflowRunId, 'a2a-result.md');
        await deps.fs.writeFile(outputPath, output);
        await new CoordinationRunDao(await deps.getDb()).updateExit(
            runId,
            completed ? 'exited' : 'errored',
            completedAt,
            JSON.stringify([{ kind: 'result', path: outputPath, mediaType: 'text/markdown' }]),
            {
                messageIds: [request.original.id],
                ...(request.original.taskId === null ? {} : { taskId: request.original.taskId }),
                outcome: completed ? 'run-exit-only' : 'errored',
            },
        );
        if (answerClaim !== null) await inbox.settle([answerClaim], 'accepted');
        if (request.original.status === 'claimed') {
            await inbox.settle([{ id: request.original.id, attempts: request.original.attempts }], 'accepted');
        }
        if (completed) {
            await inbox.reply(request.original.id, request.member.instanceId, output);
        }
        for (const handlePath of new Set([...laneHandlePaths, projectAliasPath])) {
            try {
                await deps.fs.deleteFile(handlePath);
            } catch {
                // A terminal task is authoritative even when a stale recovery handle cannot be removed.
            }
        }
    };
}

/**
 * Bind the task-service continuation seam to the durable A2A receiver path.
 *
 * A task's `runId` is the receiver-side coordination row, while its nested remote task/context
 * identity is persisted on that row before the first poll. The binding re-resolves the declared
 * member on every answer, verifies all three identities, and lets the transport settle the original
 * claim only after the nested task reaches a terminal state.
 */
export function createA2aContinuationReceiver(
    deps: A2aContinuationReceiverDeps,
): (request: A2aContinuationRequest) => Promise<void> {
    return async (request) => {
        const runId = request.handle.runId;
        const row = await new CoordinationRunDao(await deps.getDb()).getByRunId(runId);
        if (row === null || row.spec_id !== request.member.instanceId) {
            throw new Error(`A2A continuation run ${runId} does not match member ${request.member.instanceId}`);
        }
        const member = (await deps.members()).find((candidate) => candidate.instanceId === row.spec_id);
        if (member === undefined) {
            throw new Error(`A2A continuation member ${row.spec_id} is no longer declared`);
        }
        // A local member resumes through the in-process workflow/engine port. Calling this
        // transport for it would invoke withCardRef and turn a local answer into a bogus remote
        // HTTP continuation; the composition root must bind its local receiver explicitly.
        if (member.a2a === undefined && member.project === undefined) {
            if (deps.local === undefined) {
                throw new Error(`A2A continuation member ${row.spec_id} is local; an in-process receiver is required`);
            }
            if (row.remote_task_id !== null || row.remote_context_id !== null) {
                throw new Error(`A2A local continuation run ${runId} unexpectedly carries remote task identity`);
            }
            await deps.local(request);
            return;
        }
        const publicContextId = request.original.contextId ?? request.original.threadId;
        const localIdentity =
            request.handle.taskId === request.original.id && request.handle.contextId === publicContextId;
        // Older callers persisted the remote identity directly in the handle. Keep accepting that
        // shape for restart compatibility, but transport using it still comes from the verified
        // coordination row below; new task projections always expose the local identity.
        const legacyRemoteIdentity =
            request.handle.taskId === row.remote_task_id && request.handle.contextId === row.remote_context_id;
        if (
            row.remote_task_id === null ||
            row.remote_task_id === undefined ||
            row.remote_context_id === null ||
            row.remote_context_id === undefined ||
            (!localIdentity && !legacyRemoteIdentity)
        ) {
            throw new Error(
                `A2A continuation run ${runId} does not match member ${request.member.instanceId} and its persisted local task/context`,
            );
        }
        const outcome = await deps.transport.resumeInputForMessage(
            member,
            request.original.id,
            {
                taskId: row.remote_task_id,
                contextId: row.remote_context_id,
                round: request.round,
                runId,
                prompt: request.handle.prompt,
            },
            request.answerText,
            { answerMessageId: request.answer.id },
        );
        // A terminal or second INPUT_REQUIRED observation proves the answer was consumed by the
        // remote task. Settle the answer row so a restart replay is read-only; an outcome-unknown
        // transport failure deliberately keeps it queued for recovery.
        const consumed =
            outcome.state === 'TASK_STATE_INPUT_REQUIRED' ||
            outcome.state === 'TASK_STATE_COMPLETED' ||
            outcome.state === 'TASK_STATE_FAILED' ||
            outcome.state === 'TASK_STATE_CANCELED' ||
            outcome.state === 'TASK_STATE_REJECTED';
        if (consumed) {
            const inbox = new InboxService({ getDb: deps.getDb });
            const answerClaim = await inbox.claimById(request.answer.id);
            if (answerClaim !== null) await inbox.settle([answerClaim], 'accepted');
        }
    };
}

/** The remote branch recorded on a row's artifact refs, when it has one. */
function remoteBranchOf(artifactRefsJson: string): string | undefined {
    try {
        const refs = JSON.parse(artifactRefsJson) as Array<{ remoteBranch?: unknown }>;
        const branch = refs.find((ref) => typeof ref.remoteBranch === 'string')?.remoteBranch;
        return typeof branch === 'string' ? branch : undefined;
    } catch {
        return undefined;
    }
}

/** The inbox message ids a row was started for, so an update keeps the column contract. */
function messageIdsOf(messageIdsJson: string): string[] {
    try {
        const ids = JSON.parse(messageIdsJson) as unknown;
        return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
        return [];
    }
}
