import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import {
    type A2aEventSink,
    A2aMemberTransport,
    A2aTaskService,
    type AgentLoopDeps,
    type AgentLoopRuntime,
    type AgentRunDeps,
    completedOutcome,
    createA2aContinuationReceiver,
    createA2aLocalContinuationReceiver,
    DEFAULT_LOOP_POLL_MS,
    DeliveryReconciler,
    envProjectCardRefResolver,
    FINDING_CODES,
    FleetService,
    fetchAgentProcesses,
    type InboxClaim,
    InboxService,
    isPortLive,
    loopbackFetch,
    MAX_DELIVERY_ATTEMPTS,
    type MemberDispatchDeps,
    mapAgentProcessStatus,
    memberDelivery,
    normalizeProjectPath,
    ProjectRegistry,
    resolvePlanningFolders,
    runAgentLoopCore,
    SPUR_OP_SCHEMA_ID,
    StrategyRuntime,
    SUPERVISOR_RUN_MARKER,
    type SystemEventBus,
} from '@gobing-ai/spur-app';
import { buildConfigFromEnv, ExecutorDisabledError, getEnvVars, resolveExecutor } from '@gobing-ai/spur-config';
import { isLocalHost, type ProjectEntry, resolveProjectGatewayUrl } from '@gobing-ai/spur-config/loader';
import { CoordinationRunDao, type MemberSessionObservation } from '@gobing-ai/spur-domain';
import { type AgentSpec, isAgentName } from '@gobing-ai/ts-ai-runner';
import { EventBus } from '@gobing-ai/ts-infra';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { attachSystemEventLedger } from '../../system-event-ledger';
import { makeService as makeFeatureService, makeReceiptRunPort } from '../feature/shared';
import { makeCheckService, makeService } from '../task';
import { makeWorkflowService } from '../workflow/shared';

/**
 * Default `--follow` budget for `agent trace` (1076 R4): the same 10 minutes
 * `spur workflow trace --follow` uses when `--timeout` is absent.
 */
export const DEFAULT_TRACE_FOLLOW_TIMEOUT_MS = 600_000;

// ── Injectable fetch seam for the `spur self serve` supervisor calls ───────
export let _testFetch: typeof fetch | undefined;

/** Replace the server fetch for the current test. Call resetAgentServerFetchForTesting in cleanup. */
export function setAgentServerFetchForTesting(fn: typeof fetch): void {
    _testFetch = fn;
}

/** Restore the platform fetch after a test. */
export function resetAgentServerFetchForTesting(): void {
    _testFetch = undefined;
}

/**
 * Legacy direct-server API fallback for agent start/stop and live `list --specs` status. Registered
 * local projects never use this root; only an unregistered project may fall back to `server.port`.
 */
export const DEFAULT_SERVER = 'http://localhost:3000/api';

/**
 * Resolve the supervisor API for this project: explicit `--server`, then the nearest ancestor's
 * local registry entry rendered through `resolveProjectGatewayUrl`, then the unregistered
 * `server.port` fallback. A stopped upstream or dead recorded port keeps the canonical prefix so
 * the gateway can start it. Same-path remote entries are ignored, and registry reads stay `peek()`
 * (never heal/purge). Liveness is only diagnostic; it never changes the public URL.
 */
export async function resolveAgentServer(
    cwd: string,
    explicit?: string,
    deps: AgentServerResolveDeps = {},
): Promise<string> {
    if (explicit !== undefined && explicit !== '') return explicit;
    // The diagnostic sink is injected (the CLI passes `context.output.error`) — never raw stdio:
    // the `no-raw-stdout-stderr` rule keeps every CLI message on the output contract.
    const warn = deps.warn ?? (() => {});
    const config = buildConfigFromEnv(getEnvVars());
    const unregisteredServer = `http://localhost:${config.server.port}/api`;
    try {
        const registry = deps.registry ?? new ProjectRegistry();
        const { projects, unreadable } = registry.peek();
        if (unreadable) {
            // Previously indistinguishable from "this project has no entry": the parse failure was
            // collapsed into an empty roster and only the generic 3000 fallback showed.
            warn(
                `warning: project registry unreadable — falling back to ${unregisteredServer}; run 'spur projects list' to repair it`,
            );
            return unregisteredServer;
        }
        const isLive = deps.isLive ?? isPortLive;
        for (const candidate of ancestorDirs(cwd)) {
            const normalized = normalizeProjectPath(candidate);
            const entry = projects.find((p) => isLocalHost(p.host) && normalizeProjectPath(p.path) === normalized);
            if (entry === undefined) continue;
            const url = resolveProjectGatewayUrl(
                entry,
                { host: config.server.host, port: config.server.gateway.port },
                '/api',
            );
            if (url === null) continue;
            if (entry.port > 0 && !(await isLive(entry.port))) {
                warn(`warning: registered serve port ${entry.port} for ${entry.path} is not listening — using ${url}`);
            }
            return url;
        }
    } catch {
        // An unreadable/unlockable registry means "no live entry", not a failed command: fall
        // back to the default port so the existing unreachable-server warning still fires.
    }
    return unregisteredServer;
}

