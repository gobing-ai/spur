import { isatty } from 'node:tty';
import {
    type ExecutorAvailability,
    normalizeExecutorAvailability,
    type RoutingPolicy,
    type SpurConfig,
} from '@gobing-ai/spur-config';
import {
    type CapabilityTier,
    type CoordinationRun,
    CoordinationRunDao,
    type DbAdapter,
    type ExecutorLatencyStats,
    type OccupantRef,
    type StageModelPolicy,
} from '@gobing-ai/spur-domain';
import { AgentDetector, type AgentName, type AgentRunResult, AiRunner, DoctorRunner } from '@gobing-ai/ts-ai-runner';
import type { EventBus } from '@gobing-ai/ts-infra';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { NodeProcessExecutor, type OutputPolicy, type ProcessRegistry } from '@gobing-ai/ts-runtime';
import type { DecisionCorrelation } from '../decision/decision-events';
import type { AgentExecutionOptions, WarmTurnContext, WarmTurnDispatch } from '../observability/agent-execution';
import { toEnvelopeJson } from '../output/envelope';
import type { AdaptiveTimeoutDecision } from './adaptive-timeout';
import { parseArtifactRefs } from './agent-invocation-sanitize';
import { AgentResolver } from './agent-resolver';
import { booleanFlag, jsonEnvelopeFlag, stringFlag } from './agent-run-flags';
import { type NormalizedAgentUsage, normalizeAgentUsage } from './agent-usage';
import { type AgentExecutorConfig, executorAccount, executorVendor } from './executor-tier';
import type { RunSessionObserver } from './run-session-observer';

export { _resetAgentServiceShimsForTest } from './agent-resolver';

import { AgentDoctorOps } from './agent-doctor-ops';
import { AgentRunExecutor } from './agent-run-executor';

export type { DoctorUsageInfo } from './agent-doctor-report';
export { executorFingerprint } from './agent-doctor-report';
export { PidObservingProcessExecutor, RolePropagatingProcessExecutor } from './agent-run-executor';

// Re-exported so the six existing `AgentExecutorConfig` importers stay untouched (0965 R3).
export type { AgentExecutorConfig } from './executor-tier';

/**
 * Pi JSON mode reports the configured alias in message.model. Only responseModel
 * comes from the provider. Attribute a run only if every assistant response agrees.
 * A trusted Pi extension may additionally attest the provider response id, model,
 * provider, and measured USD cost. Never interpret content blocks, a session header
 * version or text output as evidence.
 */
interface PiResponseEvidence {
    model?: string;
    provider?: 'opencode';
    usage?: {
        availability: 'measured';
        source: 'opencode';
        costUsd: number;
    };
    estimatedCostUsd?: number;
    error?: true;
}

const PI_MODEL_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/;
const PI_PROVIDER = 'opencode' as const;

