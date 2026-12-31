import { join } from 'node:path';
import {
    type A2aContinuationRequest,
    type A2aMember,
    A2aMemberTransport,
    A2aTaskService,
    a2aMemberLane,
    a2aMutationReason,
    acceptsRow,
    type CallerPrincipal,
    createA2aContinuationReceiver,
    createA2aLocalContinuationReceiver,
    createWorkerPullService,
    envProjectCardRefResolver,
    FleetService,
    findSpurOpRow,
    hasCallerScope,
    namesOperation,
    normalizeProjectPath,
    ProjectRegistry,
    parseTesting,
    type ResolvedFleetMember,
    readVerdict,
    resolveCallerToken,
    SPUR_OP_MEDIA_TYPE,
    type SpurOp,
    type SpurOpDoneDeps,
    validateSpurOp,
    WorkerPullError,
    workForRow,
} from '@gobing-ai/spur-app';
import { buildConfigFromEnv } from '@gobing-ai/spur-config';
import { isLocalHost, resolveProjectGatewayUrl } from '@gobing-ai/spur-config/loader';
import { MarkdownDocument } from '@gobing-ai/spur-domain';
import type { Context, Hono } from 'hono';
import type { ServerContext } from '../../context';
import {
    bearerEnv,
    bearerGuard,
    bootstrapMachineLocalToken,
    listenerAuthSettings,
} from '../../middleware/bearer-guard';
import { managedAudit, managedMemberVisible, managedPolicyResolver, managedWorkerAuthorize } from '../managed-access';
import type { ServerModule } from '../types';
import { a2aError, cardOrigin, dataPart, textParts } from './projection';

/**
 * `spur self serve` binds A2A over HTTP (feature G9 task 1336; G81 1510 moved the task logic out).
 *
 * This module is the transport only: route shape, bearer auth, forwarded-header interpretation and
 * the protocol error envelopes. Every task operation — send, get, cancel, card — belongs to
 * `A2aTaskService` in `@gobing-ai/spur-app`, so a local caller (`spur agent run`, a workflow
 * `agent.run`, a strategy tick) reaches the same code without an HTTP request and there is exactly
 * one projection of the inbox and `coordination_runs`.
 *
 * Off by default (R1): with `server.a2a.enabled` false no route is mounted at all, so the four
 * paths below answer 404 like any other unknown path.
 */

/** Paths, as the HTTP+JSON binding defines them (`google.api.http` annotations of a2a.proto). */
const CARD_SUFFIX = '.well-known/agent-card.json';
const SEND_PATH = 'message:send';
const CANCEL_SUFFIX = ':cancel';

/** The canonical gateway base for a direct-root card, or undefined when no local prefix exists. */
function localCardOrigin(ctx: ServerContext): string | undefined {
    const entry = new ProjectRegistry()
        .peek()
        .projects.find(
            (candidate) =>
                isLocalHost(candidate.host) && normalizeProjectPath(candidate.path) === normalizeProjectPath(ctx.cwd),
        );
    if (entry === undefined) return undefined;
    const server = buildConfigFromEnv(bearerEnv(ctx)).server;
    return resolveProjectGatewayUrl(entry, { host: server.host, port: server.gateway.port }, '') ?? undefined;
}

/** The fleet seam the inbox module uses: an injected `fleetService()` wins, else resolve locally. */
interface FleetSeams {
    listFleetMembers?(projectPath: string): Promise<ResolvedFleetMember[]>;
    memberAddresses(projectPath: string): Promise<
        {
            instanceId: string;
            localId?: string;
            executor?: string;
            enabled: boolean;
            policyRef?: string;
            remote?: true;
            role?: string;
            purpose?: string;
            accepts?: readonly string[];
        }[]
    >;
    /** G95 1748: fresh claim eligibility for a member instance (drain fence). */
    memberClaimEligible?(projectPath: string, instanceId: string): Promise<boolean>;
    /** G95 1754: deterministic managed logical-target resolution (capacity-ranked). */
    resolveManagedTarget?(
        projectPath: string,
        request: import('@gobing-ai/spur-app').ResolveManagedTargetRequest,
    ): Promise<import('@gobing-ai/spur-app').ManagedTargetDecision>;
}

/** G95 1748: fresh claim eligibility (drain fence) for the worker-pull claim path. */
function claimEligibleOver(ctx: ServerContext): (instanceId: string) => Promise<boolean> {
    const injected = (ctx as unknown as { fleetService?: () => FleetSeams }).fleetService;
    const seams: FleetSeams =
        typeof injected === 'function'
            ? injected.call(ctx)
            : new FleetService({
                  fs: ctx.fs,
                  ...(ctx.reloadAgentConfig === undefined
                      ? {}
                      : { reloadAgentConfig: ctx.reloadAgentConfig.bind(ctx) }),
                  openDb: ctx.getDb.bind(ctx),
              });
    return async (instanceId) => (await seams.memberClaimEligible?.(ctx.cwd, instanceId)) ?? true;
}