/** `cwd`, then each of its parents up to the filesystem root — nearest first. */
export function ancestorDirs(cwd: string): string[] {
    const dirs: string[] = [];
    let current = resolve(cwd);
    for (;;) {
        dirs.push(current);
        const parent = dirname(current);
        if (parent === current) return dirs;
        current = parent;
    }
}

/** Test seams for {@link resolveAgentServer} — the registry snapshot, liveness, and the diagnostic sink. */
export interface AgentServerResolveDeps {
    registry?: { peek(): { projects: ProjectEntry[]; unreadable: boolean } };
    isLive?: (port: number) => Promise<boolean>;
    warn?: (message: string) => void;
}

/** Map commander-style camelCase option keys to kebab-case flags internal handlers expect. */
export function commanderOptionsToFlags(options: Record<string, unknown>): Record<string, string | boolean> {
    const flags: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(options)) {
        if (v === undefined) continue;
        // commander camelCase → kebab-case (e.g. systemPrompt → system-prompt)
        const key = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
        // --no-* flags: commander strips "no" prefix and sets value=false; restore.
        if (v === false && /^[a-z]/.test(k)) flags[`no-${key}`] = true;
        else flags[key] = v as string | boolean;
    }
    return flags;
}

/** Shorten a session id for human rendering — 8 chars is enough to tell sessions apart. */
export function shortSessionId(id: string): string {
    return id.slice(0, 8);
}

/** Human session column: `resume id=3f9c2a1d` / `one-shot`; `-` when the member has no session. */
export function formatSessionColumn(session: MemberSessionObservation | undefined): string {
    if (session === undefined) return '-';
    return session.id === undefined ? session.mode : `${session.mode} id=${shortSessionId(session.id)}`;
}

/** `spur agent list [--json] [--specs]` — optionally list fleet agent specs instead of detection. */
export const NO_AGENT_SPECS_MESSAGE = 'No agent specs found (.spur/agents/*.yaml or agent.fleet members)';

/**
 * Where a listed spec came from. Fleet members are derived in memory from
 * `agent.fleet` (G72 R2) and have no backing file, so only hand-authored specs
 * carry a `path`.
 */
export function specOrigin(
    spec: AgentSpec,
):
    | { source: 'fleet' }
    | { source: 'file'; path: string }
    | { source: 'imported'; origin: string; available: boolean; unavailableReason?: string } {
    // G93 1710 R1: a member imported from a paired peer's inventory carries its origin and
    // availability in the spec config; it has no backing file and is not the local declaration.
    if (spec.tags?.includes('fleet:imported')) {
        const config = (spec.config ?? {}) as Record<string, unknown>;
        return {
            source: 'imported',
            origin: typeof config.origin === 'string' ? config.origin : '',
            available: config.available === true,
            ...(typeof config.unavailableReason === 'string' ? { unavailableReason: config.unavailableReason } : {}),
        };
    }
    return spec.tags?.includes('fleet:generated')
        ? { source: 'fleet' }
        : { source: 'file', path: `.spur/agents/${spec.id}.yaml` };
}

/**
 * Fetch live run status from the server supervisor (`GET /api/processes`).
 * Returns a `Map<agentId, { status, pid }>`, or `null` when the server is
 * unreachable / returns a non-OK response — callers fall back to local specs.
 */
/** Live facts the server supervisor reports for one agent id (`GET /api/processes`). */
export interface LiveProcess {
    status: FleetProcessStatus;
    pid: number | null;
    /** Member session state (0897) when the served project's ledger has one. */
    session?: MemberSessionObservation;
}

/** Live process table from the `spur self serve` supervisor, keyed by spec id; null when the server is unreachable or answers non-OK. */
export async function fetchServerProcesses(
    server: string,
    env?: Record<string, string | undefined>,
): Promise<Map<string, LiveProcess> | null> {
    return fetchAgentProcesses(server, {
        fetchImpl: _testFetch ?? fetch,
        ...(env !== undefined ? { env } : {}),
    });
}

/**
 * The process-status union `spur agent status` projects (1078 R1). The retired team-era status row
 * carried it; `packages/contracts` has no fleet process-status union, so it lives here locally
 * rather than becoming a new `packages/app` export (1078 Q&A).
 */
export type FleetProcessStatus = 'running' | 'stopped' | 'errored' | 'unknown';

