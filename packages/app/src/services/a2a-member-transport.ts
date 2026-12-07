import { randomUUID } from 'node:crypto';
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
import { A2A_WRITE_FENCING_EXTENSION, type A2aWorkShape, a2aMutationReason } from './a2a-task-service';

export { A2A_WRITE_FENCING_EXTENSION, type A2aWorkShape, a2aMutationReason } from './a2a-task-service';

import type { ResolvedFleetMember } from './fleet-service';
import { InboxService } from './inbox-service';

/** The declaration slice an A2A member needs. Only the credential variable NAME is ever read here. */
export interface A2aMemberRef {
    instanceId: string;
    a2a?: string;
    /** Registered local project owning the target member (1395); resolved per dispatch, never stored. */
    project?: string;
    /** Target member's local id inside {@link project}. */
    member?: string;
    authEnv?: string;
}

/**
 * One parsed `a2a` CLI task (the binary's JSON), a transport detail. The protocol task the service
 * and the wire speak is `A2ATask` in `a2a-task-mapping.ts`; this shape only exists to parse the
 * child's output inside this adapter.
 */
export interface A2aCliTask {
    id: string;
    contextId: string;
    state: string;
    statusMessage?: string;
    artifactText?: string;
    remoteBranch?: string;
}

/** Every `a2a` process invocation is behind this seam (R2). */
export interface A2aCard {
    protocolVersion: string;
    capabilities?: { extensions?: Array<{ uri: string; description?: string }> };
}

/** Every `a2a` process invocation is behind this seam (R2). */
export interface A2aCli {
    version(): Promise<string>;
    card(member: A2aMemberRef): Promise<A2aCard>;
    send(member: A2aMemberRef, text: string, messageId: string): Promise<{ taskId: string; contextId: string }>;
    get(member: A2aMemberRef, taskId: string): Promise<A2aCliTask>;
    cancel(member: A2aMemberRef, taskId: string): Promise<void>;
}

/**
 * The dispatch service's member view for one roster row. The id is the only fact the service
 * needs; the card facts ride along so a project-addressed member keeps its resolved target.
 */
