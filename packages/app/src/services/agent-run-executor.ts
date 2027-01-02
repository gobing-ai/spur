import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { isatty } from 'node:tty';
import { normalizeExecutorAvailability } from '@gobing-ai/spur-config';
import {
    AgentExecutorUpdateDao,
    type CoordinationArtifactRef,
    CoordinationRunDao,
    type CoordinationRunReceipt,
    type ExecutorLatencyStats,
    type OccupantRef,
    SystemEventDao,
    TIER_RANK,
} from '@gobing-ai/spur-domain';
import {
    AgentDetector,
    type AgentName,
    type AgentRunCorrelation,
    type AgentRunResult,
    DoctorRunner,
    getAgentShim,
    isClaudeStyleSlashCommand,
    type PromptOptions,
    TIER2_AGENTS,
    type TurnOutcome,
    translateSlashCommand,
} from '@gobing-ai/ts-ai-runner';
import type { EventBus } from '@gobing-ai/ts-infra';
import {
    NodeProcessExecutor,
    type OutputPolicy,
    type ProcessEvents,
    type ProcessOptions,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import { executorFailureOutcome } from '../decision/decision-outcome';
import {
    AgentExecutionLifecycle,
    type AgentExecutionOptions,
    type AgentRoutingAttribution,
    type CapabilityEvidenceEntry,
    configuredSecretValues,
} from '../observability/agent-execution';
import { AgentRunLog } from '../observability/agent-run-log';
import { FRESH_SESSION_ROLES } from '../workflow/fleet-dispatch';
import { readWorkflowRunRecord } from '../workflow/run-record';
import { loadExecutorLatency, resolveAdaptiveTimeoutMs } from './adaptive-timeout';
import { SpurAiRunner } from './agent-identity';
import { sanitizeInvocationArgv, traceSafePrompt } from './agent-invocation-sanitize';
import type { AgentResolver } from './agent-resolver';
import { buildRoutingAttribution, classifyObjectiveFailure } from './agent-routing-attribution';
import { booleanFlag, parseTagsFlag, stringFlag } from './agent-run-flags';
import { agentRunPreflight, parseRequiresCapabilitiesFlag } from './agent-run-preflight';
import type {
    AgentLadderDecision,
    AgentResolveResult,
    AgentRunDeps,
    AgentRunInvocation,
    AgentServiceContext,
} from './agent-service';
import { normalizeAgentUsage } from './agent-usage';
import {
    capabilityDiagnostic,
    capabilityEvidence,
    checkSessionCapabilities,
    evaluateCapabilities,
} from './capability-attestation';
import { bridgeEventBus, withInvokeRouting } from './event-bridge';
import { getExecutorTier } from './executor-tier';
import { executorUnavailabilityEvidence, permissionFailureEvidence } from './failure-classification';
import { piExtension, piMemberArgs, requireFleetShellPolicy } from './pi-member';
import { RunSessionObserver, type RunSessionOverlapRegistry } from './run-session-observer';
import { decideQuota, isRoutingStage, routingActive, type StageRequest } from './stage-routing';

/** 1740: a confirmed quota exhaustion that must wait for a reset. */
export interface QuotaWait {
    until: string;
    reason: string;
    stage: string;
}

/** Climb-ledger attempt for a climb decided before dispatch; ladder attempts count from 0. */
const PRE_DISPATCH_ATTEMPT = -1;

/** The run result that asks the caller to pause until the quota resets. */
function quotaWaitResult(wait: QuotaWait): { ok: false; exitCode: number; message: string; quotaWait: QuotaWait } {
    return {
        ok: false,
        exitCode: 2,
        message: `quota exhausted at ${wait.stage}: ${wait.reason} (until ${wait.until})`,
        quotaWait: wait,
    };
}

/** Executor stage ids → routing stages (1740). Unknown ids fall back to `implement`. */
function routingStageOf(stageId: string): StageRequest['stage'] {
    if (stageId === 'design' || stageId === 'plan') return 'design';
    if (stageId === 'repair' || stageId === 'remediate') return 'repair';
    if (stageId === 'verify' || stageId === 'review' || stageId === 'dev-review') return 'verify';
    return 'implement';
}

import { resolveRunRecordDir } from './run-storage';

/**
 * Signal marker for a warm turn that ended `outcome-unknown` (task 1275, G74 R4). The exit code
 * alone cannot distinguish "the agent failed" from "we could not establish the terminal state",
 * and those must never conflate: R4 keeps uncertain writing work uncertain rather than failed.
 */
export const TURN_OUTCOME_UNKNOWN_SIGNAL = 'TURN_OUTCOME_UNKNOWN';

/**
 * Map one warm turn's normalized terminal onto the executor's process-result shape (design
 * `fleet-task-turn-execution` §4). A native `success` becomes exit 0 precisely so that the action
 * contract below (expectFile/answerFile) remains the sole success authority; a `success` that
 * missed its artifact therefore still ends `contract-violation`.
 */
function warmResult(outcome: TurnOutcome, startedAt: number): AgentRunResult {
    const durationMs = Date.now() - startedAt;
    const stdout = outcome.finalText ?? '';
    if (outcome.kind === 'success') return { exitCode: 0, stdout, stderr: '', durationMs };
    if (outcome.kind === 'outcome-unknown') {
        return { exitCode: 3, stdout, stderr: '', durationMs, signal: TURN_OUTCOME_UNKNOWN_SIGNAL };
    }
    if (outcome.kind === 'interrupted') {
        return { exitCode: 3, stdout, stderr: '', durationMs, signal: 'interrupted' };
    }
    return { exitCode: 3, stdout, stderr: '', durationMs };
}

/**
 * Process executor that reports each dispatched subprocess's OS pid.
 *
 * `AiRunner` owns the `run()` options for an agent dispatch, so the pid sink
 * cannot be threaded through the call site — it is injected here instead, at
 * the one place Spur constructs the executor. Any `onSpawn` the caller supplied
 * still runs; this only appends an observer.
 */
export class PidObservingProcessExecutor extends NodeProcessExecutor {
    constructor(
        config: ConstructorParameters<typeof NodeProcessExecutor>[0],
        private readonly publishPid: (pid: number) => void,
    ) {
        super(config);
    }

    override async run(options: ProcessOptions): Promise<ProcessResult> {
        return super.run({
            ...options,
            onSpawn: (pid: number) => {
                options.onSpawn?.(pid);
                this.publishPid(pid);
            },
        });
    }
}

/**
 * Process executor that stamps the dispatching run's effective role into every
 * spawned subprocess environment as `SPUR_ROLE` (0551). Recursive by
 * construction: a child `spur agent run` reads it as its inherited role when it
 * declares none of its own. An empty value strips a parent's stale role
 * (stage/default/priority resolutions dispatch with no role). Preserves any
 * caller-supplied env (ai-runner correlation vars) — `SPUR_ROLE` is the only
 * key overridden.
 */
export class RolePropagatingProcessExecutor extends PidObservingProcessExecutor {
    private roleEnv = '';
    private specIdEnv = '';
    memberWorkflow = false;
    piProviderEvidence = false;
    private operationEnv = '';

    /** Set the role stamped into subsequent spawns; undefined strips. */
    setRoleEnv(role: string | undefined): void {
        this.roleEnv = role ?? '';
    }

    /**
     * Set the occupant spec id stamped into subsequent spawns (G73 R4, task 1080);
     * undefined strips. A drained `svc.run` member otherwise carries no fleet identity —
     * the supervisor path stamps persistent members, and this is the same stamp for a
     * member dispatched through `spur agent run --spec <id>`.
     */
    setSpecIdEnv(specId: string | undefined): void {
        this.specIdEnv = specId ?? '';
    }

    /**
     * Set the operation call context stamped into subsequent spawns (G85 1685); undefined strips
     * a parent's stale value so a fresh call never inherits a foreign operation identity.
     */
    setOperationEnv(operation: string | undefined): void {
        this.operationEnv = operation ?? '';
    }

    override async run(options: ProcessOptions): Promise<ProcessResult> {
        let args = options.args;
        if (basename(options.command) === 'pi' && args?.includes('-p')) {
            if (this.memberWorkflow || this.specIdEnv) args = piMemberArgs(args);
            else if (
                this.piProviderEvidence &&
                args.includes('--mode') &&
                args[args.indexOf('--mode') + 1] === 'json'
            ) {
                args = ['--extension', piExtension('pi-attribution'), ...args];
            }
        }
        return super.run({
            ...options,
            ...(args === undefined ? {} : { args }),
            env: {
                ...options.env,
                SPUR_ROLE: this.roleEnv,
                SPUR_SPEC_ID: this.specIdEnv,
                SPUR_OPERATION: this.operationEnv,
            },
        });
    }
}

/**
 * The dispatch core behind `spur agent run` for {@link AgentService} (shared by `run`, `runCapture`
 * and `runTraced`): launch validation, the execution lifecycle, the escalation ladder, session
 * observation and coordination-run persistence. Owns the per-service in-flight session-root
 * registry (feature E6).
 */
export class AgentRunExecutor {
    constructor(
        private readonly ctx: AgentServiceContext,
        private readonly resolver: AgentResolver,
    ) {}

    /**
     * Shared per-process in-flight session-root registry (feature E6): two
     * concurrent runs of the same agent in the same root must not both claim
     * the same session file — the second watermark flags both as overlapping
     * (R3) and neither writes an exact mapping.
     */
    private readonly sessionRootRegistry: RunSessionOverlapRegistry = { active: new Map(), overlapped: new Set() };

    /**
     * Run-scoped executor circuit breaker (1323 R1): executors proven
     * unavailable in a run are excluded from every later dispatch of that run —
     * including retry-bound nodes — instead of being relearned per dispatch.
     * Keyed by workflow run id (the correlation the action passes); a direct
     * CLI run mints its own id, so the scope never crosses runs (no cross-run
     * persistence — that is the B5/B6 availability lifecycle's job). Bounded:
     * oldest entries are evicted past the cap so a long-lived service cannot
     * grow the map without limit.
     */
    private readonly runBreakers = new Map<string, { executors: Set<string>; touchedAt: number }>();
    private static readonly BREAKER_CAP = 256;

    private breakerFor(runId: string): { executors: Set<string>; touchedAt: number } {
        let breaker = this.runBreakers.get(runId);
        if (breaker === undefined) {
            breaker = { executors: new Set(), touchedAt: Date.now() };
            this.runBreakers.set(runId, breaker);
            if (this.runBreakers.size > AgentRunExecutor.BREAKER_CAP) {
                const oldest = [...this.runBreakers.entries()].sort((a, b) => a[1].touchedAt - b[1].touchedAt);
                for (const [key] of oldest.slice(0, this.runBreakers.size - AgentRunExecutor.BREAKER_CAP)) {
                    this.runBreakers.delete(key);
                }
            }
        }
        breaker.touchedAt = Date.now();
        return breaker;
    }

    /** Record one adaptive-ladder decision (1323 AC3) and mirror it onto the event bus. */
    private recordLadderDecision(
        decisions: AgentLadderDecision[],
        identity: { runId: string; executionId: string; actionId?: string },
        events: AgentServiceContext['events'],
        decision: Omit<AgentLadderDecision, 'at'>,
    ): void {
        const row: AgentLadderDecision = { ...decision, at: new Date().toISOString() };
        decisions.push(row);
        if (events !== undefined) {
            void events.emit('agent.invoke.ladder', {
                runId: identity.runId,
                executionId: identity.executionId,
                ...(identity.actionId !== undefined ? { actionId: identity.actionId } : {}),
                ...row,
                severity: 'warning',
            });
        }
    }

    // -------------------------------------------------------------------------
    // Private: executeRun (shared by run and runCapture)
    // -------------------------------------------------------------------------

    /**
     * Core execution logic shared by {@link run}, {@link runCapture}, and
     * {@link runTraced}.
     *
     * @param options.silent  suppress all output and force buffered mode so the
     *   caller can read `result.stdout` (used by `runCapture` and `runTraced`).
     * @param options.nonInteractive force pipe-no-TTY output (live onOutput, no TTY) so
     *   the subprocess cannot perceive an interactive terminal (R3 / task 0295).
     *   Implies `silent` semantics for output-policy selection but does NOT
     *   suppress diagnostics on its own — pass `silent: true` too for that.
     *   Used by `runTraced`.
     */
    async executeRun(
        prompt: string | undefined,
        flags: Record<string, string | boolean>,
        deps: AgentRunDeps | undefined,
        options: { silent: boolean; nonInteractive?: boolean; execution?: AgentExecutionOptions },
    ): Promise<
        | {
              ok: true;
              result: AgentRunResult;
              invocation: AgentRunInvocation;
              /** 1323 AC3: recorded adaptive-ladder decisions, when any occurred. */
              ladder?: AgentLadderDecision[];
              coordination?: { occupant: OccupantRef };
          }
        | { ok: false; exitCode: number; message: string; quotaWait?: QuotaWait }
    > {
        const silent = options.silent;
        const nonInteractive = options.nonInteractive === true;

        // Launch guard + flag validation (fleet spec, --mode, --cwd, --timeout, prompt).
        const launch = await agentRunPreflight(this.ctx, prompt, flags);
        if (!launch.ok) return launch;
        const { requestMessageIds, mode, cwd, timeoutMs, continueFlag } = launch;

        // determine output mode.
        // - silent or --json → buffered (capture stdout)
        // - nonInteractive (pipeline agent.run / H83 R5): **pipe** — stdin ignore,
        //   no TTY inherit, stdout/stderr piped so onOutput fires mid-run. Do NOT use
        //   `{ mode: 'stream', isTTY: false }` — that path falls through to buffered
        //   `all: true` in ts-runtime and loses live streaming (task 0448 residual).
        // - otherwise (direct `spur agent run` from a TTY) → stream + inherit.
        const jsonOutput = silent || booleanFlag(flags, 'json');
        // nonInteractive (pipeline agent.run / H83 R5): pipe-no-TTY — stdin
        // ignore, no TTY inherit, stdout/stderr piped so onOutput fires mid-run
        // (@gobing-ai/ts-runtime ≥0.4.19). Do not use stream+isTTY:false — that
        // falls through to buffered `all: true` and loses live streaming.
        const outputPolicy: OutputPolicy = nonInteractive
            ? { mode: 'pipe' }
            : silent || jsonOutput
              ? { mode: 'buffered' }
              : { mode: 'stream', isTTY: isatty(1) };
        const outputMode = outputPolicy.mode;

        // Bridges the dispatched subprocess's pid to the lifecycle, which is
        // constructed below (it spans the whole escalation chain, so it cannot be
        // built before the runner). Assigned once that lifecycle exists; until
        // then a spawn simply has no observer.
        let publishPid: ((pid: number) => void) | undefined;

        // deps or defaults. When the service has a server EventBus, thread it
        // onto the runner so `agent.invoke.*` emits also reach the system_events
        // tap (task 0221 R3).
        // Constructed even when deps.runner is injected (then unused — it is
        // side-effect free): one shape for every caller of this method.
        const dispatchExecutor = new RolePropagatingProcessExecutor(
            {
                output: outputPolicy,
                ...(this.ctx.processRegistry !== undefined ? { registry: this.ctx.processRegistry } : {}),
            },
            (pid) => publishPid?.(pid),
        );
        dispatchExecutor.piProviderEvidence =
            booleanFlag(flags, 'json') && flags.mode === 'json' && this.ctx.env.SPUR_PI_PROVIDER_EVIDENCE === '1';
        // Routing decision attribution (0545 R1): the funnel's result is
        // stamped into the per-run invoke bridge after resolution and per
        // escalation hop, so the `agent.invoke.*` rows the ledger already
        // writes carry role/tier/executor/source. The holder is filled after
        // `resolveAgent` below and re-stamped on each escalation re-resolve —
        // the invoke bridge reads it at emit time.
        let routing: AgentRoutingAttribution | undefined;
        // 0869 R3: the dispatching run's correlation identity, computed once and
        // shared by the invoke bridge and the execution lifecycle. Resolution
        // probes (version/auth) run before the lifecycle exists and emit
        // `agent.invoke.*` without a correlation, so the bridge stamps this same
        // id onto them — every invoke event is attributable to the run that paid
        // for it, never inferred at read time.
        const runCorrelation: AgentRunCorrelation = options.execution?.correlation ?? {
            runId: crypto.randomUUID(),
            executionId: crypto.randomUUID(),
        };
        const invokeBridge = this.ctx.events !== undefined ? bridgeEventBus(this.ctx.events) : undefined;
        let receiptRunId: string | undefined;
        const pendingExits: Record<string, unknown>[] = [];
        const publishExit = async (detail: Record<string, unknown>): Promise<void> => {
            const correlation = detail.correlation;
            if (
                receiptRunId !== undefined &&
                correlation !== null &&
                typeof correlation === 'object' &&
                'runId' in correlation &&
                correlation.runId === receiptRunId
            ) {
                pendingExits.push(detail);
            } else {
                await this.ctx.events?.emit('agent.invoke.exit', detail);
            }
        };
        const runner =
            deps?.runner ??
            new SpurAiRunner({
                processExecutor: dispatchExecutor,
                ...(invokeBridge !== undefined
                    ? {
                          events: withInvokeRouting(
                              invokeBridge,
                              () => routing,
                              publishExit,
                              () => runCorrelation,
                          ),
                      }
                    : {}),
                ...(invokeBridge !== undefined
                    ? {
                          // SAFETY: the application bus is EventMap-wide; 0.6.0 narrowed the
                          // runner's processEvents parameter to the process-event slice it emits.
                          processEvents: invokeBridge as unknown as EventBus<ProcessEvents>,
                      }
                    : {}),
            });

        const detector = deps?.detector ?? new AgentDetector({ runner });
        const doctorRunner =
            deps?.doctorRunner ??
            new DoctorRunner({ agentDetector: detector, runner, env: this.ctx.env, probeAuth: false });

        // resolve agent — prompt text never derives a stage (0536 R4)
        const resolved = await this.resolver.resolveAgent(flags, doctorRunner);
        // 1740: quota may have emptied the floor tier before this run started, so the climb
        // decision runs here too — not only when a dispatch fails.
        const initialRoute = await this.decideInitialRoute(
            flags,
            stringFlag(flags, 'run-id', runCorrelation.runId),
            resolved,
        );
        if (initialRoute.stop !== undefined) return initialRoute.stop;
        if (!resolved.ok) {
            return { ok: false, exitCode: resolved.exitCode, message: resolved.message };
        }
        // 0545 R1: the funnel's decision is the attribution for this run's
        // lifecycle events (started event + agent.invoke.* payloads).
        routing = buildRoutingAttribution(resolved);
        // Escalation state (0407): mutable per-iteration tracking. `runFlags`
        // is a shallow copy so each escalation can inject `signal` +
        // `from-executor` without mutating the caller's flags.
        const runFlags: Record<string, string | boolean> = { ...flags };
        let currentAgent: AgentName = resolved.agent;
        let currentModel = resolved.model;
        let currentSource = resolved.source;
        let currentStage = resolved.stage;
        // Role attribution (0536 R1/R2): stable per run — role resolution never
        // escalates (no stage context) and pins carry no role in this task.
        let currentRole = resolved.role;
        let currentRoleOrigin = resolved.roleOrigin;
        // Propagate the effective role into every dispatched subprocess (0551):
        // doctor/detector probes spawned during resolution above ran with
        // SPUR_ROLE='' (stripped) — harmless; children need the resolved role.
        dispatchExecutor.setRoleEnv(currentRole);
        let currentTier = resolved.tier;
        let currentExecutor = resolved.executor;
        let currentVendorFallback = resolved.vendorFallbackReason;
        let currentRouteReason = initialRoute.routeReason;
        const attemptedExecutors = new Set<string>(currentStage ? [currentStage.executorName] : []);
        // 0799 R3: structured quota exhaustion excludes the executor from THIS
        // invocation's fallback set immediately — the event is filtered to this
        // run's correlation id, so only executors this run actually drove are
        // captured; the durable application is the separate consumer's job.
        const runQuotaExhaustedExecutors = new Set<string>();
        // 1734: only executors the run actually lost to quota — the resolver derives the
        // exhausted account set from this, never from ordinary attempted names.
        const quotaFailedExecutors = new Set<string>();
        // 1740: a confirmed quota exhaustion that must wait for a reset pauses the run
        // instead of climbing; the caller turns this into a workflow wait.
        let quotaWait: QuotaWait | undefined;
        let quotaAsk: string | undefined;
        // Capability gate input (0706 R4): parsed+validated once here BEFORE registering
        // any listeners or DB rows; invalid shapes fail closed (exit 2) with zero leaked handles.
        const capabilityFlag = parseRequiresCapabilitiesFlag(flags);
        if (!capabilityFlag.ok) return capabilityFlag;
        const requiresCapabilities = capabilityFlag.requiresCapabilities;

        // 0540 R2: the tiers in play ride the exhaustion report alongside the
        // executors tried — a bare executor list cannot say how far the ladder
        // climbed.
        const tiersAttempted = new Set<string>(currentStage ? [currentStage.executorTier] : []);

        // 1323: run-scoped breaker + adaptive-ladder decision log + per-call
        // latency-history cache. `attemptedExecutors` is the per-attempt seam;
        // the breaker persists the exclusion across attempts and nodes of the
        // SAME run (the action correlates retries with the same run id).
        // 1323 R1: the workflow action correlates retries by stamping the run id on the
        // flags (agent-run.ts `flags['run-id'] = context.runId`), so that id scopes the
        // breaker; a direct CLI run without it falls back to the minted correlation id.
        const breaker = this.breakerFor(stringFlag(flags, 'run-id', runCorrelation.runId));
        const ladderDecisions: AgentLadderDecision[] = [];
        const latencyCache = new Map<string, ExecutorLatencyStats | undefined>();

        // Tier-2 warning (suppressed in json/silent mode) — first agent only.
        if (!jsonOutput && TIER2_AGENTS.has(currentAgent)) {
            this.ctx.output.error(`Warning: ${currentAgent} is a Tier-2 agent (TUI/gateway only)`);
        }

        // Flag-derived values that do not change across iterations.
        // 1255 R1/R2: this is the model chosen for the SELECTED executor — an explicit
        // caller/action override, or the executor pin's own model forwarded by the action.
        // It binds to that executor for the initial dispatch only: `currentModel` below is
        // the current executor's model, and an escalation replaces the executor (0407), so
        // the frozen preference must not follow the run onto a different executor.
        const explicitModel = stringFlag(flags, 'model', '') || undefined;
        const purpose = stringFlag(flags, 'purpose', '') || undefined;
        const tags = parseTagsFlag(flags);
        const systemPrompt = stringFlag(flags, 'system-prompt', '') || undefined;
        const taskId = stringFlag(flags, 'task', '') || undefined;
        const freshRole =
            options.execution?.dispatchTurn !== undefined && FRESH_SESSION_ROLES.includes(currentRole ?? '');
        const sessionDir = freshRole
            ? undefined
            : stringFlag(flags, 'session-dir', '') || stringFlag(flags, 'sessionDir', '') || undefined;
        const sessionId = freshRole
            ? undefined
            : stringFlag(flags, 'session-id', '') || stringFlag(flags, 'sessionId', '') || undefined;

        // Lifecycle + signal handlers set up ONCE, shared across all dispatches
        // (0407): a single AgentExecutionLifecycle spans the escalation chain,
        // and a single AbortController lets SIGTERM/SIGINT cancel any dispatch.
        const controller = new AbortController();
        const onTerminate = () => controller.abort();
        const onExternalAbort = () => controller.abort();
        const lifecycle = new AgentExecutionLifecycle(
            options.execution?.observer,
            runCorrelation,
            configuredSecretValues(this.ctx.env),
            options.execution?.heartbeatMs,
        );
        const onQuotaExhausted = (event: unknown): void => {
            const candidate = event as
                | { attribution?: { executor?: string }; correlation?: { runId?: string } }
                | undefined;
            if (candidate?.correlation?.runId !== lifecycle.identity.runId) return;
            const executor = candidate.attribution?.executor ?? currentExecutor;
            if (typeof executor === 'string' && executor.length > 0) {
                runQuotaExhaustedExecutors.add(executor);
                quotaFailedExecutors.add(executor);
            }
        };
        const quotaEventBridge = this.ctx.events;
        if (quotaEventBridge !== undefined) quotaEventBridge.on('agent.quota.exhausted', onQuotaExhausted);
        publishPid = (pid) => lifecycle.setPid(pid);
        process.on('SIGTERM', onTerminate);
        process.on('SIGINT', onTerminate);
        options.execution?.signal?.addEventListener('abort', onExternalAbort, { once: true });
        if (options.execution?.signal?.aborted === true) controller.abort();

        // Occupant pin (ADR-057 wave 1 R1): when addressed by a spec id, persist a
        // coordination-facing run row so a sibling agent can address it by runId.
        // generation = max(generation for spec_id) + 1 — monotonic per spec. The
        // supervisor-process-shared-generation refinement is handoff 0530; Wave 1
        // only needs an addressable, monotonic pin (ponytail: one source of truth).
        const specId = stringFlag(flags, 'spec-id', '');
        // G73 R4 (1080): the report hooks read SPUR_SPEC_ID from the child env, so a
        // spec-id-addressed run stamps it here — the same seam as SPUR_ROLE above, and the
        // only place a drained `svc.run` member learns its fleet identity (the supervisor
        // path stamps persistent members; this covers everyone else).
        dispatchExecutor.setSpecIdEnv(specId);
        dispatchExecutor.memberWorkflow = flags['fleet-member'] === true || flags.drain === true;
        // G85 1685: the operation call context rides the dispatch as an internal flag (the REST
        // job, the member turn) or an inherited value the workflow start wrote; the child gets it
        // in SPUR_OPERATION so its nested runs inherit the same identity.
        const operationEnv =
            typeof flags.operation === 'string' ? flags.operation : (this.ctx.env.SPUR_OPERATION ?? '');
        dispatchExecutor.setOperationEnv(operationEnv);
        const step = stringFlag(flags, 'step', '');
        const coordinationRunId = step !== '' ? `${runCorrelation.runId}:${step}` : runCorrelation.runId;
        // 1076 R3 (ADR-132): the lineage edge. A workflow dispatch names its parent in the
        // request key (`<runId>/<state>`, set by `drainIntoPrompt`); a nested agent run inherits
        // `SPUR_RUN_ID` from the run that spawned it (ts-ai-runner injects that name verbatim).
        // A strategy dispatch has neither and is a root.
        const flagParentRunId = stringFlag(flags, 'parentRunId', '') || stringFlag(flags, 'parent-run-id', '');
        const envParentRunId = this.ctx.env.SPUR_RUN_ID ?? '';
        const parentRunId =
            flagParentRunId !== ''
                ? flagParentRunId
                : envParentRunId !== '' && envParentRunId !== coordinationRunId
                  ? envParentRunId
                  : undefined;
        // 1076 R1 (ADR-132): every execution gets a durable record. Opened beside the workflow
        // run records so one trace reader covers both, and closed in the `finally` below. An
        // unwritable directory leaves it inert — the record never fails the run (R8).
        const agentLog = new AgentRunLog({
            dir: join(this.ctx.cwd, '.spur', 'memory', 'runs'),
            runId: runCorrelation.runId,
            secrets: configuredSecretValues(this.ctx.env),
        });
        let occupantRef: OccupantRef | undefined;
        let result: AgentRunResult | undefined;
        let invocation: AgentRunInvocation | undefined;
        let warmSession: { agent: AgentName; sessionId: string } | undefined;
        let dispatchStartedAt = Date.now();
        // 1327: start-once flag, not `attempt === 0` — the 1323 R2 timeout-exhausted-skip can
        // `continue` past attempt 0 without dispatching, which must not suppress the run's
        // started event (and its heartbeats) for the executor that actually runs.
        let lifecycleStarted = false;
        let sessionObserver: RunSessionObserver | undefined;
        let coordinationRowInserted = false;

        const excludedExecutors = (): Set<string> => new Set([...attemptedExecutors, ...breaker.executors]);
        const applyResolvedAttempt = (
            next: Extract<Awaited<ReturnType<AgentResolver['resolveAgent']>>, { ok: true }>,
        ): void => {
            currentAgent = next.agent;
            currentModel = next.model;
            currentSource = next.source;
            currentStage = next.stage;
            currentRole = next.role;
            currentRoleOrigin = next.roleOrigin;
            dispatchExecutor.setRoleEnv(currentRole);
            currentTier = next.tier;
            currentExecutor = next.executor;
            currentVendorFallback = next.vendorFallbackReason;
            currentRouteReason = undefined;
            routing = buildRoutingAttribution(next);
            if (next.stage !== undefined) {
                attemptedExecutors.add(next.stage.executorName);
                tiersAttempted.add(next.stage.executorTier);
            }
        };

        try {
            agentLog.writeHeader(
                `spur agent run ${coordinationRunId} — ${currentAgent} — started ${new Date().toISOString()}`,
            );
            // 1333 R4 / ADR-148 invariant 6: a named-member dispatch records the delivery it took
            // and why in the run's durable record — the cold rung is never invisible.
            const dispatchDelivery =
                stringFlag(flags, 'dispatchDelivery', '') || stringFlag(flags, 'dispatch-delivery', '');
            if (dispatchDelivery !== '') agentLog.writeHeader(`delivery: ${dispatchDelivery}`);
            if (this.ctx.getDb !== undefined) {
                receiptRunId = coordinationRunId;
                try {
                    const dao = new CoordinationRunDao(await this.ctx.getDb());
                    const generation = ((await dao.maxGeneration(specId)) ?? 0) + 1;
                    if (specId !== '')
                        occupantRef = {
                            specId,
                            agentKind: currentAgent,
                            processId: null,
                            runId: coordinationRunId,
                            generation,
                        };
                    await dao.insertStart({
                        specId,
                        agentKind: currentAgent,
                        processId: null,
                        runId: coordinationRunId,
                        generation,
                        startedAt: new Date().toISOString(),
                        messageIds: requestMessageIds,
                        ...(taskId !== undefined ? { taskId } : {}),
                        ...(parentRunId !== undefined ? { parentRunId } : {}),
                    });
                    coordinationRowInserted = true;
                } catch (error) {
                    // Non-fatal: the agent run is primary; coordination persistence is secondary.
                    if (!jsonOutput) {
                        this.ctx.output.error(
                            `Warning: occupant persist failed: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                }
            }

            // Run→session observation (feature E6 / task 0557). When a DB is
            // available, watermark the agent's session root at dispatch and record
            // the run→session mapping at exit. A supplied session id (R2) skips
            // observation; resolution never fails the run (R5).
            const getDb = this.ctx.getDb;
            if (getDb !== undefined) {
                const factory =
                    deps?.sessionObserverFactory ??
                    ((runId: string) =>
                        new RunSessionObserver({
                            runId,
                            getDb,
                            output: this.ctx.output,
                            registry: this.sessionRootRegistry,
                            home: homedir(),
                            cwd: cwd || this.ctx.cwd,
                            json: jsonOutput,
                        }));
                sessionObserver = factory(lifecycle.identity.runId);
                if (sessionId !== undefined) {
                    sessionObserver.supply(currentAgent, sessionId);
                } else {
                    await sessionObserver.watermark(currentAgent, sessionDir);
                }
            }

            // 1323 R1: the run already proved this executor unavailable (an earlier
            // node or attempt tripped the breaker) — resolve through the stage funnel
            // with the breaker set excluded instead of re-dispatching into a
            // guaranteed failure. Retry-bound nodes therefore never re-pay the dead
            // executor.
            if (currentStage !== undefined && breaker.executors.has(currentStage.executorName)) {
                const skippedExecutor = currentStage.executorName;
                runFlags.signal = 'resource-exhaustion';
                runFlags['from-executor'] = skippedExecutor;
                const rerun = await this.resolver.resolveAgent(
                    runFlags,
                    doctorRunner,
                    excludedExecutors(),
                    quotaFailedExecutors,
                );
                if (!rerun.ok || rerun.stage === undefined || breaker.executors.has(rerun.stage.executorName)) {
                    const message =
                        `executor circuit breaker: every remaining executor for stage '${skippedExecutor}' is ` +
                        `unavailable for this run (tripped: ${[...breaker.executors].join(', ')})`;
                    this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                        kind: 'chain-exhausted',
                        executor: skippedExecutor,
                        reason: message,
                    });
                    await sessionObserver?.resolve();
                    return { ok: false, exitCode: 2, message };
                }
                applyResolvedAttempt(rerun);
                this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                    kind: 'breaker-skip',
                    executor: skippedExecutor,
                    toExecutor: rerun.stage.executorName,
                    reason: 'run-scoped circuit breaker: skipped an executor proven unavailable earlier in this run',
                });
            }

            for (let attempt = 0; ; attempt++) {
                const agent = currentAgent;
                // 1255 R1/R2: the model preference applies to the initial dispatch only. Every
                // later attempt ran because the ladder replaced the executor, and a replacement
                // dispatches its OWN model — a pin- or caller-derived name from the previous
                // executor must never travel with it (tasks 0407/0482 escalation, 0894 reroll).
                const model = (attempt === 0 ? explicitModel : undefined) ?? currentModel;

                // 1323 R2: derive this attempt's dispatch budget from the executor's observed
                // latency, with the node's YAML timeoutMs as the hard cap. No history (or no
                // declared budget) degrades to the static behavior unchanged. The decision —
                // derived numbers and whether the executor fits — is recorded for the trace.
                const attemptExecutorEntry = this.ctx.agentConfig?.executors?.find(
                    (entry) => entry.name === (currentExecutor ?? ''),
                );
                const latencyKey = attemptExecutorEntry?.model ?? currentExecutor ?? agent;
                if (!latencyCache.has(latencyKey)) {
                    const stats = await loadExecutorLatency(this.ctx, [latencyKey]);
                    latencyCache.set(latencyKey, stats.get(latencyKey));
                }
                const timeoutDecision = resolveAdaptiveTimeoutMs(timeoutMs, latencyCache.get(latencyKey));
                const effectiveTimeoutMs = timeoutDecision.appliedMs ?? timeoutMs;
                // 1323 R2/AC2: a measured latency beyond the static cap means the dispatch is
                // a guaranteed timeout — fail over to the next eligible executor BEFORE burning
                // the budget. No alternative executor → dispatch under the operator cap with the
                // derived budget recorded (timeout-exhausted, visible in the trace).
                if (
                    timeoutMs !== undefined &&
                    !timeoutDecision.fits &&
                    currentStage !== undefined &&
                    breaker.executors.size + attemptedExecutors.size < 64
                ) {
                    const exhaustedExecutor = currentStage.executorName;
                    runFlags.signal = 'timeout';
                    runFlags['from-executor'] = exhaustedExecutor;
                    const rerun = await this.resolver.resolveAgent(
                        runFlags,
                        doctorRunner,
                        excludedExecutors(),
                        quotaFailedExecutors,
                    );
                    if (
                        rerun.ok &&
                        rerun.stage !== undefined &&
                        rerun.stage.executorName !== exhaustedExecutor &&
                        !attemptedExecutors.has(rerun.stage.executorName) &&
                        !breaker.executors.has(rerun.stage.executorName)
                    ) {
                        applyResolvedAttempt(rerun);
                        this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                            kind: 'timeout-exhausted-skip',
                            executor: exhaustedExecutor,
                            toExecutor: rerun.stage.executorName,
                            reason:
                                `measured latency exceeds the static budget; failed over without burning ` +
                                `the ${timeoutMs}ms timeout`,
                            detail: JSON.stringify({
                                derivedMs: timeoutDecision.derivedMs,
                                staticMs: timeoutMs,
                                meanMs: timeoutDecision.meanMs,
                                samples: timeoutDecision.samples,
                            }),
                        });
                        continue;
                    }
                }

                // Capability gate (0706 R5): resolve-first, compare-before-spawn.
                // Evaluated per attempt — the escalation ladder may land on a
                // different executor whose attestation must satisfy the stage
                // requirements too. Unknown/unavailable fails closed BEFORE any
                // subprocess is created; no supervised override exists (0706 Q&A:
                // omit rather than add a permissive flag without an approval event).
                if (requiresCapabilities !== undefined && Object.keys(requiresCapabilities).length > 0) {
                    const executorEntry = this.ctx.agentConfig?.executors?.find(
                        (entry) => entry.name === (currentExecutor ?? ''),
                    );
                    const evaluation = evaluateCapabilities(requiresCapabilities, executorEntry);
                    if (!evaluation.ok) {
                        const selector = currentExecutor ?? currentAgent;
                        const diagnostic = capabilityDiagnostic(selector, evaluation);
                        this.ctx.output.error(diagnostic);
                        if (lifecycleStarted) {
                            lifecycle.finish({
                                exitCode: 2,
                                durationMs: Date.now() - dispatchStartedAt,
                                reason: diagnostic,
                            });
                        }
                        await sessionObserver?.resolve();
                        return { ok: false, exitCode: 2, message: diagnostic };
                    }
                    // B8 R4 (defense-in-depth): session axes are runner-declared, not
                    // operator-attested — evaluate them against the capability record
                    // for THIS attempt's canonical agent, so an escalation to a
                    // different executor cannot land on an incapable agent. Still
                    // pre-spawn: exit 2 before any subprocess is created.
                    const sessionEvaluation = checkSessionCapabilities(requiresCapabilities, agent, agent);
                    if (!sessionEvaluation.ok) {
                        const diagnostic = `agent dispatch blocked by session capability (B8 R4): ${sessionEvaluation.reason}. Stage requiresCapabilities names a session axis the runner record does not declare; pick a capable executor or drop the requirement.`;
                        this.ctx.output.error(diagnostic);
                        if (lifecycleStarted) {
                            lifecycle.finish({
                                exitCode: 2,
                                durationMs: Date.now() - dispatchStartedAt,
                                reason: diagnostic,
                            });
                        }
                        await sessionObserver?.resolve();
                        return { ok: false, exitCode: 2, message: diagnostic };
                    }
                    // 0706 R7: bounded redacted attestation evidence rides the
                    // routing attribution onto started/invoke events. The first
                    // attempt stamps before lifecycle.start consumes `routing`.
                    const evidence: CapabilityEvidenceEntry[] = capabilityEvidence(evaluation);
                    routing = routing === undefined ? routing : { ...routing, capabilities: evidence };
                }

                // slash-command translation (recomputed each iteration — agent
                // may change on escalation).
                // The SDK matches single lines. Give it only the command token so the
                // argument body can contain newlines and retains its original formatting.
                const token = prompt?.split(/\s/, 1)[0];
                let translated: string | undefined;
                if (prompt !== undefined && token && isClaudeStyleSlashCommand(token)) {
                    const args = prompt.slice(token.length).trimStart();
                    translated = translateSlashCommand(agent, token) + (args ? ` ${args}` : '');
                }
                const input = translated ?? prompt;

                const promptOptions: PromptOptions = {
                    input,
                    continue: (!freshRole && continueFlag) || undefined,
                    model,
                    mode: mode as 'text' | 'json',
                    ...(purpose !== undefined ? { purpose } : {}),
                    ...(tags !== undefined ? { tags } : {}),
                    ...(systemPrompt !== undefined ? { systemPrompt } : {}),
                    ...(taskId !== undefined ? { taskId } : {}),
                    ...(sessionDir !== undefined ? { sessionDir } : {}),
                    ...(sessionId !== undefined ? { sessionId } : {}),
                };

                // Resolve shim command. On the first attempt a failure is a
                // hard error. On escalation attempts the prior result stands.
                let shimCommand: { command: string; args: string[] };
                try {
                    shimCommand =
                        typeof runner.buildPromptCommand === 'function'
                            ? runner.buildPromptCommand(agent, promptOptions, { cwd: cwd || undefined })
                            : getAgentShim(agent).getPromptCommand(promptOptions);
                    if (!jsonOutput) {
                        const version = (await detector.detectOne(agent)).version;
                        this.ctx.output.error(
                            `⚙️  ${agent}${version !== null ? ` v${version}` : ''}\n   ${shimCommand.command} ${shimCommand.args.join(' ')}`,
                        );
                    }
                } catch (error) {
                    if (result === undefined) {
                        if (lifecycleStarted) {
                            lifecycle.finish({
                                exitCode: null,
                                durationMs: Date.now() - dispatchStartedAt,
                                reason: error instanceof Error ? error.message : String(error),
                            });
                        }
                        await sessionObserver?.resolve();
                        return {
                            ok: false,
                            exitCode: 2,
                            message: error instanceof Error ? error.message : String(error),
                        };
                    }
                    if (!jsonOutput) {
                        this.ctx.output.error(
                            `Escalation aborted: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                    break;
                }

                // Capture invocation for the workflow run trace.
                const traceInput = input === undefined ? undefined : traceSafePrompt(input);
                const attemptInvocation: AgentRunInvocation = {
                    agent,
                    source: currentSource,
                    ...(currentRole !== undefined ? { role: currentRole } : {}),
                    ...(currentRoleOrigin !== undefined ? { roleOrigin: currentRoleOrigin } : {}),
                    ...(currentTier !== undefined ? { tier: currentTier } : {}),
                    ...(currentExecutor !== undefined ? { executor: currentExecutor } : {}),
                    ...(currentRouteReason !== undefined ? { routeReason: currentRouteReason } : {}),
                    ...(currentVendorFallback !== undefined ? { vendorFallbackReason: currentVendorFallback } : {}),
                    command: shimCommand.command,
                    argv: sanitizeInvocationArgv(shimCommand.args, input, traceInput),
                    ...(cwd !== '' ? { cwd } : {}),
                    mode: mode as 'text' | 'json',
                    outputMode,
                    ...(effectiveTimeoutMs !== undefined ? { timeoutMs: effectiveTimeoutMs } : {}),
                    ...(timeoutDecision.staticMs !== undefined || timeoutDecision.derivedMs !== undefined
                        ? { timeoutBudget: timeoutDecision }
                        : {}),
                    continue: !freshRole && continueFlag,
                    stdinInteractive: false,
                    ...(model !== undefined ? { model } : {}),
                    ...(sessionId !== undefined ? { sessionId } : {}),
                    ...(translated !== undefined && prompt !== undefined
                        ? { translatedFrom: traceSafePrompt(prompt) }
                        : {}),
                };

                // Start lifecycle ONCE before first dispatch.
                if (!lifecycleStarted) {
                    lifecycleStarted = true;
                    lifecycle.start({
                        agent,
                        ...(model !== undefined ? { model } : {}),
                        invocation: `${attemptInvocation.command} ${attemptInvocation.argv.join(' ')}`,
                        ...(effectiveTimeoutMs !== undefined ? { timeoutMs: effectiveTimeoutMs } : {}),
                        ...(routing !== undefined ? { routing } : {}),
                    });
                    dispatchStartedAt = Date.now();
                }

                // Watermark the session root right before dispatch (E6): a
                // cheap timestamp capture; on escalation the agent may change,
                // so re-watermark when the root does.
                await sessionObserver?.watermark(agent, sessionDir);

                // 1260 R3: the policy hook receives THIS attempt's identity — the escalation loop
                // may already have replaced the executor, so a pre-dispatch pin is not the subject.
                // A refusal is terminal for the run: it must not spawn this attempt, and it must not
                // fall to the escalation branch's "prior result stands" either.
                try {
                    if (specId || dispatchExecutor.memberWorkflow) requireFleetShellPolicy(agent);
                    await options.execution?.beforeDispatch?.({
                        agent,
                        ...(currentExecutor !== undefined ? { executor: currentExecutor } : {}),
                        ...(model !== undefined ? { model } : {}),
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    lifecycle.finish({ exitCode: null, durationMs: Date.now() - dispatchStartedAt, reason: message });
                    await sessionObserver?.resolve();
                    return { ok: false, exitCode: 2, message };
                }

                // Dispatch — task 1275: an eligible keyed request runs its turn on a reused warm
                // worker instead of spawning a fresh process. A `fallback` names why and continues
                // on today's path EXACTLY ONCE (R5); after acceptance there is no fallback at all.
                // A warm terminal only decides the process outcome — the action contract below
                // (expectFile/answerFile) stays the sole success authority.
                const dispatchTurn = options.execution?.dispatchTurn;
                let warmOutcome: TurnOutcome | undefined;
                if (dispatchTurn !== undefined && prompt !== undefined) {
                    const dispatched = await dispatchTurn({
                        agent,
                        prompt: translated ?? prompt,
                        cwd,
                        role: currentRole ?? '',
                        ...(model !== undefined ? { model } : {}),
                        correlation: {
                            runId: lifecycle.identity.runId,
                            executionId: lifecycle.identity.executionId,
                            requestId: stringFlag(flags, 'message-id', '') || lifecycle.identity.runId,
                            attempt,
                        },
                        signal: controller.signal,
                        ...(effectiveTimeoutMs !== undefined ? { timeoutMs: effectiveTimeoutMs } : {}),
                        onOutput: (chunk) => {
                            lifecycle.observe({ stream: 'stdout', chunk, timestamp: new Date().toISOString() });
                            agentLog.append('stdout', chunk);
                        },
                    });
                    if (dispatched.kind === 'warm') {
                        warmOutcome = dispatched.outcome;
                    }
                }

                // Dispatch
                try {
                    result =
                        warmOutcome !== undefined
                            ? warmResult(warmOutcome, dispatchStartedAt)
                            : await runner.runPromptCommand(agent, promptOptions, {
                                  cwd: cwd || undefined,
                                  ...(effectiveTimeoutMs !== undefined ? { timeout: effectiveTimeoutMs } : {}),
                                  signal: controller.signal,
                                  correlation: lifecycle.identity,
                                  // 0799 R1: exact attribution rides every dispatch so the
                                  // runner's quota events name this project + executor verbatim.
                                  ...(currentExecutor !== undefined
                                      ? {
                                            quotaContext: {
                                                projectId: this.ctx.cwd,
                                                executor: currentExecutor,
                                                agent,
                                                ...(model !== undefined ? { model } : {}),
                                            },
                                        }
                                      : {}),
                                  onOutput: (output) => {
                                      lifecycle.observe(output);
                                      // 1076 R1: the same frame that reaches the live observer is the
                                      // one persisted — redacted and byte-capped at the boundary.
                                      agentLog.append(output.stream, output.chunk);
                                  },
                              });
                } catch (error) {
                    if (result === undefined) {
                        lifecycle.finish({
                            exitCode: null,
                            durationMs: Date.now() - dispatchStartedAt,
                            ...(controller.signal.aborted ? { reason: 'cancelled' } : {}),
                            ...(!controller.signal.aborted
                                ? { reason: error instanceof Error ? error.message : String(error) }
                                : {}),
                        });
                        await sessionObserver?.resolve();
                        return {
                            ok: false,
                            exitCode: 2,
                            message: error instanceof Error ? error.message : String(error),
                        };
                    }
                    // Escalation dispatch failure — prior result stands.
                    if (!jsonOutput) {
                        this.ctx.output.error(
                            `Escalation dispatch failed: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                    break;
                }
                invocation = attemptInvocation;
                warmSession =
                    warmOutcome?.nativeSessionId === undefined
                        ? undefined
                        : { agent, sessionId: warmOutcome.nativeSessionId };

                // Settle the previous classification before this result can bypass rescue or serve a new one.
                await this.ctx
                    .settleExecutorFailure?.(lifecycle.identity.runId, executorFailureOutcome(result.exitCode))
                    .catch(() => undefined);
                if (result.exitCode === 0) {
                    break;
                }

                // Attempt escalation (0407 R1/R2/R6).
                // 0799 R3: a structured quota event for the current executor is a
                // confirmed resource-exhaustion signal even when the bounded prose
                // classifier misses the provider's phrasing — the ladder escalates
                // and the run-scoped attempted set excludes the exhausted executor.
                const quotaConfirmed = currentExecutor !== undefined && runQuotaExhaustedExecutors.has(currentExecutor);
                if (quotaConfirmed && currentStage !== undefined) quotaFailedExecutors.add(currentStage.executorName);
                // 1323 R1: a dispatch that failed IMMEDIATELY with executor unavailability
                // (dispatch-level exit 2 / no usage) trips the run-scoped breaker — the executor
                // is excluded for the rest of THIS run before another dispatch is attempted
                // against it.
                const unavailability = executorUnavailabilityEvidence(result);
                let breakerTripped = false;
                if (unavailability !== undefined && currentStage !== undefined) {
                    breaker.executors.add(currentStage.executorName);
                    breakerTripped = true;
                    this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                        kind: 'breaker-trip',
                        executor: currentStage.executorName,
                        reason: `circuit breaker: ${unavailability}`,
                    });
                }
                const classifiedSignal = classifyObjectiveFailure(result);
                // Breaker unavailability is availability routing like quota exhaustion (1260):
                // `resource-exhaustion` is the only availability signal in the objective
                // vocabulary, so the breaker reuses it rather than minting a parallel controller.
                let escalationSignal = quotaConfirmed
                    ? ('resource-exhaustion' as const)
                    : (classifiedSignal ?? (breakerTripped ? ('resource-exhaustion' as const) : undefined));
                // 1264 R2/R3: the catalog rescue covers only the residue the rules left behind.
                // A rule match, a timeout, a permission denial (0687 R9) or a confirmed quota
                // event keeps today's route untouched, and a rescue that declines, throws or
                // reports uncertainty resolves to `undefined` — exactly the no-rescue behaviour.
                if (
                    escalationSignal === undefined &&
                    result.signal === undefined &&
                    this.ctx.classifyUnmatchedFailure !== undefined
                ) {
                    const text = `${result.stderr ?? ''}\n${result.stdout ?? ''}`;
                    if (text.trim() !== '' && permissionFailureEvidence(text) === undefined) {
                        escalationSignal = await this.ctx
                            .classifyUnmatchedFailure(text, { runId: lifecycle.identity.runId })
                            .catch(() => undefined);
                    }
                }
                if (escalationSignal === undefined || currentStage === undefined) {
                    break;
                }
                // 1734 residual (found by 1736's wider suite): a classified quota failure is
                // an actual quota failure too — mark its account before re-resolving, so an
                // alias on the same dead account is never re-dispatched.
                if (escalationSignal === 'resource-exhaustion') {
                    quotaFailedExecutors.add(currentStage.executorName);
                }
                const matchingFallbacks = currentStage.policy.fallback.filter(
                    (fallback) => fallback.trigger === escalationSignal,
                );
                // Resource exhaustion is availability routing: the run-scoped
                // attempted set makes the executor walk finite and lets the next
                // resolution produce the honest chain-exhausted diagnostic. Other
                // signals retain the policy's explicit fallback-count bound.
                if (
                    matchingFallbacks.length === 0 ||
                    (escalationSignal !== 'resource-exhaustion' && attempt >= matchingFallbacks.length)
                ) {
                    // 1323 R1: a breaker-tripped executor is availability routing — the ladder
                    // walks even when the stage policy declares no matching fallback entry,
                    // because re-dispatching into a proven-dead executor is never the answer.
                    if (!breakerTripped) break;
                }

                // Re-resolve with escalation flags to pick the next executor.
                // R3: exclude executors already attempted this run so the ladder
                // walks to the next eligible candidate instead of re-selecting the
                // same dead executor and breaking on attemptedExecutors.has(...).
                // 1323 R1 (review finding 1): the run-scoped breaker set joins the
                // exclusion — a breaker-dead executor from an earlier node stays
                // unavailable for the whole run, so re-selecting it here would
                // re-dispatch into a guaranteed failure. A resolve that still comes
                // back breaker-dead (pinned fallthrough) is chain exhaustion,
                // mirroring the pre-loop breaker-skip seam above.
                runFlags.signal = escalationSignal;
                runFlags['from-executor'] = currentStage.executorName;
                const nextResolved = await this.resolver.resolveAgent(
                    runFlags,
                    doctorRunner,
                    excludedExecutors(),
                    quotaFailedExecutors,
                );
                if (
                    !nextResolved.ok ||
                    nextResolved.stage === undefined ||
                    attemptedExecutors.has(nextResolved.stage.executorName) ||
                    breaker.executors.has(nextResolved.stage.executorName)
                ) {
                    // 1740 §3.6: quota with nothing left to climb to waits for a near reset or asks.
                    // A pure breaker trip is an outage, not quota, and keeps the plain diagnostic.
                    if (escalationSignal === 'resource-exhaustion' && (quotaConfirmed || !breakerTripped)) {
                        const quota = await this.decideQuotaClimb({
                            flags,
                            runId: lifecycle.identity.runId,
                            stageId: currentStage.stageId,
                            attempt,
                            fromExecutor: currentStage.executorName,
                            fromTier: currentStage.executorTier,
                            failedExecutors: quotaFailedExecutors,
                        });
                        if (quota.kind === 'wait') {
                            quotaWait = quota.wait;
                            break;
                        }
                        quotaAsk = quota.kind === 'ask' ? quota.message : undefined;
                    }
                    // Chain exhausted (R4 / 0540 R2) — name the stage, the
                    // tiers attempted, and the executors tried. The run then
                    // ends non-zero with the last result; it never falls
                    // through to agent.default or a bare binary.
                    if (!jsonOutput) {
                        this.ctx.output.error(
                            `Escalation chain exhausted after ${attempt + 1} attempt(s); stage=${currentStage.stageId}; tiers attempted: ${[...tiersAttempted].join(', ')}; executors tried: ${[...attemptedExecutors].join(', ')}`,
                        );
                    }
                    // Structured twin of the human diagnostic so --json runs are
                    // not silent about exhaustion (review 0540 minor: the stderr
                    // line was json-suppressed with no event equivalent).
                    this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                        kind: 'chain-exhausted',
                        executor: currentStage.executorName,
                        reason: `escalation chain exhausted; executors tried: ${[...attemptedExecutors].join(', ')}`,
                    });
                    if (this.ctx.events !== undefined) {
                        void this.ctx.events.emit('agent.invoke.exhausted', {
                            runId: lifecycle.identity.runId,
                            executionId: lifecycle.identity.executionId,
                            ...(lifecycle.identity.actionId !== undefined
                                ? { actionId: lifecycle.identity.actionId }
                                : {}),
                            stage: currentStage.stageId,
                            tiersAttempted: [...tiersAttempted],
                            executorsTried: [...attemptedExecutors],
                            attempts: attempt + 1,
                            severity: 'error',
                        });
                    }
                    break;
                }

                // 1740 §3.6: a quota climb passes through decideQuota — the batch cap counts
                // durable climb rows; a wait pauses, an ask fails naming the recovery command.
                if (escalationSignal === 'resource-exhaustion') {
                    const quota = await this.decideQuotaClimb({
                        flags,
                        runId: lifecycle.identity.runId,
                        stageId: currentStage.stageId,
                        attempt,
                        fromExecutor: currentStage.executorName,
                        fromTier: currentStage.executorTier,
                        toExecutor: nextResolved.stage.executorName,
                        toTier: nextResolved.stage.executorTier,
                        failedExecutors: quotaFailedExecutors,
                    });
                    if (quota.kind === 'wait') {
                        quotaWait = quota.wait;
                        break;
                    }
                    if (quota.kind === 'ask') {
                        quotaAsk = quota.message;
                        break;
                    }
                }

                // Escalating (R3) — report which executor failed and why. 1326 R8: the line is
                // also appended to the durable run record, so JSON-mode runs (the workflow
                // surface) keep the operator's only recovery signal. The human stderr write and
                // the `agent.invoke.escalated` event keep their existing behavior.
                const escalationLine = `Escalating: ${currentStage.executorName} (tier ${currentStage.executorTier}) failed with ${escalationSignal}; retrying on ${nextResolved.stage.executorName} (tier ${nextResolved.stage.executorTier})`;
                const failedExecutor = currentStage.executorName;
                if (!jsonOutput) {
                    this.ctx.output.error(escalationLine);
                }
                agentLog.append('stderr', escalationLine);
                // 0545 R2: the escalation is its OWN record — originating tier,
                // resulting tier, and the objective trigger — never a null-valued
                // field on the starting decision. Absence of this row is the
                // "did not escalate" signal; runs that never escalate emit none.
                // Correlation rides the payload so the row joins on run_id.
                if (this.ctx.events !== undefined) {
                    void this.ctx.events.emit('agent.invoke.escalated', {
                        runId: lifecycle.identity.runId,
                        executionId: lifecycle.identity.executionId,
                        ...(lifecycle.identity.actionId !== undefined ? { actionId: lifecycle.identity.actionId } : {}),
                        fromExecutor: currentStage.executorName,
                        fromTier: currentStage.executorTier,
                        toExecutor: nextResolved.stage.executorName,
                        toTier: nextResolved.stage.executorTier,
                        trigger: escalationSignal,
                        severity: 'warning',
                    });
                }
                applyResolvedAttempt(nextResolved);
                this.recordLadderDecision(ladderDecisions, lifecycle.identity, this.ctx.events, {
                    kind: 'escalation',
                    executor: failedExecutor,
                    toExecutor: nextResolved.stage.executorName,
                    reason: `escalated on ${escalationSignal}`,
                });
            }
        } finally {
            if (quotaEventBridge !== undefined) quotaEventBridge.off('agent.quota.exhausted', onQuotaExhausted);
            process.off('SIGTERM', onTerminate);
            process.off('SIGINT', onTerminate);
            options.execution?.signal?.removeEventListener('abort', onExternalAbort);

            // Finalize the coordination run row (terminal status + artifact paths).
            // 1076 R1: close the durable record first so a trace never reads a live file as a
            // finished run's stream (the coordination row is the state, the file is the stream).
            agentLog.close();
            if (this.ctx.getDb !== undefined && coordinationRowInserted) {
                try {
                    const dao = new CoordinationRunDao(await this.ctx.getDb());
                    const status: 'exited' | 'errored' = result?.exitCode === 0 ? 'exited' : 'errored';
                    const refs = await this.resolveArtifactRefs(coordinationRunId);
                    // Completion receipt (0833 R1): correlates the run with its
                    // originating message(s) and task, persisted before any
                    // notification is attempted (R2). Outcome precedence: a zero
                    // exit with no verification result is 'run-exit-only' (R4) —
                    // this sink NEVER writes 'verified'; only the workflow
                    // verification path may (R3).
                    const receipt: CoordinationRunReceipt = {
                        messageIds: requestMessageIds,
                        ...(taskId !== undefined ? { taskId } : {}),
                        outcome: result?.exitCode === 0 ? 'run-exit-only' : 'errored',
                    };
                    await dao.updateExit(
                        coordinationRunId,
                        status,
                        new Date().toISOString(),
                        JSON.stringify(refs),
                        receipt,
                    );
                } catch (error) {
                    if (!jsonOutput) {
                        this.ctx.output.error(
                            `Warning: occupant exit persist failed: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                }
            }
            for (const detail of pendingExits) {
                try {
                    await this.ctx.events?.emit('agent.invoke.exit', detail);
                } catch {
                    // Best-effort exit telemetry must never mask the dispatch outcome.
                }
            }
        }

        // 1740: a wait pauses the caller instead of dispatching a climb; an ask fails naming why.
        if (quotaWait !== undefined || quotaAsk !== undefined) {
            const stopped =
                quotaWait !== undefined
                    ? quotaWaitResult(quotaWait)
                    : { ok: false as const, exitCode: 2, message: quotaAsk as string };
            lifecycle.finish({
                exitCode: result?.exitCode ?? null,
                durationMs: Date.now() - dispatchStartedAt,
                reason: stopped.message,
            });
            await sessionObserver?.resolve();
            return stopped;
        }

        // Impossible-state guard: the loop always dispatches at least once.
        if (result === undefined || invocation === undefined) {
            lifecycle.finish({
                exitCode: null,
                durationMs: Date.now() - dispatchStartedAt,
                reason: 'no dispatch attempted',
            });
            await sessionObserver?.resolve();
            return { ok: false, exitCode: 2, message: 'No dispatch attempted' };
        }

        lifecycle.finish({
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            usage: normalizeAgentUsage(
                // SAFETY: dispatchers attach `usage` onto the result object at
                // runtime; the visible AgentRunResult type predates that field.
                // pi-lens-ignore: require-safety-comment-for-as-unknown-as
                (result as unknown as { usage?: unknown }).usage,
                'runner result carries no structured usage',
            ),
            ...(result.signal !== undefined ? { signal: result.signal } : {}),
            ...(controller.signal.aborted && result.signal === undefined ? { reason: 'cancelled' } : {}),
        });

        // Record the run→session mapping (E6) after the agent has exited — the
        // outcome is already decided, so resolution failure cannot affect it (R5).
        // Bind only the final result: escalation may replace a failed warm turn with a cold executor.
        if (warmSession !== undefined) sessionObserver?.supply(warmSession.agent, warmSession.sessionId);
        await sessionObserver?.resolve();

        return {
            ok: true,
            result,
            invocation,
            ...(ladderDecisions.length > 0 ? { ladder: ladderDecisions } : {}),
            ...(occupantRef !== undefined ? { coordination: { occupant: occupantRef } } : {}),
        };
    }

    /**
     * 1740 §3.6 before the first dispatch: resolution already skips executors marked out of
     * quota, so an automatic pick above the stage's floor is a climb that must be allowed and
     * recorded. A floor tier nobody configured is a gap, not a climb. Operator pins are exempt.
     */
    private async decideInitialRoute(
        flags: Record<string, string | boolean>,
        runId: string,
        resolved: AgentResolveResult,
    ): Promise<{
        routeReason?: string;
        stop?: { ok: false; exitCode: number; message: string; quotaWait?: QuotaWait };
    }> {
        const routing = this.ctx.agentConfig?.routing;
        const routeStage = stringFlag(flags, 'routeStage', '');
        const automatic = stringFlag(flags, 'agent', '') === 'auto' || stringFlag(flags, 'autoPin', '') === 'true';
        if (!routingActive(routing) || !isRoutingStage(routeStage) || !automatic) return {};
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const executors = fresh?.agent?.executors ?? this.ctx.agentConfig?.executors ?? [];
        const floor = this.resolver.routedRoleTier(flags, 'standard');
        const target = resolved.ok ? executors.find((entry) => entry.name === resolved.executor) : undefined;
        if (resolved.ok && (target === undefined || TIER_RANK[getExecutorTier(target)] <= TIER_RANK[floor])) return {};
        const atFloor = executors.filter((entry) => getExecutorTier(entry) === floor);
        if (atFloor.length === 0) {
            if (!resolved.ok) return {};
            this.ctx.output.error(`Stage '${routeStage}': no-executor-at-tier ${floor}; using ${resolved.executor}`);
            return { routeReason: 'no-executor-at-tier' };
        }
        const exhausted = atFloor.find((entry) => {
            const availability = normalizeExecutorAvailability(entry.disabled);
            return availability.disabled && availability.owner === 'quota';
        });
        if (exhausted === undefined) return {};
        const quota = await this.decideQuotaClimb({
            flags,
            runId,
            stageId: routeStage,
            attempt: PRE_DISPATCH_ATTEMPT,
            fromExecutor: exhausted.name,
            fromTier: floor,
            ...(target !== undefined ? { toExecutor: target.name, toTier: getExecutorTier(target) } : {}),
        });
        if (quota.kind === 'climb') return { routeReason: 'quota-climb' };
        if (quota.kind === 'ask') return { stop: { ok: false, exitCode: 2, message: quota.message } };
        return { stop: quotaWaitResult(quota.wait) };
    }

    /**
     * 1740 §3.6: decide a confirmed quota climb. A same-tier failover is never a climb and
     * passes through. With `agent.routing` active the policy's decision table rules:
     * climb (after a durable, deduplicated climb row), wait for a near reset, or ask.
     */
    private async decideQuotaClimb(input: {
        flags: Record<string, string | boolean>;
        runId: string;
        stageId: string;
        attempt: number;
        fromExecutor: string;
        fromTier: string;
        /** Absent when no executor above the exhausted tier is left: wait or ask, never climb. */
        toExecutor?: string;
        toTier?: string;
        failedExecutors?: ReadonlySet<string>;
    }): Promise<{ kind: 'climb' } | { kind: 'wait'; wait: QuotaWait } | { kind: 'ask'; message: string }> {
        const fresh = this.ctx.reloadAgentConfig !== undefined ? await this.ctx.reloadAgentConfig() : null;
        const policy = fresh?.agent?.routing ?? this.ctx.agentConfig?.routing;
        if (!routingActive(policy)) return { kind: 'climb' };
        const fromRank = TIER_RANK[input.fromTier as keyof typeof TIER_RANK];
        const { toExecutor, toTier } = input;
        if (toExecutor !== undefined && toTier !== undefined) {
            const toRank = TIER_RANK[toTier as keyof typeof TIER_RANK];
            if (fromRank === undefined || toRank === undefined || toRank <= fromRank) return { kind: 'climb' };
        }
        const routeStage = stringFlag(input.flags, 'routeStage', '');
        const stage = isRoutingStage(routeStage) ? routeStage : routingStageOf(input.stageId);
        const priority = stringFlag(input.flags, 'taskPriority', '') || undefined;
        const complexityRaw = stringFlag(input.flags, 'taskComplexity', '');
        const request: StageRequest = {
            stage,
            ...(priority !== undefined ? { priority } : {}),
            ...(stage === 'implement' && complexityRaw !== ''
                ? { complexity: complexityRaw as StageRequest['complexity'] }
                : {}),
        };
        const batchId = stringFlag(input.flags, 'batchId', '') || input.runId;
        let db: Awaited<ReturnType<NonNullable<AgentServiceContext['getDb']>>> | undefined;
        try {
            db = this.ctx.getDb !== undefined ? await this.ctx.getDb() : undefined;
        } catch {
            db = undefined;
        }
        // Fail closed: an unrecordable climb is never dispatched (the cap would be blind).
        if (db === undefined) {
            return {
                kind: 'ask',
                message: 'quota climb could not be recorded (no project database); wait for the reset',
            };
        }
        const dao = new SystemEventDao(db);
        let climbsUsed = 0;
        try {
            // A stage resuming on a tier it already climbed to neither pays nor asks again.
            if (input.attempt === PRE_DISPATCH_ATTEMPT) {
                const paid = (await dao.listQuotaClimbs(batchId)).some(
                    (climb) => climb.runId === input.runId && climb.stage === stage && climb.toTier === toTier,
                );
                if (paid) return { kind: 'climb' };
            }
            climbsUsed = await dao.countQuotaClimbs(batchId);
        } catch {
            return { kind: 'ask', message: 'quota climb count could not be read; failing closed' };
        }
        const executors = fresh?.agent?.executors ?? this.ctx.agentConfig?.executors;
        // The tier frees up at its earliest known reset, whichever account that belongs to:
        // read each exhausted executor's disabled object, else its latest quota observation.
        const updates = new AgentExecutorUpdateDao(db);
        const resets: string[] = [];
        for (const entry of executors ?? []) {
            const availability = normalizeExecutorAvailability(entry.disabled);
            const exhausted =
                entry.name === input.fromExecutor ||
                input.failedExecutors?.has(entry.name) === true ||
                (availability.disabled && availability.owner === 'quota');
            if (!exhausted || getExecutorTier(entry) !== input.fromTier) continue;
            const reset =
                availability.resetsAt ??
                // Unknown reset stays unknown — the decision table treats it as far.
                (await updates.latestResetFor(entry.name).catch(() => null));
            if (reset !== null && Date.parse(reset) > Date.now()) resets.push(new Date(reset).toISOString());
        }
        const resetsAt = resets.sort()[0];
        const decision = decideQuota(policy, {
            request,
            higherTierAvailable: toExecutor !== undefined,
            ...(resetsAt !== undefined ? { resetsAt } : {}),
            climbsUsed,
            now: new Date(),
        });
        if (decision.action === 'wait' && decision.until !== undefined) {
            return {
                kind: 'wait',
                wait: { until: decision.until, reason: decision.reason, stage },
            };
        }
        if (decision.action === 'ask' || toExecutor === undefined || toTier === undefined) {
            return { kind: 'ask', message: `quota exhausted: ${decision.reason}` };
        }
        try {
            await dao.recordQuotaClimb({
                id: `qclimb-${globalThis.crypto.randomUUID()}`,
                runId: input.runId,
                batchId,
                wbs: stringFlag(input.flags, 'task', ''),
                stage,
                attempt: input.attempt,
                fromExecutor: input.fromExecutor,
                fromTier: input.fromTier,
                toExecutor,
                toTier,
                reason: decision.reason,
            });
        } catch (error) {
            return {
                kind: 'ask',
                message: `quota climb could not be recorded (${error instanceof Error ? error.message : String(error)}); failing closed`,
            };
        }
        this.ctx.output.error(
            `Quota climb: ${input.fromExecutor} (${input.fromTier}) → ${toExecutor} (${toTier}) reason=${decision.reason}`,
        );
        return { kind: 'climb' };
    }

    /**
     * Collect path-only artifact refs for a finished run (design §4). Probes
     * project-relative paths that exist on disk; never embeds file bodies.
     *
     * Read through the shared two-file record seam (task 0927 R4 — the last declared
     * `.log` reader migrated): a pair record refs the `<runId>.md` human log; a run
     * that predates the pair keeps its legacy `<runId>.log` ref in place. Missing
     * record → no ref.
     */
    private async resolveArtifactRefs(runId: string): Promise<CoordinationArtifactRef[]> {
        const refs: CoordinationArtifactRef[] = [];
        // 0927: read through the shared two-file record seam; keep the persisted ref
        // path project-relative, exactly as the legacy `.log` probe reported it.
        // 1026 R1: records resolve outside scratch (durable first, legacy fallback).
        const runDir = resolveRunRecordDir(this.ctx.cwd, runId);
        const relDir = relative(this.ctx.cwd, runDir);
        const record = readWorkflowRunRecord(runDir, runId);
        if (record.kind === 'pair' || record.kind === 'incomplete') {
            refs.push({ kind: 'log', path: join(relDir, basename(record.markdownPath)) });
        } else if (record.kind === 'legacy-log') {
            refs.push({ kind: 'log', path: join(relDir, basename(record.logPath)) });
        }
        return refs;
    }
}