/** Map a `SupervisorService` process status onto {@link FleetProcessStatus}. */
export function mapServerStatus(status: string): FleetProcessStatus {
    return mapAgentProcessStatus(status);
}

/** Narrow an untrusted server `error` field to a single human line (0699 R1). */
export function errorText(raw: unknown): string | undefined {
    if (typeof raw === 'string') return raw;
    if (raw !== null && typeof raw === 'object' && 'message' in raw) {
        const message = (raw as { message?: unknown }).message;
        if (typeof message === 'string' && message !== '') return message;
        if ('code' in raw && typeof (raw as { code?: unknown }).code === 'string') {
            return (raw as { code: string }).code;
        }
    }
    return raw === undefined ? undefined : JSON.stringify(raw);
}

/** `spur agent start|stop <spec-id> [--server <url>] [--json]` — POST to the serve supervisor. */
export async function runAgentLifecycle(
    action: 'start' | 'stop',
    agentId: string,
    options: { server: string; json?: boolean; jsonEnvelope?: boolean },
    context: CliContext,
): Promise<number> {
    let res: Response;
    let body: { ok?: boolean; error?: unknown; pid?: number; status?: string };
    try {
        const url = `${options.server}/agents/${encodeURIComponent(agentId)}/${action}`;
        res = await loopbackFetch(_testFetch ?? fetch, { env: context.env })(url, {
            method: 'POST',
            // The server's hono `csrf()` middleware admits only a same-origin request: a bare
            // Bun fetch sends no `Origin`/`Sec-Fetch-Site`, is read as `text/plain`, and is
            // answered 403 — so `agent start|stop` could never reach the supervisor, no matter
            // how the server URL was resolved. The CLI is a same-origin local client, so it
            // sends the `Origin` such a caller would send.
            headers: { Origin: new URL(options.server).origin },
            signal: AbortSignal.timeout(3000),
        });
        body = (await res.json()) as typeof body;
    } catch (err) {
        writeJsonError(
            context.output,
            options,
            `Cannot reach server at ${options.server} — is spur self serve running? (${err instanceof Error ? err.message : String(err)})`,
            'INTERNAL_ERROR',
        );
        return 1;
    }
    if (!res.ok) {
        // The server's JSON `error` is untrusted input (0699 R1): take an envelope's
        // message rather than serializing it — the server attaches a stack with
        // absolute paths, which has no business on the CLI's stdout.
        writeJsonError(
            context.output,
            options,
            errorText(body.error) ?? `${action} failed: ${res.status}`,
            'INTERNAL_ERROR',
        );
        return 1;
    }
    if (options.json) {
        context.output.write(toEnvelopeJson(body, { enveloped: options.jsonEnvelope }));
    } else if (action === 'start') {
        context.output.write(`started ${agentId} (pid=${body.pid}, status=${body.status ?? '?'})`);
    } else {
        context.output.write(`stopped ${agentId}`);
    }
    return 0;
}

/**
 * Settle messages claimed by a drain (0831): a claimed row ends in exactly one of
 * `delivered` (invocation accepted — seen `agent.invoke.start` on the run bus),
 * `queued` (released for redelivery — the invocation never started and the row
 * still has attempt budget), or `failed` (never started AND the budget is
 * exhausted). The exit code is irrelevant to delivery: a run that started is
 * delivered (0831 R2), and delivery failure is never inferred from the exit
 * code (0831 R5). Called from a `finally` so an abort still settles.
 */
export async function settleClaimedMessages(
    context: CliContext,
    claimed: InboxClaim[],
    outcome: 'accepted' | 'not-started',
): Promise<void> {
    if (claimed.length === 0) return;
    const inbox = new InboxService({ getDb: () => context.getDb() });
    if (outcome === 'accepted') {
        await inbox.settle(claimed, 'accepted');
        return;
    }
    // Not started: release within the claim budget, else a queryable terminal failure.
    const releasable: InboxClaim[] = [];
    const exhausted: InboxClaim[] = [];
    for (const claim of claimed) {
        const row = await inbox.get(claim.id);
        // Already settled on another path (e.g. the live stdin-injection delivery)
        // or gone — never re-settle someone else's row.
        if (row?.status !== 'claimed' || row.attempts !== claim.attempts) continue;
        if (row.attempts >= MAX_DELIVERY_ATTEMPTS) exhausted.push(claim);
        else releasable.push(claim);
    }
    if (releasable.length > 0) await inbox.release(releasable);
    if (exhausted.length > 0) {
        await inbox.settle(
            exhausted,
            'not-started',
            `delivery not accepted: invocation never started after ${MAX_DELIVERY_ATTEMPTS} inject attempts`,
        );
    }
}