function piResponseEvidence(stdout: string, providerEvidenceAllowed: boolean): PiResponseEvidence | undefined {
    let session = false;
    let settled = false;
    let finished = false;
    let model: string | undefined;
    let assistantMessages = 0;
    const responseIds = new Set<string>();
    const providerIds = new Set<string>();
    let measuredCostUsd = 0;
    let invalidProviderEvent = false;
    let responseModelComplete = true;
    let costComplete = true;
    let costUsd = 0;
    const record = (value: unknown): value is Record<string, unknown> =>
        typeof value === 'object' && value !== null && !Array.isArray(value);
    try {
        for (const line of stdout.split('\n')) {
            if (!line.trim()) continue;
            const event: unknown = JSON.parse(line);
            if (!record(event) || typeof event.type !== 'string' || settled) return undefined;
            if (!session) {
                if (event.type !== 'session' || typeof event.id !== 'string' || !event.id) return undefined;
                session = true;
                continue;
            }
            if (event.type === 'session') return undefined;
            if (event.type === 'agent_settled') {
                if (event.aborted !== false) return undefined;
                settled = true;
            }
            if (event.type === 'spur_provider_usage') {
                if (!providerEvidenceAllowed) continue;
                const { id, model: served, costUsd: charge } = event;
                if (
                    event.provider !== PI_PROVIDER ||
                    typeof id !== 'string' ||
                    !id.trim() ||
                    id.length > 256 ||
                    providerIds.has(id) ||
                    typeof served !== 'string' ||
                    !PI_MODEL_PATTERN.test(served) ||
                    (model !== undefined && model !== served) ||
                    typeof charge !== 'number' ||
                    !Number.isFinite(charge) ||
                    charge < 0
                ) {
                    invalidProviderEvent = true;
                    continue;
                }
                providerIds.add(id);
                model = served;
                measuredCostUsd += charge;
                continue;
            }
            if (event.type !== 'message_end') continue;
            const message = event.message;
            if (!record(message) || typeof message.role !== 'string') return undefined;
            if (message.role !== 'assistant') continue;
            assistantMessages += 1;
            const { responseId, errorMessage, error } = message;
            if (message.provider === PI_PROVIDER && typeof responseId === 'string') responseIds.add(responseId);
            if (
                message.stopReason === 'error' ||
                (typeof errorMessage === 'string' && errorMessage.trim()) ||
                (typeof error === 'string' && error.trim()) ||
                record(error)
            )
                return { error: true };
            const reported = message.responseModel;
            if (reported === undefined) responseModelComplete = false;
            if (
                (message.stopReason !== 'stop' && message.stopReason !== 'toolUse') ||
                (reported !== undefined && (typeof reported !== 'string' || !PI_MODEL_PATTERN.test(reported))) ||
                (typeof reported === 'string' && model !== undefined && reported !== model)
            )
                return undefined;
            if (typeof reported === 'string') model = reported;
            finished = message.stopReason === 'stop';
            const usage = message.usage;
            const cost = record(usage) && record(usage.cost) ? usage.cost.total : undefined;
            if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) costComplete = false;
            else {
                costUsd += cost;
                if (!Number.isFinite(costUsd)) costComplete = false;
            }
        }
    } catch {
        return undefined;
    }
    if (!settled || !finished || !model || invalidProviderEvent) return undefined;
    if (providerIds.size) {
        // Both sets must cover every turn exactly once, including tool-use turns.
        if (
            providerIds.size !== assistantMessages ||
            responseIds.size !== assistantMessages ||
            !Number.isFinite(measuredCostUsd)
        )
            return undefined;
        for (const id of responseIds) if (!providerIds.has(id)) return undefined;
        return {
            model,
            provider: PI_PROVIDER,
            usage: { availability: 'measured', source: PI_PROVIDER, costUsd: measuredCostUsd },
        };
    }
    // Without the private attribution event every assistant response must still
    // provide the provider's responseModel. A missing field is not an inference
    // opportunity; it simply leaves the identity unresolved.
    if (!responseModelComplete) return undefined;
    return {
        model,
        // Pi derives this value from token usage and its local price table. It is
        // useful as a bounded estimate, but is not provider-billed usage.
        ...(costComplete && costUsd > 0 ? { estimatedCostUsd: costUsd } : {}),
    };
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Runtime dependencies injectable for tests. */
export interface AgentRunDeps {
    runner?: AiRunner;
    /**
     * Correlated warm-turn seam (task 1275): the per-dispatch dispatcher a keyed fleet drain
     * built. The executor reads it off this deps bag because it is the one value that reaches
     * `executeRun` unchanged from the loop; `AgentRunActionRunner` forwards it onto the
     * `AgentExecutionOptions.dispatchTurn` field the executor branches on.
     */
    dispatchTurn?: (context: WarmTurnContext) => Promise<WarmTurnDispatch>;
    detector?: AgentDetector;
    doctorRunner?: DoctorRunner;
    /**
     * Cancellation seam (1422 R2): a loop drain that owns a cancellable run passes the signal
     * here, and the executor forwards it to the spawned process group. Absent → today's path.
     */
    signal?: AbortSignal;
    /** Test seam (B4/0683 Q1): filesystem for the detection cache; defaults to the context cwd. */
    fileSystem?: FileSystem;
    /**
     * Test seam (1724 R1): the model ids and names `agy models` lists; empty means unknown.
     * An injected `doctorRunner` without this seam skips the check instead of spawning `agy`.
     */
    listAgyModels?: () => Promise<ReadonlySet<string>>;
    /** Test seam (B4/0683 Q1): clock for cache TTL; defaults to Date.now. */
    now?: () => number;
    /**
     * Test seam (feature E6): override the run→session observer factory.
     * Receives the minted run id; default constructs a RunSessionObserver
     * bound to the service context (DB, output, home, overlap registry).
     */
    sessionObserverFactory?: (runId: string) => RunSessionObserver;
}

/**
 * The `agent` config block consumed by resolution. Structurally compatible with
 * the CLI's validated `agent` section; threaded in via {@link AgentServiceContext}.
 * Absent → resolution behaves exactly as the legacy Tier-1 priority path.
 *
 * `roles` (0572): optional per-role tier/stage overrides over the
 * config-layer role table (ADR-078; `DEFAULT_AGENT_ROLES` fallback in packages/config); the CLI boundary merges them
 * before threading {@link AgentServiceContext.roles}, so resolution never
 * reads this field — it rides here only so the validated section passes through
 * the CLI context unchanged.
 */
export interface AgentConfig {
    default?: string;
    executors?: AgentExecutorConfig[];
    roles?: Record<string, { tier?: CapabilityTier; stages?: string[] }>;
    sessionAffinity?: boolean;
    /** 1736: stage-tier routing policy (`agent.routing`); absent keeps legacy routing. */
    routing?: RoutingPolicy;
}

/** How an `auto` resolution chose its agent — carried for diagnostics/tests. */
export type AgentResolveSource = 'stage' | 'phase' | 'default' | 'priority' | 'explicit' | 'role';

/**
 * Stage context carried on a stage-sourced resolution so {@link executeRun} can
 * auto-escalate on objective failure without operator involvement (0407).
 * Bundles the policy, the executor name that won (for `from-executor` on
 * re-resolve), and that executor's tier (for `getNextFallback` step-1).
 */
export interface StageEscalationContext {
    stageId: string;
    policy: StageModelPolicy;
    executorName: string;
    executorTier: CapabilityTier;
}

/**
 * Result of resolving an execution profile from `--agent` + prompt + config.
 * On success carries the canonical {@link AgentName}, an optional model override
 * (applied only when the user passed no explicit `--model`), the resolution
 * source for diagnostics, and — for stage-sourced resolutions — the escalation
 * context {@link executeRun} uses to retry on objective failure (0407).
 */