/** G95 1754: resolve a logical managed target through the fleet declaration seams. */
async function resolveManagedTargetOver(
    ctx: ServerContext,
    request: import('@gobing-ai/spur-app').ResolveManagedTargetRequest,
): Promise<import('@gobing-ai/spur-app').ManagedTargetDecision | null> {
    const fallback = new FleetService({
        fs: ctx.fs,
        ...(ctx.reloadAgentConfig === undefined ? {} : { reloadAgentConfig: ctx.reloadAgentConfig.bind(ctx) }),
        openDb: ctx.getDb.bind(ctx),
        ...(ctx.capacityObservations === undefined ? {} : { capacityObservations: ctx.capacityObservations }),
    });
    const seams = fleetOver(ctx, fallback);
    if (seams.resolveManagedTarget === undefined) return null;
    return seams.resolveManagedTarget(ctx.cwd, request);
}

/** G95 1752: true when the member is source-owned (has a managed policyRef). */
function managedMemberOver(ctx: ServerContext): (instanceId: string) => Promise<boolean> {
    const injected = (ctx as unknown as { fleetService?: () => FleetSeams }).fleetService;
    const seams: FleetSeams =
        typeof injected === 'function'
            ? injected.call(ctx)
            : new FleetService({
                  fs: ctx.fs,
                  ...(ctx.reloadAgentConfig === undefined
                      ? {}
                      : { reloadAgentConfig: ctx.reloadAgentConfig.bind(ctx) }),
                  openDb: ctx.getDb.bind(ctx),
              });
    return async (instanceId) => {
        const members = await seams.memberAddresses(ctx.cwd);
        return members.find((member) => member.instanceId === instanceId)?.policyRef !== undefined;
    };
}

function fleetOver(ctx: ServerContext, fallback: FleetSeams): FleetSeams {
    const injected = (ctx as unknown as { fleetService?: () => FleetSeams }).fleetService;
    if (typeof injected === 'function') return injected.call(ctx);
    return fallback;
}

/** The listener switch; the unified operator token authenticates it (G94). */
function a2aSettings(ctx: ServerContext): { enabled: boolean } {
    // Embedded/test contexts may omit bootConfig; that is the default-off case, never a crash.
    const a2a = typeof ctx.bootConfig === 'function' ? ctx.bootConfig()?.a2a : undefined;
    return { enabled: a2a?.enabled === true };
}