/**
 * Drain pending inbox messages for the addressed agent spec and prepend them to
 * the prompt — or, with `--spec` alone, just address the occupant without
 * touching the inbox. Returns possibly-rewritten flags (with `--agent` mapped
 * from spec id to the spec's executor name when a spec is found; a spec without
 * an executor field fails).
 *
 * R1 (0542): the spec id is read from `--spec <id>` (canonical). A spec id
 * passed to the legacy `--agent <spec-id>` is still accepted as fallback
 * addressing; the deprecation warning was retired by 0849 once the flag-spec-id
 * scan proved no caller remains. `spec-id` is
 * set BEFORE the rewrite so AgentService.executeRun can persist an occupant pin
 * (ADR-057 wave 1 R1) — the flag survives even when the inbox is empty, because
 * runAgentLoop relies on it.
 */
export async function drainIntoPrompt(
    prompt: string | undefined,
    context: CliContext,
    flags: Record<string, string | boolean>,
): Promise<{
    prompt: string | undefined;
    flags: Record<string, string | boolean>;
    claimed: InboxClaim[];
    /** Claimed rows' request keys (G71 R1) — a `fleet:task:*` key selects the keyed drain path. */
    requestKeys?: Array<string | null>;
}> {
    const specFlag = typeof flags.spec === 'string' ? flags.spec : '';
    const agentFlag = typeof flags.agent === 'string' ? flags.agent : '';
    const recipient = specFlag !== '' ? specFlag : agentFlag;
    if (recipient === '' || recipient === 'auto') {
        context.output.error('--drain requires an explicit --spec <id> matching a message recipient');
        return { prompt, flags, claimed: [] };
    }

    const fleet = new FleetService({ ...context, openDb: () => context.getDb() });
    const spec = (await fleet.listAgentSpecs()).find((entry) => entry.id === recipient);
    const flagsOut =
        spec === undefined ? flags : { ...flags, 'spec-id': spec.id, agent: drainAgentSelector(spec, context) };

    // `--spec` without `--drain`: address the occupant, leave the inbox alone.
    if (flags.drain !== true) return { prompt, flags: flagsOut, claimed: [] };

    // G11 R5/R10: the drain claims through InboxService — the single writer charges the delivery
    // budget and writes each row's `message.claimed` event in the same transaction.
    const claimedRows = await new InboxService({ getDb: () => context.getDb() }).claim(
        recipient,
        flags.singleMessage === true ? 1 : 100,
    );
    if (claimedRows.length === 0) return { prompt, flags: flagsOut, claimed: [] };

    const header = claimedRows.map((m) => `- ${m.fromId || 'operator'}: ${m.body}`).join('\n');
    const block = `Pending messages:\n${header}`;
    const merged = prompt === undefined ? block : `${block}\n\n${prompt}`;
    const claimed = claimedRows.map(({ id, attempts }) => ({ id, attempts }));
    // G71 R1: a claimed fleet dispatch names its task, so the run's completion receipt
    // (`coordination_runs.task_id`) is attributable and the strategy's freshness read
    // sees the attempt. A keyless drain leaves `task` untouched.
    const fleetTask = claimedRows
        .map((message) => message.taskId ?? /^fleet:task:([^:]+):[1-9][0-9]*$/.exec(message.requestKey ?? '')?.[1])
        .find((wbs) => wbs !== undefined);
    // 1076 R3 (ADR-132): a workflow dispatch key `<runId>/<state>` names the run that dispatched
    // this turn, which is the lineage edge `spur agent trace` walks. The fleet's own
    // `fleet:task:<wbs>:<n>` keys are retry attempts, not lineage, so they are excluded.
    const parentRunId = claimedRows
        .map((message) => message.parentRunId ?? /^([^:/][^/]*)\/[^/]+$/.exec(message.requestKey ?? '')?.[1])
        .find((runId) => runId !== undefined);
    // 0833: the same ids ride into executeRun as the requestMessage flag (comma-
    // joined, dual spelling per the sessionDir convention) so the exit sink can
    // persist the run↔message receipt.
    const requestMessage = claimed.map((claim) => claim.id).join(',');
    // G71 R1: the loop decides between the stdin path and the run path from the batch's
    // request keys, so the claimed rows' keys ride out with the drain result.
    const requestKeys = claimedRows.map((message) => message.requestKey);
    return {
        prompt: merged,
        flags: {
            ...flagsOut,
            requestMessage,
            'request-message': requestMessage,
            ...(fleetTask !== undefined ? { task: fleetTask } : {}),
            ...(parentRunId !== undefined ? { parentRunId, 'parent-run-id': parentRunId } : {}),
        },
        claimed,
        requestKeys,
    };
}

/**
 * Resolve the `--agent` selector for a drained spec (0537, feature B2).
 *
 * A spec materialized with an `executor` name routes through that executor so the
 * operator's model + tier binding survives drain (R2). A dangling executor —
 * renamed or removed from `agent.executors` — fails loudly instead of silently
 * falling back to a bare binary on the default model (R5): the error names the
 * spec and the missing executor, and no process spawns. A spec with no executor
 * field also fails before spawn, naming the field to add.
 */