export type AgentResolveResult =
    | {
          ok: true;
          agent: AgentName;
          model?: string;
          source: AgentResolveSource;
          stage?: StageEscalationContext;
          /** Role selector that produced this resolution (source `role`, 0536 R1). */
          role?: string;
          /** 1738: why review fell back to a writer's or unknown vendor (R5). */
          vendorFallbackReason?: string;
          /** Whether the role was declared by the caller or inherited via SPUR_ROLE (0551). */
          roleOrigin?: 'declared' | 'inherited';
          /** Tier the role's row declares in the Layer-1 role table (config-layer table per ADR-078, `DEFAULT_AGENT_ROLES` fallback; source `role`). */
          tier?: CapabilityTier;
          /** Executor entry name that won — role resolution or an executor pin. */
          executor?: string;
          /** 1323 R3: measured ordering of the ladder candidates, when reordering applied. */
          ordering?: LadderOrderingEntry[];
      }
    | { ok: false; exitCode: number; message: string };
/**
 * Result from {@link AgentService.runCapture} — exit code + captured answer text,
 * plus the diagnostic fields needed to build a timeout/failure handoff artifact
 * (R2b / G2): `durationMs` and `signal` are forwarded from the underlying
 * `AgentRunResult` (previously discarded here), `stderr` likewise. On a
 * validation failure (e.g. bad `--mode`) that never reaches the subprocess,
 * these are all `undefined`/`0`.
 */
export interface AgentRunCaptureResult {
    exitCode: number;
    answer: string;
    /** Wall-clock subprocess duration in ms, when available (R2b). */
    durationMs?: number;
    /** Termination signal when the subprocess was killed (e.g. timeout), if any (R2b). */
    signal?: string;
    /** Captured stderr, when available (R2b). */
    stderr?: string;
}

/**
 * One measured-ordering row for the escalation ladder (1323 R3). Recorded in
 * the run trace so a ladder decision can be audited against the history stats
 * it was derived from.
 */
export interface LadderOrderingEntry {
    executor: string;
    /** ladderScore in ms (latency / successRate); lower is better. */
    scoreMs?: number;
    /** History samples backing the score; absent = no measurement. */
    samples?: number;
}

/**
 * One recorded ladder decision (1323 AC3): breaker trips and skips, pre-dispatch
 * timeout-exhausted skips, escalations and chain exhaustion. Absent when the run
 * made no adaptive-ladder decision.
 */
export interface AgentLadderDecision {
    kind: 'breaker-trip' | 'breaker-skip' | 'timeout-exhausted-skip' | 'escalation' | 'chain-exhausted';
    /** Executor the decision is about (tripped/skipped/failed). */
    executor?: string;
    /** Executor the run moved to, for escalations. */
    toExecutor?: string;
    /** Human-readable reason, including the objective trigger or evidence. */
    reason: string;
    /** Bounded detail (e.g. serialized adaptive budget numbers). */
    detail?: string;
    at: string;
}

/**
 * Resolved agent invocation captured before dispatch (R1 / task 0295).
 *
 * Persists in the workflow run trace so a stalled or failed `agent.run` can be
 * reconstructed after the fact: which agent, which resolved argv (including the
 * translated slash-command), which cwd/mode/timeout, and whether the subprocess
 * was permitted to inherit the TTY. Prompt-bearing argv entries are reduced to
 * a trace-safe command summary before persistence; arbitrary prompts, purpose
 * preambles, system prompts, and secret-like flag values never enter the trace.
 */
export interface AgentRunInvocation {
    /** Canonical agent name (post-resolution). */
    agent: AgentName;
    /** Resolution source — stage/default/priority/explicit/role. */
    source: AgentResolveSource;
    /** Role selector that produced this resolution (source `role`, 0536 R1). */
    role?: string;
    /** Origin of the effective role — declared or inherited via SPUR_ROLE (0551). */
    roleOrigin?: 'declared' | 'inherited';
    /** Tier the role's row declares in the Layer-1 role table (config-layer table per ADR-078, `DEFAULT_AGENT_ROLES` fallback; source `role`). */
    tier?: CapabilityTier;
    /** Executor entry name that won — role resolution or an executor pin. */
    executor?: string;
    /** Why a routed dispatch left its stage's floor tier (`quota-climb`, `no-executor-at-tier`). */
    routeReason?: string;
    /** Why verification runs on a writer's own or an unknown vendor (1738 R5). */
    vendorFallbackReason?: string;
    /** Shim executable (e.g. `claude`, `codex`). */
    command: string;
    /** Resolved argv (post slash-command translation). */
    argv: string[];
    /** Working directory passed to the subprocess; undefined = inherit. */
    cwd?: string;
    /** Output mode. */
    mode: 'text' | 'json';
    /** Process output policy selected for this dispatch. */
    /** How child stdout/stderr was captured: buffered, TTY stream, or pipe-no-TTY (H83). */
    outputMode: 'buffered' | 'stream' | 'pipe';
    /** Effective timeout in ms; undefined = no timeout. */
    timeoutMs?: number;
    /**
     * How the effective timeout was resolved (1323 R2/AC3): the history-derived
     * decision behind `timeoutMs`, recorded for auditing. Absent on legacy
     * surfaces that never computed one.
     */
    timeoutBudget?: AdaptiveTimeoutDecision;
    /** Effective continue flag (session latch). */
    continue: boolean;
    /** Whether stdin can read from an interactive terminal. Always false for one-shot runs. */
    stdinInteractive: boolean;
    /** Optional model override (explicit `--model` or executor-resolved). */
    model?: string;
    /**
     * Original prompt when a Claude-style slash command was translated to the
     * agent's dialect (e.g. `/sp:dev-run` → `/skill:sp-dev-run` on pi/omp).
     * Undefined when the prompt was passed through verbatim. Diagnostic only —
     * `argv` already contains the translated form. Arguments are redacted.
     */
    translatedFrom?: string;
    /**
     * Agent session/conversation id, when the agent exposes one. Used as the
     * primary join key connecting a workflow `agent.run` step to imported
     * history ETL records (R1a). Undefined when the agent does not expose a
     * session id — the heuristic time-window fallback (R1b) applies.
     */
    sessionId?: string;
}

