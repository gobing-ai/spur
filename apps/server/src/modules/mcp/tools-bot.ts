/**
 * G95 1751 — scoped `bot_*` MCP surface (ADR-167 §4).
 *
 * Eight scoped tools bind to the SAME authenticated services the A2A routes use: `bot_list`,
 * `bot_agent_send`, `bot_inbox_list`, `bot_task_get`, `bot_task_claim`, `bot_task_progress`,
 * `bot_task_complete` and `bot_task_fail`. Registration reserves the whole `bot` namespace against
 * manifest/workflow collisions before discovery or direct invocation; the legacy `sp_*` tools are
 * untouched. Reads use `mcp:read`, sends use `mcp:write`, and worker actions require a `worker`
 * scope bound to the destination member. Settlement and progress writes persist a project-scoped
 * mutation ledger row (actor, operation, payload digest, receipt) so an identical replay returns
 * one receipt while altered or foreign reuse is refused without disclosing the earlier result.
 */
import { createHash } from 'node:crypto';
import {
    type A2aMember,
    A2aTaskService,
    ArtifactExchangeError,
    ArtifactExchangeService,
    authorizeManagedAccess,
    createWorkerPullService,
    FleetService,
    normalizeProjectPath,
    WorkerPullError,
} from '@gobing-ai/spur-app';
import { BotMutationDao, WorkerPullClaimDao } from '@gobing-ai/spur-domain';
import type { ServerContext } from '../../context';
import { buildOpDoneDeps } from '../a2a';
import { managedAudit, managedMemberVisible, managedPolicyResolver, managedWorkerAuthorize } from '../managed-access';
import {
    forbiddenScopeError,
    InvalidArgumentsError,
    type McpRequestPrincipal,
    type McpToolDescriptor,
} from './protocol';
import { optionalString, READ_TOOL, requiredString, stringArray, type ToolHandler, WRITE_TOOL } from './tools-shared';

/** The scoped tool names. The dispatcher reserves `bot` and every `bot_*` name against collisions. */
export const BOT_TOOL_NAMES: readonly string[] = [
    'bot_list',
    'bot_inbox_list',
    'bot_task_get',
    'bot_agent_send',
    'bot_task_claim',
    'bot_task_progress',
    'bot_task_complete',
    'bot_task_fail',
    'bot_artifact_put',
    'bot_artifact_get',
    'bot_task_checkpoint',
    'bot_artifact_consume',
];

const PAGE_SIZE = 50;