export function drainAgentSelector(spec: AgentSpec, context: CliContext): string {
    if (spec.type === 'a2a') return 'a2a';
    if (spec.executor === undefined) {
        // The spec-without-executor-field fallback to `spec.type` was removed: drain needs an
        // explicit executor binding so the operator's model + tier survive.
        throw new Error(
            `Spec "${spec.id}" has no executor field — add \`executor: <name>\` (an agent.executors entry) to the spec under .spur/agents/ or re-materialize it, then drain again`,
        );
    }
    try {
        resolveExecutor(spec.executor, context.agentConfig, { isCanonicalAgent: isAgentName });
    } catch (error) {
        // 111 R4: a spec pinned to a profile disabled AFTER materialization fails
        // before spawn with the enable-fix — never relabeled as a dangling ref.
        if (error instanceof ExecutorDisabledError) {
            throw new Error(
                `Spec "${spec.id}" pins disabled executor "${spec.executor}" — enable it via agent.executors.${spec.executor}.disabled: false or repin the spec before drain`,
            );
        }
        throw new Error(
            `Spec "${spec.id}" references unknown executor "${spec.executor}" — define it under agent.executors or remove the reference (${error instanceof Error ? error.message : String(error)})`,
        );
    }
    return spec.executor;
}

/** Default wakeup-backstop timeout for `spur agent loop` (ms) — `--poll` (0839 R5). */
/** Parse the `--poll` backstop timeout; falls back to the default for non-positive/non-numeric input. */
export function parseLoopPoll(raw: string | boolean | undefined): number {
    if (typeof raw !== 'string') return DEFAULT_LOOP_POLL_MS;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_LOOP_POLL_MS;
}

/** Parse the `--timeout` flag as a positive-integer ms value, or undefined. */
export function parseTimeout(raw: string | boolean | undefined): number | undefined {
    if (raw === undefined || typeof raw === 'boolean') return undefined;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`invalid --timeout "${raw}" (expected a positive integer ms)`);
    }
    return n;
}

/**
 * The declaration + liveness + dispatch seams behind a named-member dispatch (1333, ADR-148).
 *
 * Liveness is read from `spur self serve` (`GET /api/processes`) — the same probe `spur agent
 * status` uses, so "no daemon" reads as "not live" instead of an error, and the ladder simply
 * takes the cold rung. Nothing here starts a server.
 */
/**
 * The per-dispatch card resolver for project-addressed members (1395). The registry is read fresh and
 * the gateway port comes from the env config, so a re-registered or re-prefixed target resolves right.
 */
/** Card resolver for project-addressed members, shared by dispatch, doctor and trace (1395/1396). */
export function projectCardRefs(
    context: CliContext,
): (member: { instanceId: string; project?: string; member?: string }) => Promise<string> {
    return envProjectCardRefResolver({ env: context.env });
}

/**
 * 1667 R2: CLI-local events bus tapped to the system_events ledger for outbound A2A telemetry.
 * Callers hand `events` to the transport and `await flush()` in a finally so the row persists
 * before the CLI exits.
 */
export async function cliA2aEvents(context: CliContext): Promise<{ events: A2aEventSink; flush: () => Promise<void> }> {
    // SAFETY: one structural ts-infra EventBus behind the nominal SystemEventBus name (ADR-044).
    const bus = new EventBus() as unknown as SystemEventBus;
    const ledger = await attachSystemEventLedger(bus, context);
    return {
        events: bus,
        flush: async () => {
            try {
                await ledger.flush();
            } finally {
                ledger.unsubscribe();
            }
        },
    };
}

/**
 * The declaration + liveness + dispatch seams behind a named-member dispatch (1333, ADR-148).
 *
 * Liveness is read from `spur self serve` (`GET /api/processes`) — the same probe `spur agent
 * status` uses, so "no daemon" reads as "not live" instead of an error, and the ladder simply
 * takes the cold rung. Nothing here starts a server.
 */