export function a2aMemberOf(member: ResolvedFleetMember): import('./a2a-task-service').A2aMember {
    return {
        instanceId: member.instanceId,
        ...(member.a2a !== undefined ? { a2a: member.a2a } : {}),
        ...(member.project !== undefined ? { project: member.project } : {}),
        ...(member.localId !== undefined ? { member: member.localId } : {}),
        ...(member.authEnv !== undefined ? { authEnv: member.authEnv } : {}),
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
    task: A2aCliTask,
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
        case 'TASK_STATE_INPUT_REQUIRED':
            return { state: 'TASK_STATE_FAILED', reason: 'needs-input', cancel: true };
        case 'TASK_STATE_AUTH_REQUIRED':
            return { state: 'TASK_STATE_FAILED', reason: 'needs-auth', cancel: true };
        default:
            return null;
    }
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

/** Production adapter for the operator-installed `a2a` binary (R2/R8). */
export class A2aCliService implements A2aCli {
    private readonly process: ProcessExecutor;
    private readonly fs: FileSystem;
    private readonly env: Record<string, string | undefined>;
    private readonly chmod: (path: string) => Promise<void>;

    constructor(options: {
        cwd: string;
        env?: Record<string, string | undefined>;
        process?: ProcessExecutor;
        fs?: FileSystem;
        chmod?: (path: string) => Promise<void>;
    }) {
        this.process = options.process ?? new NodeProcessExecutor();
        this.fs = options.fs ?? createNodeFileSystem(options.cwd);
        this.env = options.env ?? getEnvVars();
        this.chmod =
            options.chmod ??
            (async (path) => {
                const result = await this.process.run({
                    command: 'chmod',
                    args: ['700', path],
                    cwd: this.fs.getProjectRoot(),
                    timeout: 5_000,
                    rejectOnError: false,
                });
                if (result.exitCode !== 0) throw new Error(`chmod 700 ${path} failed (exit ${result.exitCode})`);
            });
    }

    /**
     * The card reference handed to `a2a -a`. A project-addressed member (1395) resolves through the
     * gateway per invocation, so a re-prefixed or restarted target keeps working; everything else
     * uses its declared `a2a` value unchanged.
     */
    private cardRef(member: A2aMemberRef): string {
        if (member.a2a === undefined || member.a2a === '') {
            throw new Error(`member "${member.instanceId}" has no a2a Agent Card declaration`);
        }
        return member.a2a;
    }

    private async credential(member: A2aMemberRef): Promise<{ args: string[]; env: Record<string, string> }> {
        if (member.authEnv === undefined) return { args: [], env: {} };
        const secret = this.env[member.authEnv];
        if (secret === undefined || secret === '') {
            throw new Error(`member "${member.instanceId}" auth environment variable "${member.authEnv}" is unset`);
        }
        // The helper contains only the variable NAME. The value enters through the child env and
        // travels helper→a2a over their private protocol pipe — never argv, a receipt or a log.
        const helper = this.fs.resolve('.spur/run/a2a-credential-helper');
        await this.fs.writeFile(
            helper,
            '#!/bin/sh\njq -n --arg value "$SPUR_A2A_AUTH_VALUE" \'{headers:{Authorization:[("Bearer " + $value)]}}\'\n',
        );
        await this.chmod(helper);
        return { args: ['--credential-helper', helper], env: { SPUR_A2A_AUTH_VALUE: secret } };
    }

    private async run(member: A2aMemberRef | undefined, args: string[]): Promise<string> {
        const credential = member === undefined ? { args: [], env: {} } : await this.credential(member);
        const fullArgs = member === undefined ? args : [...args, '-a', this.cardRef(member), ...credential.args];
        let result: ProcessResult;
        try {
            result = await this.process.run({
                command: 'a2a',
                args: fullArgs,
                cwd: this.fs.getProjectRoot(),
                env: credential.env,
                timeout: 30_000,
                maxOutput: 2 * 1024 * 1024,
                rejectOnError: false,
                forceBuffered: true,
            });
        } catch (error) {
            throw new Error(`a2a invocation failed: ${errorText(error, credential.env.SPUR_A2A_AUTH_VALUE)}`);
        }
        if (result.exitCode !== 0) {
            const output = `${result.stderr}\n${result.stdout}`.trim();
            throw new Error(
                `a2a ${args[0] ?? 'call'} failed (exit ${result.exitCode}): ${errorText(output, credential.env.SPUR_A2A_AUTH_VALUE)}`,
            );
        }
        return result.stdout;
    }

    async version(): Promise<string> {
        const output = await this.run(undefined, ['version']);
        const line = output
            .split('\n')
            .find((entry) => entry.trim().startsWith('a2a '))
            ?.trim();
        if (line === undefined) throw new Error(`a2a version returned an unknown shape: ${output.slice(0, 200)}`);
        return line;
    }

    async card(member: A2aMemberRef): Promise<A2aCard> {
        const raw = JSON.parse(await this.run(member, ['card', 'get', '-o', 'json'])) as {
            supportedInterfaces?: Array<{ protocolVersion?: unknown }>;
            capabilities?: { extensions?: Array<{ uri?: unknown; description?: unknown }> };
        };
        const protocolVersion = raw.supportedInterfaces?.find(
            (entry) => typeof entry.protocolVersion === 'string',
        )?.protocolVersion;
        if (typeof protocolVersion !== 'string') throw new Error('a2a card returned no supported protocol version');
        const extensions = (raw.capabilities?.extensions ?? []).flatMap((extension) =>
            typeof extension.uri === 'string'
                ? [
                      {
                          uri: extension.uri,
                          ...(typeof extension.description === 'string' ? { description: extension.description } : {}),
                      },
                  ]
                : [],
        );
        return { protocolVersion, capabilities: { extensions } };
    }

    async send(member: A2aMemberRef, text: string, messageId: string): Promise<{ taskId: string; contextId: string }> {
        const payload = JSON.stringify({
            message: { messageId, role: 'user', parts: [{ text }] },
            configuration: { returnImmediately: true },
        });
        const raw = JSON.parse(await this.run(member, ['send', '-o', 'json', '--request-payload', payload])) as {
            task?: { id?: unknown; contextId?: unknown };
        };
        if (typeof raw.task?.id !== 'string' || typeof raw.task.contextId !== 'string') {
            throw new Error('a2a send returned no task id/context id');
        }
        return { taskId: raw.task.id, contextId: raw.task.contextId };
    }

    async get(member: A2aMemberRef, taskId: string): Promise<A2aCliTask> {
        const raw = JSON.parse(await this.run(member, ['task', 'get', taskId, '-o', 'json'])) as {
            task?: {
                id?: unknown;
                contextId?: unknown;
                status?: { state?: unknown; message?: { parts?: unknown } };
                artifacts?: Array<{ parts?: unknown }>;
                metadata?: { remoteBranch?: unknown };
            };
        };
        const task = raw.task;
        if (
            task === undefined ||
            typeof task.id !== 'string' ||
            typeof task.contextId !== 'string' ||
            typeof task.status?.state !== 'string'
        ) {
            throw new Error('a2a task get returned an unknown task shape');
        }
        return {
            id: task.id,
            contextId: task.contextId,
            state: task.status.state,
            ...(task.status.message !== undefined
                ? { statusMessage: textParts(task.status.message.parts).join('\n') }
                : {}),
            artifactText: (task.artifacts ?? []).flatMap((artifact) => textParts(artifact.parts)).join('\n'),
            ...(typeof task.metadata?.remoteBranch === 'string' ? { remoteBranch: task.metadata.remoteBranch } : {}),
        };
    }

    async cancel(member: A2aMemberRef, taskId: string): Promise<void> {
        await this.run(member, ['task', 'cancel', taskId, '-o', 'json']);
    }
}

/** Injected seams for the member turn driver. */
export interface A2aMemberTransportDeps {
    cwd: string;
    getDb(): Promise<DbAdapter>;
    env?: Record<string, string | undefined>;
    cli?: A2aCli;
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
    private readonly cli: A2aCli;
    private readonly fs: FileSystem;
    private readonly env: Record<string, string | undefined>;
    private readonly now: () => number;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly pollIntervalMs: number;

    constructor(private readonly deps: A2aMemberTransportDeps) {
        this.cli =
            deps.cli ?? new A2aCliService({ cwd: deps.cwd, ...(deps.env !== undefined ? { env: deps.env } : {}) });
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
        if (this.deps.cardRefs === undefined || member.project === undefined || member.a2a !== undefined) {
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
            const task = await this.cli.get(target, remoteTaskId);
            const mapped = terminalOf(task);
            if (mapped === null) return { ...base, remoteState: task.state };
            const refs = JSON.stringify([
                {
                    kind: 'result',
                    path: this.fs.resolve('.spur/run', runId, 'a2a-result.md'),
                    mediaType: 'text/markdown',
                    ...(mapped.remoteBranch !== undefined ? { remoteBranch: mapped.remoteBranch } : {}),
                },
            ]);
            await this.fs.writeFile(this.fs.resolve('.spur/run', runId, 'a2a-result.md'), mapped.output ?? '');
            await runs.updateExit(
                runId,
                mapped.state === 'TASK_STATE_COMPLETED' ? 'exited' : 'errored',
                new Date(this.now()).toISOString(),
                refs,
                {
                    messageIds: messageIdsOf(row.message_ids_json),
                    outcome: mapped.state === 'TASK_STATE_COMPLETED' ? 'run-exit-only' : 'errored',
                },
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

    /** Doctor readiness: binary, card and protocol are observed independently (R10). */
    async supportsWriteFencing(member: ResolvedFleetMember): Promise<boolean> {
        return a2aWriteFencingSupported(await this.cli.card(await this.withCardRef(member)));
    }

    /** Doctor readiness: binary, card and protocol are observed independently (R10). */
    async doctor(member: ResolvedFleetMember): Promise<{
        binaryVersion: string;
        cardReachable: boolean;
        protocolVersion?: string;
        reason?: string;
    }> {
        let binaryVersion = 'unavailable';
        try {
            binaryVersion = await this.cli.version();
        } catch (error) {
            binaryVersion = `unavailable (${errorText(error)})`;
        }
        try {
            const card = await this.cli.card(await this.withCardRef(member));
            return { binaryVersion, cardReachable: true, protocolVersion: card.protocolVersion };
        } catch (error) {
            const secret = member.authEnv === undefined ? undefined : this.env[member.authEnv];
            return { binaryVersion, cardReachable: false, reason: errorText(error, secret) };
        }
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
                return await this.runMessage(member, messageId, options);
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
        options: { timeoutMs?: number; work?: A2aWorkShape; claimed?: boolean } = {},
    ): Promise<A2aTurnOutcome> {
        // A project-addressed member (1395) has no literal declaration: the resolver supplies its card.
        if (member.a2a === undefined && !(member.project !== undefined && this.deps.cardRefs !== undefined)) {
            return {
                state: 'TASK_STATE_FAILED',
                messageId,
                metadata: { reason: `member "${member.instanceId}" has no a2a declaration` },
            };
        }
        const inbox = new InboxService({ getDb: this.deps.getDb });
        const runs = new CoordinationRunDao(await this.deps.getDb());
        const existing = (await runs.listByMessageId(messageId)).find((row) => row.spec_id === member.instanceId);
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
        try {
            const target = await this.withCardRef(member);
            const card = await this.cli.card(target);
            const mutation = a2aMutationReason(options.work, a2aWriteFencingSupported(card));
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
                const sent = await this.cli.send(target, message.body, message.requestKey ?? message.id);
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
            const deadline = this.now() + (options.timeoutMs ?? 600_000);
            for (;;) {
                const task = await this.cli.get(target, remoteTaskId);
                const mapped = terminalOf(task);
                if (mapped !== null) {
                    let reason = mapped.reason;
                    if (mapped.cancel) {
                        try {
                            await this.cli.cancel(target, remoteTaskId);
                        } catch (error) {
                            reason = `${reason ?? 'interrupted'} (cancel failed: ${errorText(error, secret)})`;
                        }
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
                await this.sleep(this.pollIntervalMs);
            }
        } catch (error) {
            const reason = `member "${member.instanceId}" A2A turn: ${errorText(error, secret)}`;
            if (remoteTaskId !== undefined && runId !== undefined) {
                // A task id exists: the remote may still be working. Keep the run row running and
                // never turn this into a definite failure or a second send (R5/AC3).
                if (claim !== null) await inbox.settle([claim], 'accepted');
                return unknownTurn(messageId, { runId, remoteTaskId, reason });
            }
            if (claim !== null) await inbox.settle([claim], 'not-started', reason);
            return notStartedTurn(messageId, reason);
        }
    }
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