/** Descriptor catalogue for the twelve scoped `bot_*` tools. */
export const descriptors: McpToolDescriptor[] = [
    {
        name: 'bot_list',
        annotations: READ_TOOL,
        description: 'List visible logical bots, eligible members and observation freshness. Never claims work.',
        inputSchema: {
            type: 'object',
            properties: {
                capability: { type: 'string', description: 'Optional advertised capability filter' },
                cursor: { type: 'string', description: 'Opaque page cursor' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'bot_inbox_list',
        annotations: READ_TOOL,
        description: 'List caller-visible inbox summaries in one context. Reading never claims work.',
        inputSchema: {
            type: 'object',
            properties: {
                contextId: { type: 'string', description: 'A2A conversation context' },
                state: { type: 'string', enum: ['queued', 'claimed', 'delivered', 'failed'] },
                cursor: { type: 'string', description: 'Opaque page cursor' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_get',
        annotations: READ_TOOL,
        description: 'Read one assignment: authorized state, progress, terminal evidence and bounded attempt history.',
        inputSchema: {
            type: 'object',
            properties: { taskId: { type: 'string', description: 'Assignment / request id' } },
            required: ['taskId'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_agent_send',
        annotations: WRITE_TOOL,
        description:
            'Send a request, notification, question or answer to a visible member. Requests create one assignment; conversation events create none.',
        inputSchema: {
            type: 'object',
            properties: {
                target: { type: 'string', description: 'Destination member instance id or local id' },
                messageId: { type: 'string', description: 'Stable client message id (idempotency key)' },
                intent: { type: 'string', enum: ['request', 'notification', 'question', 'answer', 'chat'] },
                text: { type: 'string', description: 'Message text' },
                artifactRefs: { type: 'array', items: { type: 'string' } },
                contextId: { type: 'string' },
                parentAssignmentId: { type: 'string' },
                wbs: { type: 'string', description: 'Project-qualified WBS link (<project>:<nnnn>)' },
                member: { type: 'string', description: 'Pinned member for a logical target (never replaced)' },
                workspace: { type: 'string', description: 'Preferred workspace for logical targeting' },
            },
            required: ['target', 'messageId', 'intent'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_claim',
        annotations: WRITE_TOOL,
        description:
            'Atomically claim one eligible assignment for the bound worker; an optional request hint restricts the claim.',
        inputSchema: {
            type: 'object',
            properties: {
                requestHint: { type: 'string', description: 'Optional assignment id the worker intends to claim' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_progress',
        annotations: WRITE_TOOL,
        description: 'Report progress or a waiting reason on a live attempt without renewing its lease.',
        inputSchema: {
            type: 'object',
            properties: {
                attemptHandle: { type: 'string', description: 'Opaque attempt handle from bot_task_claim' },
                updateId: { type: 'string', description: 'Stable client update id (idempotency key)' },
                progress: { type: 'string' },
                waitingReason: { type: 'string' },
            },
            required: ['attemptHandle', 'updateId'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_complete',
        annotations: WRITE_TOOL,
        description: 'Settle one claimed assignment as completed; identical replay returns the same receipt.',
        inputSchema: {
            type: 'object',
            properties: {
                attemptHandle: { type: 'string' },
                mutationId: { type: 'string' },
                result: { type: 'string' },
                references: { type: 'array', items: { type: 'string' } },
            },
            required: ['attemptHandle', 'mutationId', 'result'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_fail',
        annotations: WRITE_TOOL,
        description: 'Settle one claimed assignment as failed with a sanitized failure; conflicting reuse is refused.',
        inputSchema: {
            type: 'object',
            properties: {
                attemptHandle: { type: 'string' },
                mutationId: { type: 'string' },
                failure: { type: 'string' },
            },
            required: ['attemptHandle', 'mutationId', 'failure'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_artifact_put',
        annotations: WRITE_TOOL,
        description:
            'Publish one bounded base64 artifact bound to an assignment; validates size, media type, digest and expiry before storing an opaque reference.',
        inputSchema: {
            type: 'object',
            properties: {
                taskId: { type: 'string', description: 'Assignment / request id this artifact belongs to' },
                recipient: { type: 'string', description: 'Intended recipient member instance id or local id' },
                contentBase64: { type: 'string', description: 'Strict base64 content, up to 256 KiB decoded' },
                size: { type: 'string', description: 'Declared decoded byte count' },
                digest: { type: 'string', description: 'Lowercase hex SHA-256 of the decoded content' },
                mediaType: { type: 'string', description: 'Media type (type/subtype)' },
                expiresAt: { type: 'string', description: 'Finite future expiry (epoch milliseconds)' },
                mutationId: { type: 'string', description: 'Stable client mutation id (idempotent replay)' },
            },
            required: ['taskId', 'contentBase64', 'size', 'digest', 'mediaType', 'expiresAt', 'mutationId'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_artifact_get',
        annotations: READ_TOOL,
        description:
            'Retrieve one bounded artifact by opaque reference after re-checking access, expiry, revocation, size and digest.',
        inputSchema: {
            type: 'object',
            properties: { reference: { type: 'string', description: 'Opaque artifact reference' } },
            required: ['reference'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_task_checkpoint',
        annotations: WRITE_TOOL,
        description:
            'Recover or advance a bound provider attempt. Only the first committed intent grants permission to submit.',
        inputSchema: {
            type: 'object',
            properties: {
                taskId: { type: 'string' },
                action: {
                    type: 'string',
                    enum: [
                        'read',
                        'intent',
                        'bind',
                        'uncertain',
                        'heartbeat',
                        'wait',
                        'resume',
                        'followUp',
                        'quarantine',
                        'cancel',
                        'confirmCancel',
                    ],
                },
                attemptHandle: { type: 'string' },
                runId: { type: 'string' },
                deadlineAt: { type: 'string' },
                mutationId: { type: 'string' },
                externalId: { type: 'string' },
                responder: { type: 'string' },
                reason: { type: 'string' },
                question: { type: 'string' },
                continuationId: { type: 'string' },
                waitDeadline: { type: 'string' },
                staleAttemptId: { type: 'string' },
            },
            required: ['taskId', 'action'],
            additionalProperties: false,
        },
    },
    {
        name: 'bot_artifact_consume',
        annotations: WRITE_TOOL,
        description: 'Commit one checked delivery as the bound recipient. Only the original mutation can replay.',
        inputSchema: {
            type: 'object',
            properties: { reference: { type: 'string' }, digest: { type: 'string' }, mutationId: { type: 'string' } },
            required: ['reference', 'digest', 'mutationId'],
            additionalProperties: false,
        },
    },
];

// ─── shared helpers ─────────────────────────────────────────────────────

function fleetFor(ctx: ServerContext): FleetService {
    const reload = typeof ctx.reloadAgentConfig === 'function' ? ctx.reloadAgentConfig.bind(ctx) : undefined;
    return new FleetService({
        fs: ctx.fs,
        ...(reload === undefined ? {} : { reloadAgentConfig: reload }),
        ...(typeof ctx.getDb === 'function' ? { openDb: ctx.getDb.bind(ctx) } : {}),
        ...(typeof ctx.capacityObservations === 'function' ? { capacityObservations: ctx.capacityObservations } : {}),
    });
}

function workerService(ctx: ServerContext) {
    const fleet = fleetFor(ctx);
    return createWorkerPullService({
        getDb: () => ctx.getDb(),
        projectPath: normalizeProjectPath(ctx.cwd),
        inbox: ctx.inbox(),
        claimEligible: (instanceId) => fleet.memberClaimEligible(ctx.cwd, instanceId),
        authorize: managedWorkerAuthorize(ctx),
        // G95 1752: managed cancellation needs explicit provider confirmation.
        isManaged: async (instanceId) => {
            try {
                const members = await fleet.memberAddresses(ctx.cwd);
                return members.find((member) => member.instanceId === instanceId)?.policyRef !== undefined;
            } catch {
                return false;
            }
        },
    });
}

function artifactService(ctx: ServerContext): ArtifactExchangeService {
    return new ArtifactExchangeService({
        getDb: () => ctx.getDb(),
        projectRoot: normalizeProjectPath(ctx.cwd),
        fs: ctx.fs,
    });
}

function taskService(ctx: ServerContext): A2aTaskService {
    const fleet = fleetFor(ctx);
    const opDone = buildOpDoneDeps(ctx);
    return new A2aTaskService({
        ...(opDone === undefined ? {} : { opDone }),
        getDb: () => ctx.getDb(),
        fs: ctx.fs,
        runDir: ctx.runDir,
        cwd: ctx.cwd,
        managedPolicy: managedPolicyResolver(ctx),
        onAccessDenied: managedAudit(ctx),
        members: async () =>
            (await fleet.memberAddresses(ctx.cwd))
                .filter((member) => member.enabled)
                .map(
                    (member): A2aMember => ({
                        instanceId: member.instanceId,
                        ...(member.localId === undefined ? {} : { localId: member.localId }),
                        ...(member.executor === undefined ? {} : { executor: member.executor }),
                        ...(member.role === undefined ? {} : { role: member.role }),
                        ...(member.purpose === undefined ? {} : { purpose: member.purpose }),
                        ...(member.accepts === undefined ? {} : { accepts: member.accepts }),
                        ...(member.policyRef === undefined ? {} : { policyRef: member.policyRef }),
                        ...(member.pull === true ? { remote: 'pull' as const } : {}),
                    }),
                ),
    });
}

/** The authenticated scoped principal; the legacy operator/loopback surface is not a bot caller. */
function scopedPrincipal(principal: McpRequestPrincipal | null | undefined): McpRequestPrincipal {
    if (principal == null || principal.anonymous === true || principal.callerId === '') {
        throw forbiddenScopeError('the bot surface requires an authenticated caller credential');
    }
    return principal;
}

/** The bound worker identity: a `worker` scope with a member binding inside this project. */
async function boundWorker(
    ctx: ServerContext,
    principal: McpRequestPrincipal,
): Promise<{ member: string; instanceId: string }> {
    const bound = principal.boundMember;
    if (bound === undefined) {
        throw forbiddenScopeError('a worker action requires a caller credential bound to a member');
    }
    if (normalizeProjectPath(bound.project) !== normalizeProjectPath(ctx.cwd)) {
        throw forbiddenScopeError('caller credential is bound to another project');
    }
    const members = await fleetFor(ctx).memberAddresses(ctx.cwd);
    const resolved = members.find(
        (member) => member.instanceId === bound.member || (member.localId ?? '') === bound.member,
    );
    if (resolved === undefined) {
        throw forbiddenScopeError('caller credential is bound to an unknown member');
    }
    return { member: bound.member, instanceId: resolved.instanceId };
}

/**
 * Canonical digest of a normalized payload: object keys sorted, undefined dropped, arrays
 * order-preserved. Two byte-identical payloads share one digest; any change disagrees.
 */
function canonical(value: unknown): string {
    const sort = (input: unknown): unknown => {
        if (Array.isArray(input)) return input.map(sort);
        if (input !== null && typeof input === 'object') {
            const out: Record<string, unknown> = {};
            for (const key of Object.keys(input as Record<string, unknown>).sort()) {
                const entry = (input as Record<string, unknown>)[key];
                if (entry === undefined) continue;
                out[key] = sort(entry);
            }
            return out;
        }
        return input;
    };
    return JSON.stringify(sort(value));
}

function digestOf(value: unknown): string {
    return createHash('sha256').update(canonical(value)).digest('hex');
}

/** Opaque attempt handle: encodes member, request id and attempt token; verified on every use. */
export function encodeAttemptHandle(member: string, taskId: string, attemptToken: string): string {
    return `bh1.${Buffer.from(JSON.stringify({ m: member, t: taskId, k: attemptToken })).toString('base64url')}`;
}

/** Decode an attempt handle; a malformed or foreign-format handle is refused before any DB read. */
export function decodeAttemptHandle(handle: string): { member: string; taskId: string; attemptToken: string } {
    if (!handle.startsWith('bh1.')) throw new InvalidArgumentsError('invalid attempt handle');
    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(handle.slice(4), 'base64url').toString('utf8'));
    } catch {
        throw new InvalidArgumentsError('invalid attempt handle');
    }
    const value = parsed as { m?: unknown; t?: unknown; k?: unknown } | null;
    if (
        value === null ||
        typeof value.m !== 'string' ||
        typeof value.t !== 'string' ||
        typeof value.k !== 'string' ||
        value.m === '' ||
        value.t === '' ||
        value.k === ''
    ) {
        throw new InvalidArgumentsError('invalid attempt handle');
    }
    return { member: value.m, taskId: value.t, attemptToken: value.k };
}

/**
 * Verify an attempt handle against the persisted claim row in THIS project: the member, caller and
 * token must agree with the stored attempt (the run identity is `pull-<taskId>` by construction).
 */
async function verifyHandle(
    ctx: ServerContext,
    principal: McpRequestPrincipal,
    handle: string,
): Promise<{ taskId: string; attemptToken: string; instanceId: string }> {
    const decoded = decodeAttemptHandle(handle);
    const bound = await boundWorker(ctx, principal);
    if (decoded.member !== bound.instanceId && decoded.member !== bound.member) {
        throw forbiddenScopeError('attempt handle belongs to another member');
    }
    const projectPath = normalizeProjectPath(ctx.cwd);
    const row = await new WorkerPullClaimDao(await ctx.getDb()).getByTask(projectPath, decoded.taskId);
    if (row === undefined) throw new InvalidArgumentsError('unknown attempt handle');
    if (row.ownerCallerId !== principal.callerId) {
        throw forbiddenScopeError('attempt handle belongs to another caller');
    }
    if (row.memberId !== decoded.member) throw forbiddenScopeError('attempt handle belongs to another member');
    if (row.attemptToken !== decoded.attemptToken) throw new InvalidArgumentsError('stale attempt handle');
    return { taskId: decoded.taskId, attemptToken: decoded.attemptToken, instanceId: decoded.member };
}

/** Caller visibility of one inbox message: verified sender, destination worker or policy caller. */
async function visibleMessage(
    ctx: ServerContext,
    principal: McpRequestPrincipal,
    message: { fromId: string; verifiedCallerId?: string; toId: string },
    roster?: Awaited<ReturnType<FleetService['memberAddresses']>>,
): Promise<boolean> {
    const fleet = fleetFor(ctx);
    const member = (roster ?? (await fleet.memberAddresses(ctx.cwd))).find(
        (entry) => entry.instanceId === message.toId,
    );
    if (!member) return false;
    if (member.policyRef !== undefined) {
        return managedMemberVisible(member, principal.callerId, (ref) => fleet.managedPolicy(ref));
    }
    if ((message.verifiedCallerId ?? message.fromId) === principal.callerId) return true;
    const bound = principal.boundMember;
    return (
        bound !== undefined &&
        normalizeProjectPath(bound.project) === normalizeProjectPath(ctx.cwd) &&
        (bound.member === member.instanceId || bound.member === member.localId)
    );
}

/**
 * Run one idempotent worker mutation through the project mutation ledger. The stored receipt is
 * returned only to the SAME actor with the SAME operation and payload digest; an altered payload or
 * a different caller is refused without disclosing the stored result.
 */
async function mutationReceipt(
    ctx: ServerContext,
    principal: McpRequestPrincipal,
    input: { mutationId: string; operation: string; payload: unknown },
    run: () => Promise<Record<string, unknown>>,
    validateReplay?: () => void,
): Promise<Record<string, unknown>> {
    const db = await ctx.getDb();
    const dao = new BotMutationDao(db);
    const projectPath = normalizeProjectPath(ctx.cwd);
    if (input.mutationId.startsWith('consume:')) throw new InvalidArgumentsError('reserved delivery receipt key');
    const digest = digestOf(input.payload);
    const existing = await dao.get(projectPath, input.mutationId);
    if (existing !== undefined) {
        if (
            existing.actor === principal.callerId &&
            existing.operation === input.operation &&
            existing.digest === digest
        ) {
            validateReplay?.();
            return { ...(JSON.parse(existing.receiptJson) as Record<string, unknown>), replayed: true };
        }
        throw new InvalidArgumentsError('mutation-id-conflict: this mutation id names a different caller or payload');
    }
    const receipt = await run();
    await dao.put({
        projectPath,
        mutationId: input.mutationId,
        actor: principal.callerId,
        operation: input.operation,
        digest,
        receiptJson: JSON.stringify(receipt),
        createdAt: Date.now(),
    });
    return { ...receipt, replayed: false };
}

/** Decode one opaque cursor to an offset; malformed cursors are refused. */
function decodePage(cursor: string | undefined): number {
    if (cursor === undefined) return 0;
    const n = Number.parseInt(cursor, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** One page of a filtered list with a stable numeric cursor. */
function paginate<T>(items: readonly T[], cursor: string | undefined): { items: T[]; nextCursor: string | null } {
    const start = decodePage(cursor);
    const page = items.slice(start, start + PAGE_SIZE);
    const nextCursor = start + PAGE_SIZE < items.length ? String(start + PAGE_SIZE) : null;
    return { items: page, nextCursor };
}

// ─── handlers ──────────────────────────────────────────────────────────

/** One handler per `bot_*` descriptor, bound to the shared authenticated services. */
export const dispatch: Record<string, ToolHandler> = {
    bot_list: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const capability = optionalString(args, 'capability');
        const fleet = fleetFor(ctx);
        const members = await fleet.memberAddresses(ctx.cwd);
        const byBot = new Map<string, Record<string, unknown>>();
        for (const member of members) {
            if (!member.enabled || (capability !== undefined && !member.capabilities?.includes(capability))) continue;
            if (!(await managedMemberVisible(member, caller.callerId, (ref) => fleet.managedPolicy(ref)))) continue;
            const key = member.logicalBotId ?? member.localId ?? member.instanceId;
            const entry = byBot.get(key) ?? { logicalBotId: key, eligibleMembers: [] as unknown[], unknownUsage: true };
            (entry.eligibleMembers as unknown[]).push({
                member: member.instanceId,
                memberLocalId: member.localId,
                draining: member.draining === true,
                ...(member.capabilities === undefined ? {} : { capabilities: member.capabilities }),
            });
            byBot.set(key, entry);
        }
        const page = paginate([...byBot.values()], optionalString(args, 'cursor'));
        return {
            bots: page.items.map((bot) => ({
                ...bot,
                freshness: { age: 'unknown', reason: 'no capacity observation recorded' },
            })),
            nextCursor: page.nextCursor,
            caller: caller.callerId,
        };
    },

    bot_inbox_list: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const contextId = optionalString(args, 'contextId');
        const state = optionalString(args, 'state');
        const inbox = ctx.inbox();
        const cursor = optionalString(args, 'cursor');
        let skip = decodePage(cursor);
        const roster = await fleetFor(ctx).memberAddresses(ctx.cwd);
        const messages = inbox.timelineMessages({
            ...(contextId === undefined ? {} : { contextId }),
            ...(state === undefined ? {} : { status: state as never }),
        });
        const visible = [];
        for await (const message of messages) {
            if (!(await visibleMessage(ctx, caller, message, roster))) continue;
            if (skip > 0) {
                skip--;
                continue;
            }
            if (visible.length === PAGE_SIZE)
                return { messages: visible, nextCursor: String(decodePage(cursor) + PAGE_SIZE) };
            visible.push({
                id: message.id,
                from: message.verifiedCallerId ?? message.fromId,
                to: message.toId,
                kind: message.kind,
                status: message.status,
                contextId: message.contextId ?? message.threadId ?? message.id,
                createdAt: message.createdAt,
                summary: message.body.length > 200 ? `${message.body.slice(0, 200)}…` : message.body,
            });
        }
        return { messages: visible, nextCursor: null };
    },

    bot_task_get: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const taskId = requiredString(args, 'taskId');
        const inbox = ctx.inbox();
        const message = await inbox.get(taskId);
        if (message === null || !(await visibleMessage(ctx, caller, message))) {
            // Disclosure-safe: an invisible or missing assignment reads the same.
            throw new InvalidArgumentsError('assignment not found');
        }
        const tasks = taskService(ctx);
        const member = await tasks.resolveMember(message.toId);
        if (member?.instanceId !== message.toId) throw new InvalidArgumentsError('assignment not found');
        const outcome = await tasks.get(member, taskId);
        const projectPath = normalizeProjectPath(ctx.cwd);
        const claim = await new WorkerPullClaimDao(await ctx.getDb()).getByTask(projectPath, taskId);
        const artifacts = await artifactService(ctx).listForTask(taskId, {
            callerId: caller.callerId,
            ...(caller.boundMember === undefined ? {} : { boundMember: (await boundWorker(ctx, caller)).instanceId }),
        });
        return {
            artifacts,
            assignment: {
                id: message.id,
                requester: message.verifiedCallerId ?? message.fromId,
                member: message.toId,
                contextId: message.contextId ?? message.threadId ?? message.id,
                parentAssignmentId: message.parentAssignmentId ?? null,
                wbs: message.wbs ?? null,
                status: outcome?.state ?? message.status,
                kind: message.kind,
            },
            evidence: outcome?.task?.artifacts ?? [],
            progress: {
                revision: claim?.updatedAt ?? message.updatedAt,
                state: claim?.state ?? message.status,
                cancelRequested: claim?.outcome === 'cancel-requested',
            },
            attempts:
                claim === undefined
                    ? []
                    : [
                          {
                              taskId: claim.taskId,
                              state: claim.state,
                              outcome: claim.outcome,
                              attempts: claim.attempts,
                              expiresAt: claim.expiresAt,
                          },
                      ],
        };
    },

    bot_agent_send: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const target = requiredString(args, 'target');
        const messageId = requiredString(args, 'messageId');
        const intent = requiredString(args, 'intent');
        if (!['request', 'notification', 'question', 'answer', 'chat'].includes(intent)) {
            throw new InvalidArgumentsError('intent must be request, notification, question, answer or chat');
        }
        const text = optionalString(args, 'text');
        const artifactRefs = stringArray(args, 'artifactRefs');
        const body = text ?? (artifactRefs === undefined ? '' : artifactRefs.join('\n'));
        if (body === '') throw new InvalidArgumentsError('text or artifactRefs is required');
        const fleet = fleetFor(ctx);
        const members = await fleet.memberAddresses(ctx.cwd);
        let resolved = members.find((member) => member.instanceId === target || member.localId === target);
        let targetDecision: unknown;
        if (resolved === undefined) {
            // G95 1754: a logical bot id resolves deterministically through the capacity-ranked
            // resolver; a pinned busy/denied member or an unavailable group is refused without fallback.
            const pinned = optionalString(args, 'member');
            const workspace = optionalString(args, 'workspace');
            const decision = await fleet.resolveManagedTarget(ctx.cwd, {
                logicalTarget: target,
                messageId,
                callerId: caller.callerId,
                ...(pinned === undefined ? {} : { pinnedMember: pinned }),
                ...(workspace === undefined ? {} : { intendedWorkspace: workspace }),
            });
            targetDecision = { ...decision, replayed: undefined };
            if (decision.selected === null) {
                throw new InvalidArgumentsError(`managed target unavailable: ${decision.reason}`);
            }
            resolved = members.find((member) => member.instanceId === decision.selected);
        }
        if (resolved === undefined || !resolved.enabled) {
            throw new InvalidArgumentsError('destination not found');
        }
        const contextId = optionalString(args, 'contextId');
        const parentAssignmentId = optionalString(args, 'parentAssignmentId');
        const wbs = optionalString(args, 'wbs');
        const tasks = taskService(ctx);
        const outcome = await tasks.send(
            {
                instanceId: resolved.instanceId,
                ...(resolved.localId === undefined ? {} : { localId: resolved.localId }),
                ...(resolved.executor === undefined ? {} : { executor: resolved.executor }),
                ...(resolved.policyRef === undefined ? {} : { policyRef: resolved.policyRef }),
                ...(resolved.pull === true ? { remote: 'pull' as const } : {}),
            },
            {
                messageId,
                from: caller.callerId,
                body,
                kind: intent as never,
                ...(contextId === undefined ? {} : { contextId }),
                ...(parentAssignmentId === undefined ? {} : { parentAssignmentId }),
                ...(wbs === undefined ? {} : { wbs }),
            },
            { verifiedCallerId: caller.callerId },
        );
        if (outcome.metadata.outcome === 'not-started' || outcome.task === undefined) {
            throw new InvalidArgumentsError(
                outcome.metadata.reason ?? 'the request was not accepted by the destination',
            );
        }
        const inbox = ctx.inbox();
        const stored = await inbox.get(outcome.task.id);
        if (intent !== 'request') {
            return {
                message: {
                    id: outcome.task.id,
                    kind: intent,
                    contextId: stored?.contextId ?? outcome.task.contextId,
                    to: resolved.instanceId,
                },
                assignment: null,
            };
        }
        return {
            task: {
                id: outcome.task.id,
                contextId: outcome.task.contextId,
                state: outcome.task.status.state,
                member: resolved.instanceId,
                ...(parentAssignmentId === undefined ? {} : { parentAssignmentId }),
                ...(wbs === undefined ? {} : { wbs }),
            },
            ...(targetDecision === undefined ? {} : { routing: targetDecision }),
        };
    },

    bot_task_checkpoint: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const { instanceId: memberId } = await boundWorker(ctx, caller);
        const taskId = requiredString(args, 'taskId');
        let action = requiredString(args, 'action');
        const service = workerService(ctx);
        const ownerCallerId = caller.callerId;
        let attemptToken: string | undefined;
        if (action !== 'read') {
            const verified = await verifyHandle(ctx, caller, requiredString(args, 'attemptHandle'));
            if (verified.taskId !== taskId) throw forbiddenScopeError('attempt belongs to another task');
            attemptToken = verified.attemptToken;
            if (action === 'heartbeat') return service.heartbeat(taskId, attemptToken, ownerCallerId, memberId);
            if (action === 'cancel' || action === 'confirmCancel') {
                const decision = await managedWorkerAuthorize(ctx)({
                    memberId,
                    callerId: ownerCallerId,
                    intent: 'settle',
                });
                if (decision && !decision.allowed) throw forbiddenScopeError(decision.message);
                if (action === 'cancel') {
                    if (!(await service.requestCancel(memberId, taskId)))
                        throw new InvalidArgumentsError('no active claim');
                } else {
                    await service.confirmCancel({ taskId, evidence: requiredString(args, 'reason') });
                }
                action = 'read';
            }
        }
        const row = await service.providerCheckpoint({
            memberId,
            ownerCallerId,
            taskId,
            action,
            fields: args,
            ...(attemptToken ? { attemptToken } : {}),
        });
        if (!row) return { attempt: null };
        const { attemptToken: secret, ...attempt } = row;
        return { attempt: { ...attempt, attemptHandle: encodeAttemptHandle(memberId, taskId, secret) } };
    },
    bot_artifact_consume: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const { instanceId: recipient } = await boundWorker(ctx, caller);
        const reference = requiredString(args, 'reference');
        const mutationId = requiredString(args, 'mutationId');
        const digest = requiredString(args, 'digest');
        const fleet = fleetFor(ctx);
        const member = (await fleet.memberAddresses(ctx.cwd)).find((m) => m.instanceId === recipient);
        if (!member?.enabled) throw forbiddenScopeError('recipient unavailable');
        if (member.policyRef !== undefined) {
            const decision = authorizeManagedAccess({
                principal: caller.callerId,
                claimedSender: caller.callerId,
                destination: recipient,
                intent: 'settle',
                artifact: 'read',
                policyRef: member.policyRef,
                policy: await fleet.managedPolicy(member.policyRef),
            });
            if (!decision.allowed) throw forbiddenScopeError(decision.message);
        }
        const artifact = await artifactService(ctx).get(reference, {
            callerId: caller.callerId,
            boundMember: recipient,
        });
        if (artifact.recipient !== recipient || artifact.digest !== digest)
            throw new InvalidArgumentsError('wrong artifact recipient or digest');
        const committed = await new BotMutationDao(await ctx.getDb()).consumeArtifact({
            projectPath: normalizeProjectPath(ctx.cwd),
            reference,
            recipient,
            actor: caller.callerId,
            digest,
            mutationId,
            now: Date.now(),
        });
        if (!committed) throw new InvalidArgumentsError('artifact unavailable or already consumed');
        return { consumed: true, mutationId, reference, digest };
    },

    bot_task_claim: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const bound = await boundWorker(ctx, caller);
        const hint = optionalString(args, 'requestHint');
        const lease = await workerService(ctx).claim(bound.instanceId, caller.callerId, hint);
        if (lease === null) return { lease: null };
        return {
            lease: {
                attemptHandle: encodeAttemptHandle(bound.instanceId, lease.taskId, lease.attemptToken),
                runId: lease.runId,
                expiresAt: lease.expiresAt,
                message: {
                    id: lease.message.id,
                    fromId: lease.message.fromId,
                    kind: lease.message.kind,
                    attempts: lease.message.attempts,
                    body: lease.message.body,
                },
            },
        };
    },

    bot_task_progress: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const attemptHandle = requiredString(args, 'attemptHandle');
        const updateId = requiredString(args, 'updateId');
        const progress = optionalString(args, 'progress');
        const waitingReason = optionalString(args, 'waitingReason');
        if (progress === undefined && waitingReason === undefined) {
            throw new InvalidArgumentsError('progress or waitingReason is required');
        }
        const verified = await verifyHandle(ctx, caller, attemptHandle);
        // Reauthorize the bound worker's managed claim intent on every use (including replay).
        const fleet = fleetFor(ctx);
        const policyRef = (await fleet.memberAddresses(ctx.cwd)).find(
            (member) => member.instanceId === verified.instanceId,
        )?.policyRef;
        if (policyRef !== undefined) {
            const decision = authorizeManagedAccess({
                principal: caller.callerId,
                claimedSender: caller.callerId,
                destination: verified.instanceId,
                intent: 'claim',
                policyRef,
                policy: await fleet.managedPolicy(policyRef),
            });
            if (!decision.allowed) throw new InvalidArgumentsError(decision.message);
        }
        return mutationReceipt(
            ctx,
            caller,
            {
                mutationId: updateId,
                operation: 'bot_task_progress',
                payload: { attemptHandle, progress: progress ?? null, waitingReason: waitingReason ?? null },
            },
            async () => {
                const result = await workerService(ctx).progress(
                    verified.taskId,
                    verified.attemptToken,
                    caller.callerId,
                    verified.instanceId,
                );
                return {
                    accepted: true,
                    revision: result.revision,
                    cancelRequested: result.cancelRequested,
                    updateId,
                    ...(progress === undefined ? {} : { progress }),
                    ...(waitingReason === undefined ? {} : { waitingReason }),
                };
            },
        );
    },

    bot_task_complete: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const attemptHandle = requiredString(args, 'attemptHandle');
        const mutationId = requiredString(args, 'mutationId');
        const result = requiredString(args, 'result');
        const references = stringArray(args, 'references') ?? [];
        const verified = await verifyHandle(ctx, caller, attemptHandle);
        return mutationReceipt(
            ctx,
            caller,
            {
                mutationId,
                operation: 'bot_task_complete',
                payload: { attemptHandle, result, references },
            },
            async () => {
                const settled = await workerService(ctx).complete({
                    taskId: verified.taskId,
                    attemptToken: verified.attemptToken,
                    outcome: 'completed',
                    artifacts: references,
                    ownerCallerId: caller.callerId,
                    memberId: verified.instanceId,
                });
                return { taskId: settled.taskId, outcome: settled.outcome, references, result };
            },
        );
    },

    bot_task_fail: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const attemptHandle = requiredString(args, 'attemptHandle');
        const mutationId = requiredString(args, 'mutationId');
        const failure = requiredString(args, 'failure');
        const verified = await verifyHandle(ctx, caller, attemptHandle);
        return mutationReceipt(
            ctx,
            caller,
            {
                mutationId,
                operation: 'bot_task_fail',
                payload: { attemptHandle, failure },
            },
            async () => {
                try {
                    const settled = await workerService(ctx).complete({
                        taskId: verified.taskId,
                        attemptToken: verified.attemptToken,
                        outcome: 'failed',
                        ownerCallerId: caller.callerId,
                        memberId: verified.instanceId,
                    });
                    return { taskId: settled.taskId, outcome: settled.outcome, failure };
                } catch (error) {
                    if (error instanceof WorkerPullError) {
                        throw new InvalidArgumentsError(`[${error.code}] ${error.message}`);
                    }
                    throw error;
                }
            },
        );
    },
    bot_artifact_put: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const taskId = requiredString(args, 'taskId');
        const contentBase64 = requiredString(args, 'contentBase64');
        const digest = requiredString(args, 'digest');
        const mediaType = requiredString(args, 'mediaType');
        const mutationId = requiredString(args, 'mutationId');
        const sizeRaw = requiredString(args, 'size');
        const expiresRaw = requiredString(args, 'expiresAt');
        const size = Number.parseInt(sizeRaw, 10);
        const expiresAt = Number.parseInt(expiresRaw, 10);
        if (!Number.isFinite(size) || !/^\d+$/.test(sizeRaw)) {
            throw new InvalidArgumentsError('size must be a non-negative integer string');
        }
        if (!/^\d+$/.test(expiresRaw) || !Number.isFinite(expiresAt)) {
            throw new InvalidArgumentsError('expiresAt must be an epoch-millisecond string');
        }
        const recipientArg = optionalString(args, 'recipient');
        const inbox = ctx.inbox();
        const message = await inbox.get(taskId);
        if (message === null || !(await visibleMessage(ctx, caller, message))) {
            throw new InvalidArgumentsError('assignment not found');
        }
        const fleet = fleetFor(ctx);
        const members = await fleet.memberAddresses(ctx.cwd);
        let recipient: { instanceId: string } | undefined;
        if (recipientArg !== undefined) {
            recipient = members.find((member) => member.instanceId === recipientArg || member.localId === recipientArg);
            if (recipient === undefined) throw new InvalidArgumentsError('recipient not found');
        }
        // Managed members enforce the policy's artifact write right before storage.
        const destination = members.find((member) => member.instanceId === message.toId);
        if (destination?.policyRef !== undefined) {
            const decision = authorizeManagedAccess({
                principal: caller.callerId,
                claimedSender: caller.callerId,
                destination: message.toId,
                intent: 'request',
                artifact: 'write',
                policyRef: destination.policyRef,
                policy: await fleet.managedPolicy(destination.policyRef),
            });
            if (!decision.allowed) throw new InvalidArgumentsError(decision.message);
        }
        return mutationReceipt(
            ctx,
            caller,
            {
                mutationId,
                operation: 'bot_artifact_put',
                payload: { taskId, recipient: recipientArg ?? null, size, digest, mediaType, expiresAt },
            },
            async () => {
                try {
                    const stored = await artifactService(ctx).put({
                        taskId,
                        creator: caller.callerId,
                        ...(recipient === undefined ? {} : { recipient: recipient.instanceId }),
                        contentBase64,
                        declaredSize: size,
                        digest,
                        mediaType,
                        expiresAt,
                    });
                    return { artifact: stored };
                } catch (error) {
                    if (error instanceof ArtifactExchangeError) {
                        throw new InvalidArgumentsError(`${error.code}: ${error.message}`);
                    }
                    throw error;
                }
            },
            () => {
                const bytes = Buffer.from(contentBase64, 'base64');
                if (
                    bytes.toString('base64') !== contentBase64 ||
                    createHash('sha256').update(bytes).digest('hex') !== digest
                ) {
                    throw new InvalidArgumentsError('mutation-id-conflict: artifact content differs');
                }
            },
        );
    },

    bot_artifact_get: async (ctx, args, principal) => {
        const caller = scopedPrincipal(principal);
        const reference = requiredString(args, 'reference');
        const bound = caller.boundMember === undefined ? undefined : await boundWorker(ctx, caller);
        try {
            const artifact = await artifactService(ctx).get(reference, {
                callerId: caller.callerId,
                ...(bound === undefined ? {} : { boundMember: bound.instanceId }),
            });
            return { artifact };
        } catch (error) {
            if (error instanceof ArtifactExchangeError) {
                throw new InvalidArgumentsError(`${error.code}: ${error.message}`);
            }
            throw error;
        }
    },
};