export async function memberDispatchDeps(context: CliContext, events?: A2aEventSink): Promise<MemberDispatchDeps> {
    const fleet = new FleetService({ ...context, openDb: () => context.getDb() });
    const workflow = makeWorkflowService(context, true);
    const a2aTransport = new A2aMemberTransport({
        cwd: context.cwd,
        getDb: () => context.getDb(),
        env: context.env,
        cardRefs: projectCardRefs(context),
        ...(events === undefined ? {} : { events }),
    });
    const continuation = createA2aContinuationReceiver({
        getDb: () => context.getDb(),
        members: () => fleet.listFleetMembers(context.cwd),
        transport: a2aTransport,
        local: createA2aLocalContinuationReceiver({
            fs: context.fs,
            runDir: join(context.cwd, '.spur', 'run'),
            getDb: () => context.getDb(),
            workflow: workflow.memberContinuation(),
        }),
    });
    // One probe per deps instance: `spur agent doctor` classifies N members off ONE server
    // resolution and ONE /processes read (a per-member probe repeats both, and its warning,
    // N times for a single command).
    let probe: Promise<Map<string, LiveProcess> | null> | undefined;
    const liveness = () =>
        (probe ??= (async () => {
            const server = await resolveAgentServer(context.cwd, undefined, {
                warn: (message) => context.output.error(message),
            });
            return await fetchServerProcesses(server, context.env);
        })());
    return {
        members: () => fleet.listFleetMembers(),
        live: async (instanceId) => (await liveness())?.has(instanceId) === true,
        tasks: new A2aTaskService({
            getDb: () => context.getDb(),
            fs: context.fs,
            runDir: join(context.cwd, '.spur', 'run'),
            cwd: context.cwd,
            members: () => fleet.listFleetMembers(),
            continueTask: continuation,
        }),
        runEphemeral: async (member, messageId, opts) => {
            await runAgentLoop(
                context,
                { spec: member.instanceId, agent: member.executor },
                { signal: opts.signal },
                undefined,
                messageId,
            );
        },
        a2a: async (member, prompt, opts) =>
            a2aTransport.dispatch(member, prompt, {
                tasks: opts.tasks,
                fromId: opts.fromId,
                ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
                ...(opts.work !== undefined ? { work: opts.work } : {}),
            }),
        a2aOutput: (runId) => a2aTransport.outputForRun(runId),
    };
}

/** One declared member with the delivery it would take now, and why (1333 R6/AC4). */
export interface MemberDeliveryRow {
    instanceId: string;
    delivery: string;
    reason: string;
}

/** `spur agent doctor` member block: every declared member, its delivery and the reason. */
export async function memberDeliveryRows(context: CliContext): Promise<MemberDeliveryRow[]> {
    const a2aEvents = await cliA2aEvents(context);
    try {
        return await memberDeliveryRowsWith(context, a2aEvents.events);
    } finally {
        await a2aEvents.flush();
    }
}

async function memberDeliveryRowsWith(context: CliContext, events: A2aEventSink): Promise<MemberDeliveryRow[]> {
    const deps = await memberDispatchDeps(context, events);
    const members = await deps.members();
    const a2aTransport = new A2aMemberTransport({
        cwd: context.cwd,
        getDb: () => context.getDb(),
        env: context.env,
        cardRefs: projectCardRefs(context),
        events,
    });
    const rows: MemberDeliveryRow[] = [];
    for (const member of members) {
        const chosen = memberDelivery(member, await deps.live(member.instanceId));
        if (member.a2a !== undefined || member.project !== undefined) {
            // 1395 R5: a project-addressed member reports the URL it resolves to, so the operator can
            // see the target the rung will actually drive — or why it cannot be resolved at all.
            let resolved = '';
            if (member.project !== undefined) {
                try {
                    resolved = `card ${await projectCardRefs(context)(member)}; `;
                } catch (err) {
                    resolved = `card unresolved (${err instanceof Error ? err.message : String(err)}); `;
                }
            }
            const readiness = await a2aTransport.doctor(member);
            const card = readiness.cardReachable
                ? `card reachable; protocol ${readiness.protocolVersion}`
                : `card unreachable (${readiness.reason ?? 'unknown'})`;
            // G82 1546 R4: readiness is native HTTP + the member's own credential — there is no
            // external `a2a` binary to version-probe anymore.
            const auth = readiness.authReady
                ? readiness.auth === 'none'
                    ? 'no auth declared'
                    : `${readiness.auth} credential ready`
                : `credential unready (${readiness.reason ?? 'unknown'})`;
            rows.push({
                instanceId: member.instanceId,
                delivery: chosen.route,
                reason: `${chosen.reason}; ${resolved}${auth}; ${card}`,
            });
            continue;
        }
        rows.push({ instanceId: member.instanceId, delivery: chosen.route, reason: chosen.reason });
    }
    return rows;
}