/** The `## Review` body of one task file, or null when the section is absent or a placeholder. */
function reviewSection(content: string): string | null {
    const section = MarkdownDocument.parse(content, 'task').getSection('Review');
    const body = (section ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
    return body === '' ? null : body;
}

/**
 * The corpus readers `evaluateSpurOpDone` needs (1582). Each reader degrades to "not done" instead
 * of throwing, so an unreadable corpus never reports work as complete.
 */
export function buildOpDoneDeps(ctx: ServerContext): SpurOpDoneDeps | undefined {
    return {
        taskStatus: async (wbs) => {
            try {
                return (await ctx.taskService().show(wbs)).status;
            } catch {
                return null;
            }
        },
        taskReady: async (wbs) => {
            const check = ctx.checkService?.();
            if (check === undefined) return false;
            try {
                const shown = await ctx.taskService().show(wbs);
                return (await check.check(shown.filePath, wbs, { asStatus: 'todo' })).pass === true;
            } catch {
                return false;
            }
        },
        verdictPass: async (wbs) => {
            const path = join(ctx.runDir, `${wbs}-verdict.json`);
            if (await ctx.fs.exists(path)) {
                const verdict = await readVerdict(ctx.fs, path, wbs);
                return verdict.wbs === wbs && verdict.verdict === 'PASS';
            }
            // Landed tasks retain Testing evidence when the local run artifact no longer exists.
            const recorded = parseTesting((await ctx.taskService().show(wbs)).content, wbs);
            return recorded.kind === 'valid' && recorded.verdict.verdict === 'PASS';
        },
        reviewWritten: async (wbs) => {
            try {
                return reviewSection((await ctx.taskService().show(wbs)).content) !== null;
            } catch {
                return false;
            }
        },
        featureHasBacklog: async (featureId) => {
            const tasks = await ctx.taskService().list({ featureId });
            return tasks.some((task) => task.status === 'backlog');
        },
    };
}

/**
 * The task service over this server's ports. Member resolution reads the fleet declaration and
 * keeps only enabled members, so a disabled member is not addressable over the wire.
 */
function taskService(ctx: ServerContext) {
    const continuation = (
        ctx as unknown as {
            a2aContinueTask?: (request: A2aContinuationRequest) => Promise<void>;
        }
    ).a2aContinueTask;
    const getDb = ctx.getDb.bind(ctx);
    const reloadAgentConfig = ctx.reloadAgentConfig?.bind(ctx);
    const fleet = new FleetService({
        output: {
            write: ctx.logger.info.bind(ctx.logger),
            error: ctx.logger.warn.bind(ctx.logger),
        },
        fs: ctx.fs,
        ...(reloadAgentConfig === undefined ? {} : { reloadAgentConfig }),
        openDb: getDb,
    });
    const transport = new A2aMemberTransport({
        cwd: ctx.cwd,
        fs: ctx.fs,
        getDb,
        env: bearerEnv(ctx),
        cardRefs: envProjectCardRefResolver({ env: bearerEnv(ctx) }),
        // 1667 R2: outbound A2A calls from the listener's own continuation are counted on the
        // server bus (already tapped to the ledger), so inbound and outbound both reach it.
        ...(typeof ctx.eventBus === 'function' ? { events: ctx.eventBus() } : {}),
    });
    const productionContinuation = createA2aContinuationReceiver({
        getDb,
        members: fleet.listFleetMembers.bind(fleet, ctx.cwd),
        transport,
        local: createA2aLocalContinuationReceiver({
            fs: ctx.fs,
            runDir: ctx.runDir,
            getDb,
            workflow: {
                continuePaused: (runId, options) =>
                    ctx.workflowService().memberContinuation().continuePaused(runId, options),
                pendingGate: (runId) => ctx.workflowService().memberContinuation().pendingGate(runId),
                workspacePath: (runId) => ctx.workflowService().memberContinuation().workspacePath(runId),
            },
        }),
    });
    // 1582: the corpus is the only definition of done, so the projection reads it through the
    // services this context already owns. A context that cannot read a fact reports it as not done.
    const opDone = buildOpDoneDeps(ctx);
    const tasks = new A2aTaskService({
        getDb,
        fs: ctx.fs,
        runDir: ctx.runDir,
        cwd: ctx.cwd,
        managedPolicy: managedPolicyResolver(ctx),
        onAccessDenied: managedAudit(ctx),
        members: async () =>
            (await fleetOver(ctx, fleet).memberAddresses(ctx.cwd))
                .filter((member) => member.enabled)
                .map(
                    (member): A2aMember => ({
                        instanceId: member.instanceId,
                        ...(member.localId === undefined ? {} : { localId: member.localId }),
                        ...(member.executor === undefined ? {} : { executor: member.executor }),
                        ...(member.role === undefined ? {} : { role: member.role }),
                        ...(member.purpose === undefined ? {} : { purpose: member.purpose }),
                        // 1581 R2/R4: the allowlist is enforced by THIS receiver, so the served
                        // member must carry what the declaration said.
                        ...(member.accepts === undefined ? {} : { accepts: member.accepts }),
                        ...(member.policyRef === undefined ? {} : { policyRef: member.policyRef }),
                        ...('pull' in member && member.pull === true ? { remote: 'pull' as const } : {}),
                    }),
                ),
        // One shared refusal/accept/replay/conflict event across the CLI and the wire (1376 R4).
        onRequest: (event) => ctx.eventBus().emit('a2a.message.received', event),
        // Tests/embedders may override the receiver, but the real server always binds the
        // persisted coordination row to the nested A2A transport before answering a task.
        continueTask: continuation ?? productionContinuation,
        ...(opDone === undefined ? {} : { opDone }),
    });
    return {
        tasks,
        async runnableMembers(): Promise<Set<string> | undefined> {
            const members = await fleetOver(ctx, fleet).listFleetMembers?.(ctx.cwd);
            return members === undefined
                ? undefined
                : new Set(
                      members
                          .filter(
                              (item) =>
                                  item.enabled &&
                                  (item.executor !== '' || item.a2a !== undefined || item.project !== undefined),
                          )
                          .map((item) => item.instanceId),
                  );
        },
        async writeFenced(instanceId: string): Promise<boolean> {
            const config = typeof ctx.reloadAgentConfig === 'function' ? await ctx.reloadAgentConfig() : ctx.spurConfig;
            const declaration = config?.agent?.fleet;
            if (declaration?.maxWriters === undefined) return false;
            const address = (await fleetOver(ctx, fleet).memberAddresses(ctx.cwd)).find(
                (member) => member.instanceId === instanceId && member.enabled && !member.remote,
            );
            return address !== undefined && (await a2aMemberLane(ctx.cwd, declaration, address.localId)) !== null;
        },
    };
}

/** Read the JSON body, mapping a malformed one to `null` (the caller answers INVALID_ARGUMENT). */
async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
    try {
        const body = await c.req.json();
        return typeof body === 'object' && body !== null && !Array.isArray(body)
            ? (body as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

/** True when the principal is a scoped caller credential (not the legacy operator, not anonymous). */
function isScopedA2aPrincipal(principal: CallerPrincipal): boolean {
    return principal.anonymous !== true && principal.legacyOperator !== true;
}

/** The A2A listener module: mounts nothing unless `server.a2a.enabled` is on (R1). */
export const a2aModule: ServerModule = {
    name: 'a2a',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        if (!ctx) return;
        const settings = a2aSettings(ctx);
        // R1: off by default. No route, no handler, no path — the surface does not exist.
        if (!settings.enabled) return;
        const env = bearerEnv(ctx);
        const authSettings = listenerAuthSettings(ctx, env);
        const warn = (message: string, detail?: Record<string, unknown>): void => {
            if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(message, detail);
        };
        bootstrapMachineLocalToken(env, warn);
        // R6: every route below the card is bearer-only, and the check precedes any write — the
        // shared guard (task 1375) carries the a2a realm and envelope; this module keeps the
        // mount-time warning and the per-route call. 1421 R3: the Agent Card is the ONE public
        // route, because a client must discover a member before it holds a token; nothing else
        // may skip `authorize`.
        const guard = bearerGuard({
            realm: 'spur-a2a',
            tokenEnv: authSettings.tokenEnv,
            env,
            targetProject: normalizeProjectPath(ctx.cwd),
            listenerLoopback: authSettings.listenerLoopback,
            unauthenticated: () => a2aError(401, 'UNAUTHENTICATED', 'a bearer token is required'),
            unconfigured: () =>
                a2aError(
                    500,
                    'INTERNAL',
                    'the A2A listener has no token configured; set the variable named by server.auth.tokenEnv',
                ),
            forbidden: (message) => Response.json(a2aError(403, 'PERMISSION_DENIED', message), { status: 403 }),
            onDenied: ({ reason, path }) => {
                // A partial context (test slice, older embedding) may carry no bus; observability
                // must never turn a 401 into a 500.
                ctx.eventBus?.()?.emit('auth.denied', { surface: 'a2a', reason, path });
            },
            // 1656 R2: machine-local per-caller credentials resolve on every request.
            resolveCaller: (token) => resolveCallerToken(token),
        });
        // Enabled with an unreadable token variable is a misconfiguration, and mounting a surface
        // that refuses everyone is still better than a 404 the operator cannot tell from "off".
        if (guard.configured === false) {
            ctx.logger.warn('a2a listener enabled but its token variable is unset; every request will be refused', {
                variable: authSettings.tokenEnv ?? '(server.auth.tokenEnv is not configured)',
            });
        }
        const authenticated = guard.configured;
        /**
         * 1656 R2: every non-card route authenticates and a scoped caller must hold `a2a:send`.
         * The legacy operator keeps its existing access; the verified principal is never derived
         * from a request header.
         */
        const authorizeA2a = (c: Context): Response | null => {
            const auth = guard.authenticate(c);
            if (auth.denied !== null) return auth.denied;
            const principal = auth.principal;
            if (principal !== null && isScopedA2aPrincipal(principal) && !hasCallerScope(principal, 'a2a:send')) {
                return c.json(a2aError(403, 'PERMISSION_DENIED', 'caller credential has no a2a:send scope'), 403);
            }
            if (principal !== null && isScopedA2aPrincipal(principal)) {
                ctx.eventBus?.()?.emit('auth.granted', {
                    surface: 'a2a',
                    callerId: principal.callerId,
                    path: c.req.path,
                });
            }
            return null;
        };
        const authorize = authorizeA2a;
        const { tasks, runnableMembers, writeFenced } = taskService(ctx);

        type InboundA2aOperation = 'card' | 'send' | 'get' | 'cancel';
        type A2aRequestOutcome = 'success' | 'failed' | 'refused' | 'cancelled' | 'unknown';
        /** Bounded safe member label: member ids/instanceIds only, never a URL or free text. */
        const safeMemberLabel = (value: string | undefined): string | undefined =>
            value !== undefined && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) ? value : undefined;
        const outcomeForStatus = (status: number): A2aRequestOutcome => {
            if (status >= 200 && status < 300) return 'success';
            if (status === 401 || status === 403) return 'refused';
            return 'failed';
        };
        /**
         * 1667 R1: one cataloged `a2a.request.completed` per supported inbound route completion,
         * including authorization refusals (401/403 -> refused). Best-effort: a missing or throwing
         * bus never changes the HTTP response. Worker pull-lane extension routes stay outside this
         * wrapper (they are not A2A protocol operations).
         */
        const observed = (
            operation: InboundA2aOperation,
            handler: (c: Context, noteMember: (member: string) => void) => Promise<Response>,
        ) => {
            return async (c: Context): Promise<Response> => {
                const startedAt = performance.now();
                let memberLabel = safeMemberLabel(c.req.param('member'));
                let statusCode: number | undefined;
                let outcome: A2aRequestOutcome = 'unknown';
                try {
                    const response = await handler(c, (member) => {
                        memberLabel = safeMemberLabel(member) ?? memberLabel;
                    });
                    statusCode = response.status;
                    outcome = outcomeForStatus(response.status);
                    return response;
                } catch (error) {
                    outcome = c.req.raw.signal.aborted ? 'cancelled' : 'failed';
                    throw error;
                } finally {
                    const payload: Record<string, unknown> = {
                        direction: 'inbound',
                        operation,
                        outcome,
                        durationMs: Math.round(performance.now() - startedAt),
                        ...(memberLabel === undefined ? {} : { member: memberLabel }),
                        ...(statusCode === undefined ? {} : { statusCode }),
                    };
                    try {
                        await ctx.eventBus?.()?.emit('a2a.request.completed', payload);
                    } catch (error) {
                        ctx.logger.warn('a2a event emit failed', {
                            name: 'a2a.request.completed',
                            error: error instanceof Error ? error.message : String(error),
                        });
                    }
                }
            };
        };

        app.get(
            `/a2a/members/:member/${CARD_SUFFIX}`,
            observed('card', async (c, noteMember) => {
                // 1421 R3: public by design (the one route with no `authorize`). It exposes only
                // declared identity — never a token value, a run state or a message body.
                const segment = c.req.param('member');
                const member = await tasks.resolveMember(segment);
                if (member === null) return notFoundMember(segment);
                noteMember(member.instanceId);
                const origin = cardOrigin(
                    {
                        host: c.req.header('x-forwarded-host'),
                        prefix: c.req.header('x-forwarded-prefix'),
                        proto: c.req.header('x-forwarded-proto'),
                    },
                    localCardOrigin(ctx) ?? new URL(c.req.url).origin,
                );
                return c.json(tasks.card(member, origin, await writeFenced(member.instanceId), authenticated));
            }),
        );

        const send = async (c: Context, noteMember: (member: string) => void): Promise<Response> => {
            const denied = authorize(c);
            if (denied !== null) return denied;
            // 1656 R2: attribution comes from the verified principal, never a request header/body.
            const sender = guard.authenticate(c).principal;
            const attributedFrom = sender !== null && isScopedA2aPrincipal(sender) ? sender.callerId : 'a2a';
            const segment = c.req.param('member');
            let member = await tasks.resolveMember(segment);
            if (member !== null) noteMember(member.instanceId);
            const body = await readJson(c);
            const message = body?.message as Record<string, unknown> | undefined;
            const messageId = typeof message?.messageId === 'string' ? message.messageId.trim() : '';
            const text = textParts(message?.parts);
            // 1580 R4: a SpurOp data part carries the work; the text part is display only and
            // therefore optional beside it. Every other message keeps requiring text.
            const op = dataPart(message?.parts, SPUR_OP_MEDIA_TYPE);
            const intent = message?.intent;
            if (
                intent !== undefined &&
                intent !== 'request' &&
                (op !== null ||
                    (intent !== 'notification' && intent !== 'question' && intent !== 'answer' && intent !== 'chat'))
            ) {
                return c.json(a2aError(400, 'INVALID_ARGUMENT', 'Invalid intent for this message'), 400);
            }
            if (messageId === '' || (text === '' && op === null)) {
                return c.json(
                    a2aError(
                        400,
                        'INVALID_ARGUMENT',
                        'message.messageId and at least one text part or a SpurOp data part are required',
                    ),
                    400,
                );
            }
            // G95 1754: a logical target (managed group id) resolves deterministically through the
            // capacity-ranked resolver; an unavailable/denied/busy target refuses without a fallback.
            if (member === null && segment !== undefined) {
                const target = (() => {
                    try {
                        return decodeURIComponent(segment);
                    } catch {
                        return segment;
                    }
                })();
                const decision = await resolveManagedTargetOver(ctx, {
                    logicalTarget: target,
                    messageId,
                    callerId: attributedFrom,
                });
                if (decision === null || decision.reason === 'not-a-target') return notFoundMember(segment);
                if (decision.selected === null) {
                    return c.json(
                        a2aError(
                            409,
                            'FAILED_PRECONDITION',
                            `managed target "${target}" is unavailable (${decision.reason})`,
                            { reason: decision.reason },
                        ),
                        409,
                    );
                }
                member = await tasks.resolveMember(decision.selected);
                if (member === null) return notFoundMember(segment);
                noteMember(member.instanceId);
            }
            // 1580 R2/R4: validate at the boundary first, so a malformed op answers its own code
            // (`op.unregistered` / `op.invalid`) rather than a later guard's reason.
            let spurOp: SpurOp | null = null;
            if (op !== null) {
                const validated = validateSpurOp(op);
                if (!validated.ok) {
                    return c.json(
                        a2aError(400, 'INVALID_ARGUMENT', `${validated.code}: ${validated.reason}`, {
                            reason: validated.code === 'op.unregistered' ? 'OP_UNREGISTERED' : 'OP_INVALID',
                        }),
                        400,
                    );
                }
                spurOp = validated.op;
            }
            if (spurOp?.payload?.vars?.gtdWriterBase !== undefined && (!authenticated || segment === undefined)) {
                return c.json(
                    a2aError(400, 'FAILED_PRECONDITION', 'GTD writes require an authenticated named receiver'),
                    400,
                );
            }
            // A pipeline-internal row (stage.run) is never dispatchable over the wire: its work
            // item is local evidence, so a remote caller cannot name it (1580 R4).
            const internalRow = spurOp === null ? undefined : findSpurOpRow(spurOp.type, spurOp.action);
            if (internalRow?.internal === true) {
                return c.json(
                    a2aError(
                        400,
                        'INVALID_ARGUMENT',
                        `operation ${internalRow.type}.${internalRow.action} is pipeline-internal and cannot be sent over HTTP`,
                        { reason: 'OP_INTERNAL' },
                    ),
                    400,
                );
            }
            if (segment === undefined && (internalRow === undefined || message?.taskId !== undefined)) {
                return c.json(a2aError(400, 'INVALID_ARGUMENT', 'Project send requires an initial SpurOp'), 400);
            }
            const pinned = spurOp?.to;
            if (pinned !== undefined) {
                const target = await tasks.resolveMember(pinned);
                if (target === null) return notFoundMember(pinned);
                if (member !== null && member.instanceId !== target.instanceId) {
                    return c.json(
                        a2aError(
                            400,
                            'INVALID_ARGUMENT',
                            `Operation target ${pinned} disagrees with the member address`,
                        ),
                        400,
                    );
                }
                member = target;
                noteMember(member.instanceId);
            }
            const work = internalRow === undefined ? undefined : workForRow(internalRow);
            const skipped: Array<{ member: string; reason: string }> = [];
            if (member === null && internalRow !== undefined) {
                const operation = `${internalRow.type}.${internalRow.action}`;
                const runnable = await runnableMembers();
                for (const candidate of await tasks.members()) {
                    if (candidate.role !== internalRow.role) continue;
                    if (!acceptsRow(candidate.accepts, internalRow)) {
                        skipped.push({ member: candidate.instanceId, reason: `does not accept ${operation}` });
                        continue;
                    }
                    if (runnable !== undefined && !runnable.has(candidate.instanceId)) {
                        skipped.push({ member: candidate.instanceId, reason: 'no resolved executor or peer address' });
                        continue;
                    }
                    if (work !== undefined && !(await writeFenced(candidate.instanceId))) {
                        skipped.push({ member: candidate.instanceId, reason: 'no fenced write lane' });
                        continue;
                    }
                    member = candidate;
                    noteMember(member.instanceId);
                    break;
                }
            }
            if (member === null) {
                const reason = skipped.map((entry) => `${entry.member} ${entry.reason}`).join(', ');
                return c.json(
                    a2aError(
                        400,
                        'FAILED_PRECONDITION',
                        `No eligible fleet member for ${internalRow?.role ?? 'operation'}${reason === '' ? '' : ` (${reason})`}`,
                    ),
                    400,
                );
            }
            // 1581 R4: the receiver's allowlist is answered first, so a member that does not want
            // the action hears that — not a mutation reason about work it never accepted.
            if (internalRow !== undefined && !acceptsRow(member.accepts, internalRow)) {
                return c.json(
                    a2aError(
                        400,
                        'FAILED_PRECONDITION',
                        `member "${member.instanceId}" does not accept ${internalRow.type}.${internalRow.action}`,
                        {
                            reason: 'OP_NOT_ACCEPTED',
                            metadata: { operation: `${internalRow.type}.${internalRow.action}` },
                        },
                    ),
                    400,
                );
            }
            // 1581 R5: the wire is a cross-machine path, so a code-shaped row needs a tree this
            // member actually fences. `writeFenced` is false for any remote member, which keeps a
            // peer read-only. A managed pull member is the exception: its trusted policy naming the
            // operation itself is the write grant, and the member owns its own tree.
            if (work !== undefined && internalRow !== undefined) {
                const granted =
                    member.remote === 'pull' &&
                    member.policyRef !== undefined &&
                    namesOperation(
                        await managedPolicyResolver(ctx)(member.policyRef),
                        `${internalRow.type}.${internalRow.action}`,
                    );
                const mutation = a2aMutationReason(work, granted || (await writeFenced(member.instanceId)));
                if (mutation !== null) {
                    return c.json(
                        a2aError(400, 'FAILED_PRECONDITION', mutation, {
                            reason: 'OP_NOT_WRITABLE',
                            metadata: { operation: `${internalRow?.type}.${internalRow?.action}` },
                        }),
                        400,
                    );
                }
            }
            try {
                const outcome = await tasks.send(
                    member,
                    {
                        messageId,
                        from: attributedFrom,
                        ...(intent === undefined ? {} : { kind: intent }),
                        body: text,
                        ...(spurOp === null ? {} : { op: spurOp }),
                        ...(message?.taskId === undefined ? {} : { taskId: message.taskId as string }),
                        ...(message?.contextId === undefined ? {} : { contextId: message.contextId as string }),
                        // G95 1749/1750: parent assignment and project-qualified WBS links are separate
                        // from the paused-task continuation link in `taskId`.
                        ...(typeof message?.parentAssignmentId === 'string'
                            ? { parentAssignmentId: message.parentAssignmentId }
                            : {}),
                        ...(typeof message?.wbs === 'string' ? { wbs: message.wbs } : {}),
                    },
                    {
                        ...(sender === null || sender.anonymous === true ? {} : { verifiedCallerId: sender.callerId }),
                        requestKey: segment === undefined ? `a2a::${messageId}` : tasks.requestKey(member, messageId),
                    },
                );
                // 1377 R2/R4: ids and the inbox's own dedup truth only — never the body text.
                return c.json({
                    task: outcome.task ?? null,
                    ...(segment === undefined ? { routing: { member: member.instanceId, skipped } } : {}),
                });
            } catch (error) {
                if (error instanceof Error && error.name === 'ValidationError') {
                    return c.json(a2aError(400, 'INVALID_ARGUMENT', error.message), 400);
                }
                if (error instanceof Error && error.name === 'RequestKeyConflictError') {
                    // A replay is a benign client retry; a conflict is a client bug — distinct signals.
                    return c.json(
                        a2aError(409, 'ALREADY_EXISTS', error.message, {
                            reason: 'REQUEST_KEY_CONFLICT',
                            metadata: { messageId },
                        }),
                        409,
                    );
                }
                throw error;
            }
        };
        app.post(`/a2a/${SEND_PATH}`, observed('send', send));
        app.post(`/a2a/members/:member/${SEND_PATH}`, observed('send', send));

        app.get(
            '/a2a/members/:member/tasks/:id',
            observed('get', async (c, noteMember) => {
                const denied = authorize(c);
                if (denied !== null) return denied;
                const segment = c.req.param('member');
                const member = await tasks.resolveMember(segment);
                if (
                    member === null ||
                    !(await managedMemberVisible(
                        member,
                        guard.authenticate(c).principal?.callerId ?? '',
                        managedPolicyResolver(ctx),
                    ))
                )
                    return notFoundMember(segment);
                noteMember(member.instanceId);
                const id = c.req.param('id') ?? '';
                const outcome = await tasks.get(member, id);
                if (outcome?.task === undefined) return notFoundTask(id);
                return c.json(outcome.task);
            }),
        );

        // `POST /tasks/{id}:cancel` — the trailing `:cancel` is a literal of the A2A binding, so
        // the whole `{id}:cancel` token arrives as one segment.
        app.post(
            '/a2a/members/:member/tasks/:target',
            observed('cancel', async (c, noteMember) => {
                const denied = authorize(c);
                if (denied !== null) return denied;
                const segment = c.req.param('member');
                const member = await tasks.resolveMember(segment);
                if (
                    member === null ||
                    !(await managedMemberVisible(
                        member,
                        guard.authenticate(c).principal?.callerId ?? '',
                        managedPolicyResolver(ctx),
                    ))
                )
                    return notFoundMember(segment);
                noteMember(member.instanceId);
                const target = c.req.param('target') ?? '';
                if (!target.endsWith(CANCEL_SUFFIX)) return notFoundTask(target);
                const taskId = target.slice(0, -CANCEL_SUFFIX.length);
                const actor = guard.authenticate(c).principal;
                const canceled = await tasks.cancel(
                    member,
                    taskId,
                    actor !== null && isScopedA2aPrincipal(actor) ? { verifiedCallerId: actor.callerId } : {},
                );
                if (!canceled.ok) {
                    // Only a RUNNING run can be stopped (1422 R1). A queued request has no child to
                    // signal, and the member loop owns claiming it — recording a cancel intent would
                    // promise a stop we cannot deliver, so it is refused instead of faked.
                    if (canceled.refusal.state === 'TASK_STATE_UNSPECIFIED') return notFoundTask(taskId);
                    return c.json(
                        a2aError(
                            400,
                            'FAILED_PRECONDITION',
                            `task ${taskId} has no run in progress (${canceled.refusal.state})`,
                            {
                                reason: 'TASK_NOT_CANCELABLE',
                                metadata: { taskId, state: canceled.refusal.state },
                            },
                        ),
                        400,
                    );
                }
                // 1377 R3 / 1422 R4: `runStopped` separates "intent recorded" from "child actually
                // stopped", and `runId` names the run the Board has to look up.
                ctx.eventBus().emit('a2a.task.cancelled', {
                    member: member.instanceId,
                    taskId,
                    runId: canceled.outcome.metadata.runId ?? null,
                    runStopped: canceled.outcome.metadata.runStopped === true,
                });
                const task = canceled.outcome.task;
                if (task === undefined) return notFoundTask(taskId);
                return c.json({
                    ...task,
                    metadata: { ...task.metadata, runStopped: canceled.outcome.metadata.runStopped },
                });
            }),
        );

        // ── 1656 R3: Spur pull-lane worker extension (not standard A2A methods) ──
        // The worker identity derives from the verified bearer plus its exact member binding;
        // anonymous/loopback callers can never claim, heartbeat or complete.
        const authorizeWorker = async (
            c: Context,
            memberSegment: string | undefined,
        ): Promise<{ denied: Response } | { principal: CallerPrincipal; member: { instanceId: string } }> => {
            const auth = guard.authenticate(c);
            if (auth.denied !== null) return { denied: auth.denied };
            const principal = auth.principal;
            if (principal === null || principal.anonymous === true) {
                return {
                    denied: c.json(
                        a2aError(403, 'PERMISSION_DENIED', 'anonymous callers cannot use the worker lane'),
                        403,
                    ),
                };
            }
            if (!hasCallerScope(principal, 'worker') || principal.boundMember === undefined) {
                return {
                    denied: c.json(
                        a2aError(
                            403,
                            'PERMISSION_DENIED',
                            'worker routes require a worker-scoped credential bound to a member',
                        ),
                        403,
                    ),
                };
            }
            if (normalizeProjectPath(principal.boundMember.project) !== normalizeProjectPath(ctx.cwd)) {
                return {
                    denied: c.json(
                        a2aError(403, 'PERMISSION_DENIED', 'caller credential is bound to another project'),
                        403,
                    ),
                };
            }
            const member = await tasks.resolveMember(memberSegment);
            if (member === null) return { denied: notFoundMember(memberSegment) };
            if (member.localId !== principal.boundMember.member && member.instanceId !== principal.boundMember.member) {
                return {
                    denied: c.json(
                        a2aError(
                            403,
                            'PERMISSION_DENIED',
                            `caller credential is not bound to member ${member.instanceId}`,
                        ),
                        403,
                    ),
                };
            }
            return { principal, member: { instanceId: member.instanceId } };
        };
        const workerPull = () =>
            createWorkerPullService({
                getDb: () => ctx.getDb(),
                projectPath: ctx.cwd,
                inbox: ctx.inbox(),
                // G95 1748: a draining source-owned member accepts no new claim (rechecked under the member lock).
                claimEligible: claimEligibleOver(ctx),
                authorize: managedWorkerAuthorize(ctx),
                isManaged: managedMemberOver(ctx),
            });

        app.post('/a2a/members/:member/worker/claim', async (c) => {
            const gate = await authorizeWorker(c, c.req.param('member'));
            if ('denied' in gate) return gate.denied;
            const lease = await workerPull().claim(gate.member.instanceId, gate.principal.callerId);
            return c.json({ lease });
        });
        app.post('/a2a/members/:member/worker/heartbeat', async (c) => {
            const gate = await authorizeWorker(c, c.req.param('member'));
            if ('denied' in gate) return gate.denied;
            const body = await readJson(c);
            const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
            const attemptToken = typeof body?.attemptToken === 'string' ? body.attemptToken : '';
            if (taskId === '' || attemptToken === '') {
                return c.json(a2aError(400, 'INVALID_ARGUMENT', 'taskId and attemptToken are required'), 400);
            }
            try {
                const result = await workerPull().heartbeat(
                    taskId,
                    attemptToken,
                    gate.principal.callerId,
                    gate.member.instanceId,
                );
                return c.json({ taskId, ...result });
            } catch (error) {
                if (error instanceof WorkerPullError) {
                    return c.json(
                        a2aError(
                            error.code === 'stale-claim' ? 409 : 400,
                            error.code === 'stale-claim' ? 'FAILED_PRECONDITION' : 'INVALID_ARGUMENT',
                            error.message,
                        ),
                        error.code === 'stale-claim' ? 409 : 400,
                    );
                }
                throw error;
            }
        });
        app.post('/a2a/members/:member/worker/complete', async (c) => {
            const gate = await authorizeWorker(c, c.req.param('member'));
            if ('denied' in gate) return gate.denied;
            const body = await readJson(c);
            const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
            const attemptToken = typeof body?.attemptToken === 'string' ? body.attemptToken : '';
            const outcome = body?.outcome;
            if (taskId === '' || attemptToken === '' || (outcome !== 'completed' && outcome !== 'failed')) {
                return c.json(
                    a2aError(
                        400,
                        'INVALID_ARGUMENT',
                        'taskId, attemptToken and outcome (completed|failed) are required',
                    ),
                    400,
                );
            }
            const artifacts = Array.isArray(body?.artifacts)
                ? body.artifacts.filter((item): item is string => typeof item === 'string')
                : [];
            try {
                return c.json(
                    await workerPull().complete({
                        taskId,
                        attemptToken,
                        outcome,
                        artifacts,
                        ownerCallerId: gate.principal.callerId,
                        memberId: gate.member.instanceId,
                    }),
                );
            } catch (error) {
                if (error instanceof WorkerPullError) {
                    return c.json(a2aError(409, 'FAILED_PRECONDITION', error.message), 409);
                }
                throw error;
            }
        });
    },
};

function notFoundMember(segment: string | undefined): Response {
    return Response.json(
        a2aError(404, 'NOT_FOUND', `unknown fleet member ${segment ?? ''}`, { reason: 'MEMBER_NOT_FOUND' }),
        { status: 404 },
    );
}

function notFoundTask(taskId: string): Response {
    return Response.json(
        a2aError(404, 'NOT_FOUND', `unknown task ${taskId}`, { reason: 'TASK_NOT_FOUND', metadata: { taskId } }),
        { status: 404 },
    );
}