/**
 * Result of {@link AgentService.runTraced} — a pipeline-oriented variant that
 * forces non-interactive (pipe-no-TTY) execution and returns the resolved invocation
 * alongside captured stdout/stderr and the diagnostic fields needed for the
 * partial-work handoff artifact (R2b / G2) and the workflow run trace (R1).
 *
 * On a validation failure (bad `--mode`, missing prompt, unknown agent) that
 * never reaches the subprocess, `invocation` is `undefined` and `exitCode`
 * reflects the validation error (typically 2); `stdout` is empty.
 */
export interface AgentRunTracedResult {
    /** Final mapped exit code (0 success, 3 agent failure, 2 validation error). */
    exitCode: number;
    /** Resolved invocation; absent only when validation failed before resolution. */
    invocation?: AgentRunInvocation;
    /** Captured agent stdout (accumulated for return; child uses pipe-no-TTY when nonInteractive). */
    stdout: string;
    /** Captured agent stderr, when available. */
    stderr?: string;
    /** Subprocess wall-clock duration in ms, when available. */
    durationMs?: number;
    /** Termination signal when the subprocess was killed (timeout/abort), if any. */
    signal?: string;
    /** Validation/dispatch error message (exitCode 2). */
    message?: string;
    /**
     * Normalized usage measurement (task 0707 R3). Set only when a dispatch ran;
     * absent for validation failures that never reached the subprocess. The
     * runner currently exposes no typed usage, so successful dispatches carry
     * the honest `unavailable` shape — never zero.
     */
    usage?: NormalizedAgentUsage;
    /**
     * Recorded adaptive-ladder decisions for this run (1323 AC3): breaker trips
     * and skips, timeout-exhausted skips, escalations. Absent when none occurred.
     */
    ladder?: AgentLadderDecision[];
    /** 1740: a confirmed quota exhaustion that must wait for a reset before the climb. */
    quotaWait?: { until: string; reason: string; stage: string };
}

/** Output sink injected into AgentService. */
export interface AgentServiceOutput {
    write(message: string): void;
    error(message: string): void;
}

/**
 * A Layer-1 role as declared in the config-layer role table (ADR-078; `DEFAULT_AGENT_ROLES` is the fallback;
 * `plugins/sp/references/roles.md` survives as a parity-gated projection).
 *
 * `stages` lists the canonical stage ids the role folds. It is not decoration:
 * it is how a dispatch that declares only a role still reaches the stage
 * registry's `model_policy`, and with it the escalation/fallback ladder. The
 * role's `tier` may not sit below the highest `min_tier` among these stages —
 * `plugins/sp/tests/roles.test.ts` R4 enforces that, which is what makes
 * deriving a stage from a role safe (it can never start cheaper than the role).
 */
export interface AgentRoleDefinition {
    tier: CapabilityTier;
    stages: readonly string[];
}

/** Context injected into AgentService. */
export interface AgentServiceContext {
    cwd: string;
    fs?: FileSystem;
    env: Record<string, string | undefined>;
    output: AgentServiceOutput;
    /**
     * Catalog rescue for a dispatch failure no `FAILURE_RULES` entry matched (task 1264 R4).
     *
     * The executor hands the RAW `stderr + "\n" + stdout` and never a network client, so the
     * shared rescue configured by the composition root owns the switch, redaction, evidence tail
     * and decision call. Absent (the default) keeps the
     * narrow rule-based behaviour. A `resource-exhaustion`/`auth` answer enters the 1260
     * escalation path unchanged; `undefined` (declined, uncertain, or thrown) means no rescue,
     * so a rescue can never fail a run differently than it would have without one.
     */
    classifyUnmatchedFailure?: (
        evidence: string,
        correlation: DecisionCorrelation,
    ) => Promise<'resource-exhaustion' | 'auth' | undefined>;
    /**
     * Settle the run's pending `executor-failure-class` invocation against its NEXT dispatch result
     * (task 1489 R6): `succeeded` when the dispatch worked, `failed` when the same class persisted.
     * The shared rescue owns the invocation id and the ledger write, so the executor only names
     * the observation. Best effort — absent (the default) settles nothing, and the seam never
     * changes how the run ends.
     */
    settleExecutorFailure?: (runId: string, outcome: 'succeeded' | 'failed') => Promise<void>;
    /**
     * Validated `agent` config block (executors + phase map). Optional — when
     * absent (un-init'd CLI, tests), `--agent auto` resolves via the legacy
     * Tier-1 priority path with no config lookup.
     */
    agentConfig?: AgentConfig;
    /**
     * Provenance of `roles` (R3): 'fallback' iff no config layer supplied an
     * `agent.roles` table. Absent → treated as 'config' (no fallback note).
     */
    rolesSource?: 'config' | 'fallback';
    /**
     * Layer-1 role map resolved at the CLI boundary (0536 R1) from the
     * config-layer role table (ADR-078, `DEFAULT_AGENT_ROLES` fallback) merged with the project's
     * `agent.roles` override. Absent → role selectors are not recognized
     * and fall through to the executor / binary lookup.
     */
    roles?: ReadonlyMap<string, AgentRoleDefinition>;
    /**
     * Optional canonical server EventBus. When provided, every `agent.invoke.*`
     * and `agent.*` event emitted by the underlying AiRunner
     * is also forwarded onto the bus so the system_events tap (R3) and SSE
     * stream can observe it. Same shape as `SystemEventBus`.
     */
    events?: EventBus<Record<string, (event: unknown) => void>>;
    /**
     * Optional shared ProcessRegistry (ts-runtime 0.4.10 / spur#0264). When set,
     * one-shot agent runs appear in the serve-local process watch list alongside
     * supervisor loops. CLI callers leave this unset.
     */
    processRegistry?: ProcessRegistry;
    /**
     * Optional DB accessor for coordination-facing run persistence (ADR-057 wave 1).
     * When set, a spec-id-addressed run persists an occupant pin + path-only
     * artifact refs to `coordination_runs`. Absent (tests without a DB) → no
     * occupant, run still succeeds.
     */
    getDb?: () => Promise<DbAdapter>;
    /**
     * Fresh merged global+project config (0858 R3). The fleet gate a spec-id
     * dispatch runs against reads `agent.fleet` from here — the 0835 carrier was
     * a file, so without this seam the gate would silently find no fleet.
     * Absent (tests) → no fleet declaration is seen.
     */
    reloadAgentConfig?: () => Promise<SpurConfig | null>;
    /**
     * Observed executor latency history (1323 R2/R3). Absent → the executor
     * reads `history_board_model_stats` through {@link AgentServiceContext.getDb};
     * both absent → static timeout/order behavior unchanged.
     */
    historyLatency?: (executors: string[]) => Promise<Record<string, ExecutorLatencyStats>>;
}