/** Build the fleet strategy runtime (coordination + delivery seams) over this CLI context. */
export async function makeFleetRuntime(
    context: CliContext,
    emitPhase?: import('@gobing-ai/spur-app').FleetPhaseEmit,
    events?: A2aEventSink,
): Promise<StrategyRuntime> {
    const getDb = () => context.getDb();
    const featureService = await makeFeatureService(context);
    const receiptRunPort = await makeReceiptRunPort(context);
    const taskService = await makeService(context, undefined, true);
    const workflow = makeWorkflowService(context, true);
    const fleet = new FleetService({
        output: context.output,
        spurConfig: await context.loadAgentConfig(context.cwd),
        roles: context.agentRoles,
        fs: context.fs,
        openDb: getDb,
    });
    const a2aTransport = new A2aMemberTransport({
        cwd: context.cwd,
        fs: context.fs,
        getDb,
        env: context.env,
        cardRefs: projectCardRefs(context),
        members: () => fleet.listFleetMembers(context.cwd),
        ...(events === undefined ? {} : { events }),
    });
    const localContinuation = createA2aLocalContinuationReceiver({
        fs: context.fs,
        runDir: join(context.cwd, '.spur', 'run'),
        getDb,
        workflow: workflow.memberContinuation(),
    });
    const continuation = createA2aContinuationReceiver({
        getDb,
        members: () => fleet.listFleetMembers(context.cwd),
        transport: a2aTransport,
        local: localContinuation,
    });
    const dispatch = new A2aTaskService({
        getDb,
        fs: context.fs,
        runDir: join(context.cwd, '.spur', 'run'),
        cwd: context.cwd,
        members: () => fleet.listFleetMembers(),
        continueTask: continuation,
    });
    return new StrategyRuntime({
        openDb: getDb,
        tasks: taskService,
        fleet,
        remoteWrite: {
            ready: (member) => a2aTransport.supportsGtdWriter(member),
            refresh: (runId) => a2aTransport.refresh(runId),
            review: async (member, wbs, cwd, commit, base) => {
                const runId = randomUUID();
                const requestKey = `${runId}/review`;
                const directory = join(context.cwd, '.spur', 'run', runId);
                const answerFile = join('.spur', 'run', runId, 'review-answer.txt');
                await context.fs.ensureDir(join(directory, 'prompts'));
                const sent = await dispatch.send(
                    member,
                    {
                        messageId: requestKey,
                        from: 'spur',
                        body: `Review the pinned commit for task ${wbs}`,
                        op: {
                            schema: SPUR_OP_SCHEMA_ID,
                            type: 'stage',
                            action: 'run',
                            id: 'review',
                            payload: {
                                workItem: {
                                    cwd,
                                    vars: { wbs },
                                    options: {
                                        role: 'reviewer',
                                        session: 'fresh',
                                        answerFile,
                                        input:
                                            `Review task ${wbs} at commit ${commit} against base ${base} in this checkout. ` +
                                            'Read the task requirements and inspect the committed diff. Leave the checkout unchanged. ' +
                                            `Report your findings. End your answer with exactly PASS ${commit} if all requirements pass, or FAIL otherwise.`,
                                    },
                                },
                            },
                        },
                    },
                    { requestKey, parentRunId: runId },
                );
                if (sent.task === undefined) return 'FAIL';
                const settled = await dispatch.awaitOutcome(member, sent.task.id, {
                    timeoutMs: DEFAULT_TRACE_FOLLOW_TIMEOUT_MS,
                });
                const childRunId = settled.metadata.runId;
                const child =
                    childRunId === undefined
                        ? null
                        : await new CoordinationRunDao(await getDb()).getByRunId(childRunId);
                const answerPath = join(cwd, answerFile);
                const reviewAnswer = (await context.fs.exists(answerPath)) ? await context.fs.readFile(answerPath) : '';
                const verdict =
                    completedOutcome(settled) &&
                    child?.spec_id === member.instanceId &&
                    child.agent_kind === member.executor &&
                    reviewAnswer.trim().split('\n').at(-1)?.trim() === `PASS ${commit}`
                        ? 'PASS'
                        : 'FAIL';
                await context.fs.writeFile(
                    join(directory, 'gtd-review.json'),
                    JSON.stringify({
                        runId,
                        childRunId,
                        wbs,
                        reviewer: member.instanceId,
                        executor: member.executor,
                        base,
                        commit,
                        verdict,
                    }),
                );
                return verdict;
            },
        },
        // G71 R1 / G82 1545: the one dispatch plane the strategy sends through — without it a
        // tick has decisions but no dispatch path, so it refuses loudly.
        dispatch,
        ...(emitPhase ? { emitPhase } : {}),
        ready: async (candidate) => {
            const check = await makeCheckService(context);
            const result = await check.check(candidate.filePath, candidate.wbs, { asStatus: 'wip', strict: true });
            return !result.findings.some(
                (finding) => finding.severity === 'error' && finding.code !== FINDING_CODES.L4_PREREQUISITE_NOT_DONE,
            );
        },
        dependencyBlocked: async (_projectPath, wbs) => {
            const { foldersConfig } = await resolvePlanningFolders(context.fs);
            const check = await makeCheckService(context);
            return await check.firstBlockingPrerequisite(context.fs.resolve(foldersConfig.active_folder), wbs);
        },
        // The integration queue owns landing order, but FeatureService owns the guarded lifecycle
        // transition and its receipt-backed `verifying -> done` boundary. Bind both callbacks here
        // so a final landing and a post-crash recovery use the same production validation path.
        syncFeature: async (featureId) => {
            await featureService.syncFeature(featureId, { receiptRunPort, source: { origin: 'gtd', caller: 'gtd' } });
        },
        completeFeature: async (featureId) => {
            await featureService.syncFeature(featureId, { receiptRunPort, source: { origin: 'gtd', caller: 'gtd' } });
            return (await featureService.show(featureId))?.status === 'done';
        },
        featureGeneration: async (featureId) => {
            const feature = await featureService.show(featureId);
            const linked = await taskService.list({ featureId });
            return JSON.stringify({
                feature: feature?.status ?? null,
                tasks: linked.map((task) => [task.wbs, task.status] as const).sort(([a], [b]) => a.localeCompare(b)),
            });
        },
    });
}

/**
 * `spur agent loop --spec <id> [--poll <ms>]` — the self-draining wrapper the supervisor
 * spawns (0258 R6). The loop itself lives in `@gobing-ai/spur-app`
 * (`services/agent-loop-service.ts`, task 0968); this transport keeps the `--spec`
 * validation, `--poll` parsing, and the CLI-only collaborator bindings.
 */
export async function runAgentLoop(
    context: CliContext,
    flags: Record<string, string | boolean>,
    runtime: AgentLoopRuntime = {},
    deps?: AgentRunDeps,
    messageId?: string,
): Promise<number> {
    const recipient = typeof flags.spec === 'string' ? flags.spec : '';
    if (recipient === '' || recipient === 'auto') {
        context.output.error('agent loop requires an explicit --spec <id> matching a fleet agent spec');
        return 2;
    }
    const pollMs = parseLoopPoll(flags.poll);
    const spurConfig = await context.loadAgentConfig(context.cwd);
    const fleet = new FleetService({
        output: context.output,
        cwd: context.cwd,
        fs: context.fs,
        spurConfig,
        roles: context.agentRoles,
        openDb: () => context.getDb(),
    });
    const workflow = makeWorkflowService(context, true);
    const a2aEvents = await cliA2aEvents(context);
    // 1558 R1/R6: an ordinary supervised loop composes NO warm pool — the member loop runs the
    // installed-agent CLI/resume executor. The pool seam stays available to callers that inject
    // `AgentLoopDeps.warmPool` explicitly (exported helpers + `agent.fleet.warmIdleTtlMs` retained).
    const loopDeps: AgentLoopDeps = {
        cwd: context.cwd,
        getDb: () => context.getDb(),
        write: (text) => context.output.write(text),
        error: (text) => context.output.error(text),
        agentService: (bus) => context.agentService({ events: bus }),
        fleet,
        memberWorkflow: workflow.memberContinuation(),
        // 1076 R2: a supervised loop is a child process, so the run tag crosses as a stdout control line.
        setSupervisorRun: (_agentId, runId) => context.output.write(`${SUPERVISOR_RUN_MARKER}${runId ?? ''}`),
        makeStrategyRuntime: (emitPhase) => makeFleetRuntime(context, emitPhase, a2aEvents.events),
        listAgentSpecs: () => fleet.listAgentSpecs(),
        reconciler: new DeliveryReconciler(context),
        drain: (drainFlags) => drainIntoPrompt(undefined, context, { ...drainFlags, drain: true }),
        settle: (claimed, outcome) => settleClaimedMessages(context, claimed, outcome),
        attachLedger: (bus) => attachSystemEventLedger(bus, context),
        a2aTurn: async (claimed, options) => {
            const member = (await fleet.listFleetMembers()).find((candidate) => candidate.instanceId === recipient);
            if (member?.a2a === undefined && member?.project === undefined) {
                return claimed.map((claim) => ({
                    state: 'TASK_STATE_FAILED' as const,
                    messageId: claim.id,
                    metadata: { reason: `member "${recipient}" has no A2A declaration` },
                }));
            }
            return new A2aMemberTransport({
                cwd: context.cwd,
                getDb: () => context.getDb(),
                env: context.env,
                cardRefs: projectCardRefs(context),
                events: a2aEvents.events,
            }).runClaimed(member, claimed, options);
        },
        memberSession: {
            executors: context.agentConfig?.executors ?? [],
            env: context.env,
            getDb: () => context.getDb(),
            warn: (message) => context.output.error(message),
        },
    };
    try {
        return await runAgentLoopCore(loopDeps, {
            recipient,
            pollMs,
            flags,
            ...(messageId !== undefined ? { messageId } : {}),
            runtime,
            runDeps: deps,
        });
    } finally {
        await a2aEvents.flush();
    }
}