// ---------------------------------------------------------------------------
// AgentService
// ---------------------------------------------------------------------------

/** Application-layer orchestration for `spur agent` commands. */
export class AgentService {
    private readonly ctx: AgentServiceContext;
    private readonly resolver: AgentResolver;
    private readonly doctorOps: AgentDoctorOps;
    private readonly runExecutor: AgentRunExecutor;

    constructor(ctx: AgentServiceContext) {
        this.ctx = ctx;
        this.resolver = new AgentResolver(this.ctx);
        this.doctorOps = new AgentDoctorOps(this.ctx, this.resolver);
        this.runExecutor = new AgentRunExecutor(this.ctx, this.resolver);
    }

    // Public: resolve
    // -------------------------------------------------------------------------

    async resolve(flags: Record<string, string | boolean>, deps?: AgentRunDeps): Promise<AgentResolveResult> {
        const outputPolicy: OutputPolicy = { mode: 'buffered' };
        const runner =
            deps?.runner ??
            new AiRunner({
                processExecutor: new NodeProcessExecutor({
                    output: outputPolicy,
                    ...(this.ctx.processRegistry !== undefined ? { registry: this.ctx.processRegistry } : {}),
                }),
            });
        const detector = deps?.detector ?? new AgentDetector({ runner });
        const doctorRunner =
            deps?.doctorRunner ??
            new DoctorRunner({ agentDetector: detector, runner, env: this.ctx.env, probeAuth: false });
        // Public resolve() has no prompt → no stage (0536 R4: prompt text never
        // derives a stage): auto resolution falls through default → priority.
        return this.resolver.resolveAgent(flags, doctorRunner);
    }

    /**
     * 1737: the effective `agent.routing` policy — fresh config when a loader is
     * wired, else the construction-time block. Undefined means legacy routing (R4).
     */
    async routingPolicy(): Promise<RoutingPolicy | undefined> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        return fresh?.agent?.routing ?? this.ctx.agentConfig?.routing;
    }

    /**
     * 1738: the review vendor of a named executor from the effective roster (fresh
     * config when a loader is wired, else the construction-time block).
     */
    async executorVendorOf(executorName: string): Promise<string | undefined> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const executors = fresh?.agent?.executors ?? this.ctx.agentConfig?.executors;
        const entry = executors?.find((e) => e.name === executorName);
        return entry === undefined ? undefined : executorVendor(entry);
    }

    /** 1741: the quota account of a named executor from the effective roster. */
    async executorAccountOf(executorName: string): Promise<string | undefined> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const executors = fresh?.agent?.executors ?? this.ctx.agentConfig?.executors;
        const entry = executors?.find((e) => e.name === executorName);
        return entry === undefined ? undefined : executorAccount(entry);
    }

    /**
     * Current availability of one executor, read through the config loader
     * (B7 R6 / task 0895). The loader cache is keyed on config mtimes and
     * invalidated by the B6 drain's availability write, so this read sees a
     * mid-run disable without any event plumbing. No live loader (tests, old
     * compositions) → falls back to the construction-time roster. Unknown
     * executor or no roster → undefined (treated as enabled by callers).
     */
    async executorAvailability(executorName: string): Promise<ExecutorAvailability | undefined> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const executors = fresh?.agent?.executors ?? this.ctx.agentConfig?.executors;
        const entry = executors?.find((e) => e.name === executorName);
        return entry !== undefined ? normalizeExecutorAvailability(entry.disabled) : undefined;
    }

    /**
     * Re-resolve a role against a FRESH roster (B7 R6 / task 0895): the same
     * resolveRole walk dispatch uses, but availability comes from a live loader
     * read so an executor disabled mid-run is skipped by the eligibility
     * filter. No live loader → identical to {@link resolve} (degradation, never
     * a hard failure — the pin check is the safety net, not the roster).
     */
    async resolveRoleFresh(flags: Record<string, string | boolean>): Promise<AgentResolveResult> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const freshExecutors = fresh?.agent?.executors;
        if (freshExecutors === undefined) return this.resolve(flags);
        const runner = new AiRunner({
            processExecutor: new NodeProcessExecutor({
                output: { mode: 'buffered' },
                ...(this.ctx.processRegistry !== undefined ? { registry: this.ctx.processRegistry } : {}),
            }),
        });
        const doctorRunner = new DoctorRunner({
            agentDetector: new AgentDetector({ runner }),
            runner,
            env: this.ctx.env,
            probeAuth: false,
        });
        return this.resolver.withRosterOverride(freshExecutors, () => this.resolver.resolveAgent(flags, doctorRunner));
    }

    // -------------------------------------------------------------------------
    // Public: list
    // -------------------------------------------------------------------------

    async list(opts: { json: boolean; enveloped?: boolean }, deps?: AgentRunDeps): Promise<number> {
        const detector = deps?.detector ?? new AgentDetector();
        const agents = await detector.detectAll();
        if (opts.json) {
            this.ctx.output.write(toEnvelopeJson({ agents }, { enveloped: opts.enveloped }));
        } else {
            this.ctx.output.write(
                agents
                    .map(
                        (agent) =>
                            `${agent.installed ? 'ok' : 'missing'} ${agent.name}${agent.version ? ` ${agent.version}` : ''}`,
                    )
                    .join('\n'),
            );
        }
        return 0;
    }

    // -------------------------------------------------------------------------
    // Public: doctor
    // -------------------------------------------------------------------------

    async doctor(
        args: {
            json: boolean;
            /** ADR-091 opt-in envelope decision threaded from `--json-envelope` (undefined → env). */
            enveloped?: boolean;
            agent?: string;
            /** B4/0683 R1: opt into model health probing; without it no probe fires. */
            probeHealth?: boolean;
            /** B4/0683 R5: bypass the detection cache, re-run, rewrite it. */
            forceRefresh?: boolean;
            /** 0893 R2: absolute path of the agent-usage snapshot to report; absent → `usage: none`. */
            usageSnapshotPath?: string;
        },
        deps?: AgentRunDeps,
    ): Promise<number> {
        return this.doctorOps.doctor(args, deps);
    }

    // -------------------------------------------------------------------------
    // Public: run
    // -------------------------------------------------------------------------

    async run(
        prompt: string | undefined,
        flags: Record<string, string | boolean>,
        deps?: AgentRunDeps,
    ): Promise<number> {
        const outcome = await this.runExecutor.executeRun(prompt, flags, deps, {
            silent: false,
            // A keyed loop drain that is not a fleet work item still carries the per-drain
            // warm dispatcher on its deps; the executor only branches on the execution field.
            execution: {
                ...this.defaultExecutionOptions(flags),
                ...(deps?.dispatchTurn !== undefined ? { dispatchTurn: deps.dispatchTurn } : {}),
                ...(deps?.signal !== undefined ? { signal: deps.signal } : {}),
            },
        });
        // agent.ts restores Commander's tri-state value under `jsonEnvelope` after the
        // generic camelCase-to-kebab conversion; absence still defers to the env.
        if (!outcome.ok) {
            if (booleanFlag(flags, 'json')) {
                this.ctx.output.write(
                    toEnvelopeJson(
                        { error: { code: 'agent-resolution', message: outcome.message } },
                        {
                            enveloped: jsonEnvelopeFlag(flags),
                            error: {
                                code: 'INTERNAL_ERROR',
                                message: outcome.message,
                                details: { cliCode: 'agent-resolution' },
                            },
                        },
                    ),
                );
            } else {
                this.ctx.output.error(outcome.message);
            }
            return outcome.exitCode;
        }
        const result = outcome.result;
        const jsonOutput = booleanFlag(flags, 'json');
        // Read back the terminal coordination row (if this was a spec-id run) so the
        // additive --json keys match getCoordinationRun's shape exactly.
        const coordination =
            outcome.coordination !== undefined
                ? ((await this.getCoordinationRun(outcome.coordination.occupant.runId)) ?? undefined)
                : undefined;
        // A warm turn returns model-authored finalText, even if the requested mode is JSON.
        const piEvidence =
            jsonOutput &&
            deps?.dispatchTurn === undefined &&
            outcome.invocation?.agent === 'pi' &&
            outcome.invocation.mode === 'json' &&
            result.exitCode === 0 &&
            result.signal === undefined
                ? piResponseEvidence(result.stdout, this.ctx.env.SPUR_PI_PROVIDER_EVIDENCE === '1')
                : undefined;
        const effectiveResult =
            piEvidence?.error === undefined
                ? result
                : {
                      ...result,
                      exitCode: 3,
                      // Keep provider details in the structured Pi stdout; the
                      // process-facing stderr remains a generic failure marker.
                      stderr: result.stderr || 'Pi provider error',
                  };
        this.handleRunOutput(
            effectiveResult,
            jsonOutput,
            jsonEnvelopeFlag(flags),
            coordination,
            outcome.invocation,
            piEvidence?.model,
            piEvidence?.provider,
            piEvidence?.usage,
            piEvidence?.estimatedCostUsd,
        );
        if (effectiveResult.exitCode === 0) return 0;
        if (effectiveResult.signal !== undefined) {
            this.ctx.output.error(`Agent terminated by signal: ${effectiveResult.signal}`);
            return 3;
        }
        this.ctx.output.error(`Agent exited with code ${effectiveResult.exitCode ?? 'null'}`);
        return 3;
    }

    // -------------------------------------------------------------------------
    // Public: runCapture
    // -------------------------------------------------------------------------

    /**
     * Execute an agent prompt and return the captured answer text.
     * Like {@link run} but suppresses all output (diagnostics, streaming,
     * error messages) and returns the agent's stdout as `answer`.
     * Uses buffered output mode to ensure the answer is captured.
     */
    async runCapture(
        prompt: string | undefined,
        flags: Record<string, string | boolean>,
        deps?: AgentRunDeps,
    ): Promise<AgentRunCaptureResult> {
        // Same execution seam as run(): an A2A drain captures through here, so its cancel signal
        // and warm dispatcher must reach the executor too (1422 R2).
        const outcome = await this.runExecutor.executeRun(prompt, flags, deps, {
            silent: true,
            execution: {
                ...this.defaultExecutionOptions(flags),
                ...(deps?.dispatchTurn !== undefined ? { dispatchTurn: deps.dispatchTurn } : {}),
                ...(deps?.signal !== undefined ? { signal: deps.signal } : {}),
            },
        });
        if (!outcome.ok) {
            return { exitCode: outcome.exitCode, answer: '' };
        }
        const result = outcome.result;
        const exitCode = result.exitCode === 0 ? 0 : 3;
        // R2b: forward the diagnostic fields AiRunner already computed (exitCode
        // null + signal on timeout, durationMs always) instead of discarding them —
        // agent.run uses these to write a timeout/failure handoff artifact.
        return {
            exitCode,
            answer: result.stdout,
            durationMs: result.durationMs,
            ...(result.signal !== undefined ? { signal: result.signal } : {}),
            stderr: result.stderr,
        };
    }

    // -------------------------------------------------------------------------
    // Public: runTraced (pipeline / workflow-oriented; non-interactive by contract)
    // -------------------------------------------------------------------------

    /**
     * Execute an agent prompt under a non-interactive contract and return the
     * resolved {@link AgentRunInvocation} alongside captured stdout/stderr and
     * diagnostic fields. Designed for the pipeline `agent.run` action so a
     * translated slash command (e.g. `/sp:dev-run --mode implement … --auto`)
     * cannot stall waiting on an interactive stdin that never arrives (R3 /
     * task 0295), and so the workflow run trace can record what was actually
     * dispatched (R1).
     *
     * Contract:
     *  - Output is pipe-no-TTY (`{ mode: 'pipe' }`) when nonInteractive — the
     *    agent subprocess never inherits the parent's stdout, so it cannot
     *    perceive an interactive terminal. Direct `spur agent run` keeps its
     *    interactive streaming behavior because it uses {@link run}, not this.
     *  - Silent/json paths still use buffered mode.
     *  - Exit-code mapping matches {@link runCapture}: 0 success, 3 agent
     *    failure / signal, 2 validation/dispatch error.
     *
     * On validation failure (bad `--mode`, missing prompt, unknown agent),
     * `invocation` is `undefined` and `message` carries the reason.
     */
    async runTraced(
        prompt: string | undefined,
        flags: Record<string, string | boolean>,
        deps?: AgentRunDeps,
        execution?: AgentExecutionOptions,
    ): Promise<AgentRunTracedResult> {
        const outcome = await this.runExecutor.executeRun(prompt, flags, deps, {
            silent: true,
            nonInteractive: true,
            execution: execution ?? this.defaultExecutionOptions(flags),
        });
        if (!outcome.ok) {
            return {
                exitCode: outcome.exitCode,
                stdout: '',
                message: outcome.message,
                ...(outcome.quotaWait !== undefined ? { quotaWait: outcome.quotaWait } : {}),
            };
        }
        const result = outcome.result;
        const exitCode = result.exitCode === 0 ? 0 : 3;
        return {
            exitCode,
            invocation: outcome.invocation,
            ...(outcome.ladder !== undefined ? { ladder: outcome.ladder } : {}),
            stdout: result.stdout,
            stderr: result.stderr,
            durationMs: result.durationMs,
            ...(result.signal !== undefined ? { signal: result.signal } : {}),
            // R2 (0707): read ONLY the typed `usage` field off the runner result —
            // human stdout/stderr is never parsed for accounting. The installed
            // runner exposes no structured usage, so this normalizes to the
            // honest `unavailable` shape until the facade supplies typed fields.
            usage: normalizeAgentUsage(
                // SAFETY: dispatchers attach `usage` onto the result object at
                // runtime; the visible AgentRunResult type predates that field.
                // pi-lens-ignore: require-safety-comment-for-as-unknown-as
                (result as unknown as { usage?: unknown }).usage,
                'runner result carries no structured usage',
            ),
        };
    }

    private defaultExecutionOptions(flags: Record<string, string | boolean>): AgentExecutionOptions {
        const runId = stringFlag(flags, 'run-id', '') || crypto.randomUUID();
        // Task 1273: a keyed fleet run pins one execution identity across all its
        // phase marks, so every phase row joins by the same (runId, executionId).
        const executionId = stringFlag(flags, 'execution-id', '') || crypto.randomUUID();
        const observer =
            this.ctx.events === undefined
                ? undefined
                : (event: import('../observability/agent-execution').AgentExecutionEvent) => {
                      // Phase marks ride their own `fleet.phase.*` name (task 1273) so the
                      // KPI driver selects them without decoding `agent.execution` payloads.
                      if (event.kind === 'phase') {
                          void this.ctx.events?.emit(`fleet.phase.${event.phase}`, event);
                          return;
                      }
                      void this.ctx.events?.emit('agent.execution', event);
                  };
        return {
            correlation: { runId, executionId },
            ...(observer !== undefined ? { observer } : {}),
        };
    }

    // -------------------------------------------------------------------------
    // Private: output handling
    // -------------------------------------------------------------------------

    // -----------------------------------------------------------------------
    // Public: coordination (ADR-057 wave 1)
    // -----------------------------------------------------------------------

    /** Project-scoped count projection. A missing store is not evidence of zero activity. */
    async runCounts() {
        if (!this.ctx.getDb) throw new Error('Project run store unavailable');
        return new CoordinationRunDao(await this.ctx.getDb()).countByStatus();
    }

    /**
     * Resolve the live occupant for a spec id. A kind-only lookup is rejected
     * (R1): an occupant must be addressed by specId since multiple specs can
     * share the same coding-agent type. Returns null when no DB is wired or no
     * run exists for the spec.
     */
    async getOccupant(by: { specId: string } | { agentKind: string }): Promise<OccupantRef | null> {
        if ('agentKind' in by) {
            throw new Error('occupant_lookup_kind_rejected: address the occupant by specId, not agentKind');
        }
        if (this.ctx.getDb === undefined) return null;
        const dao = new CoordinationRunDao(await this.ctx.getDb());
        const row = await dao.getLatestBySpecId(by.specId);
        if (row === null) return null;
        return {
            specId: row.spec_id,
            agentKind: row.agent_kind,
            processId: row.process_id,
            runId: row.run_id,
            generation: row.generation,
        };
    }

    /**
     * Read a coordination-facing run by runId — the shape a sibling agent receives
     * (R2). Returns occupant pin + path-only artifact refs; never stdout/stderr
     * bodies. Null when no DB or no such run.
     */
    async getCoordinationRun(runId: string): Promise<CoordinationRun | null> {
        if (this.ctx.getDb === undefined) return null;
        const dao = new CoordinationRunDao(await this.ctx.getDb());
        const row = await dao.getByRunId(runId);
        if (row === null) return null;
        return {
            occupant: {
                specId: row.spec_id,
                agentKind: row.agent_kind,
                processId: row.process_id,
                runId: row.run_id,
                generation: row.generation,
            },
            status: row.status as CoordinationRun['status'],
            startedAt: row.started_at,
            completedAt: row.completed_at,
            artifactRefs: parseArtifactRefs(row.artifact_refs_json),
        };
    }

    // -----------------------------------------------------------------------
    // Private: output handling
    // -----------------------------------------------------------------------

    private handleRunOutput(
        result: AgentRunResult,
        jsonOutput: boolean,
        /** ADR-091 opt-in envelope decision threaded from `--json-envelope` (undefined → env). */
        enveloped: boolean | undefined,
        coordination?: CoordinationRun,
        invocation?: AgentRunInvocation,
        responseModel?: string,
        responseProvider?: 'opencode',
        usage?: PiResponseEvidence['usage'],
        estimatedCostUsd?: number,
    ): void {
        if (jsonOutput) {
            this.ctx.output.write(
                toEnvelopeJson(
                    {
                        exitCode: result.exitCode,
                        stdout: result.stdout,
                        stderr: result.stderr,
                        ...(result.signal !== undefined ? { signal: result.signal } : {}),
                        durationMs: result.durationMs,
                        ...(usage === undefined ? {} : { usage }),
                        ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
                        // Resolution attribution (0536 R1/R2): the resolved agent,
                        // source, and — when role-resolved or executor-pinned — the
                        // role, its tier, and the executor entry that won.
                        ...(invocation !== undefined
                            ? {
                                  resolved: {
                                      ...(invocation.role !== undefined ? { role: invocation.role } : {}),
                                      ...(invocation.roleOrigin !== undefined
                                          ? { roleOrigin: invocation.roleOrigin }
                                          : {}),
                                      ...(invocation.tier !== undefined ? { tier: invocation.tier } : {}),
                                      ...(invocation.executor !== undefined ? { executor: invocation.executor } : {}),
                                      ...(responseModel === undefined ? {} : { model: responseModel }),
                                      ...(responseProvider === undefined ? {} : { provider: responseProvider }),
                                      agent: invocation.agent,
                                      source: invocation.source,
                                  },
                              }
                            : {}),
                        ...(coordination?.occupant !== undefined ? { occupant: coordination.occupant } : {}),
                        ...(coordination !== undefined
                            ? {
                                  run: {
                                      status: coordination.status,
                                      startedAt: coordination.startedAt,
                                      completedAt: coordination.completedAt,
                                      artifactRefs: coordination.artifactRefs,
                                  },
                              }
                            : {}),
                    },
                    { enveloped },
                ),
            );
            return;
        }

        const isTTY = isatty(1);
        if (!isTTY) {
            if (result.stdout.length > 0) this.ctx.output.write(result.stdout);
            if (result.stderr.length > 0) this.ctx.output.error(result.stderr);
        }
    }
}
