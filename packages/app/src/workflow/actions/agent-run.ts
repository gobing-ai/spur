import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { ExecutorAvailability } from '@gobing-ai/spur-config';
import { AGENT_ROLE_NAMES, getEnvVars } from '@gobing-ai/spur-config';
import { resolveImplementScopeAllowlist } from '@gobing-ai/spur-config/loader';
import {
    ActionRunDao,
    atomicWriteAsync,
    type CapabilityTier,
    createJobQueue,
    type DbAdapter,
    RunDao,
    TIER_RANK,
} from '@gobing-ai/spur-domain';
import { getAgentSessionCapability, resolveAgentName } from '@gobing-ai/ts-ai-runner';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { resolvePlanningFolders } from '../../config/planning-folders';
import {
    type AgentExecutionObserver,
    type DispatchAttemptIdentity,
    redactAndBound,
} from '../../observability/agent-execution';
import type {
    AgentRunDeps,
    AgentRunInvocation,
    AgentRunTracedResult,
    AgentService,
} from '../../services/agent-service';
import {
    evaluateAgentBudget,
    type NormalizedAgentUsage,
    parseAgentBudget,
    unavailableAgentUsage,
} from '../../services/agent-usage';
import {
    checkSessionCapabilities,
    evaluateSessionCapabilities,
    hasSessionCapabilityRequirement,
    parseRequiresCapabilities,
    type SessionCapabilityRecord,
} from '../../services/capability-attestation';
import { classifyDispatch, permissionFailureEvidence } from '../../services/failure-classification';
import type { ResolvedFleetMember } from '../../services/fleet-service';
import { parsePorcelainV1 } from '../../services/git-context';
import { resolveMemberAddress } from '../../services/member-dispatch';
import {
    type AgentRoutingIdentity,
    checkExecutorIndependence,
    checkVerifierIndependence,
    parseAgentRoutingIdentity,
    requiresDistinctExecutor,
} from '../../services/review-independence';
import { ensureDurablePlaneIgnored, runArtifactsDir, runSessionsDir } from '../../services/run-storage';
import {
    isRoutingStage,
    ROUTING_STAGES,
    resolveStageTier,
    routingActive,
    type StageRequest,
} from '../../services/stage-routing';
import { assertTaskDispatchUnclaimed } from '../../services/task-claim-service';
import { TaskLocator } from '../../services/task-locator';
import {
    dispatchToFleet,
    type FleetDispatchDeps,
    type FleetDispatchInput,
    fleetUnavailableOutcome,
} from '../fleet-dispatch';
import { type FleetDeliveryIdentity, readFleetWorkItemResult, writeFleetWorkItem } from '../fleet-work-item';
import { selectsHostExecutor } from '../host-executor';
import type { WorkflowAgentBudgetEvent, WorkflowObservabilityBus, WorkflowTripwireFiredEvent } from '../observability';
import {
    declaredInputs,
    declaredStrings,
    type ReceiptOutcome,
    type WorkItem,
    type WorkItemExecutor,
    type WorkItemReceipt,
    writeReceipt,
    writeWorkItem,
} from '../receipt';
import {
    parseResourcePreflightPolicy,
    type ResourcePreflightPolicy,
    resourcePreflightView,
    runResourcePreflight,
} from '../resource-preflight';
import { splitLaunchCommand } from '../split-launch-command';
import {
    describePredecessors,
    type HandoffAction,
    loadStagePredecessors,
    type StageHandoff,
    settledStageHandoffPath,
    settleStageHandoff,
    writeStageHandoff,
} from '../stage-handoff';
import { parseSteeringPolicy, type WorkflowSteeringController } from '../steering';
import { CAPABILITY_BLOCK_PREFIX, evaluateTripWires, type TripWireSignal } from '../tripwire';
import { resolveDurableArtifactPath } from './run-path';

/** Bound the stdout/stderr tail captured into the partial-work artifact (R2b). */
const PARTIAL_ARTIFACT_TAIL_CHARS = 4000;

/** Progress heartbeat interval for agent.run steps (R3, task 0454). */
export const AGENT_RUN_PROGRESS_INTERVAL_MS = 30_000;

const KIND = 'agent.run';

/** 1740: queue kind for one delayed quota wake (run + paused stage). */
export const QUOTA_WAIT_JOB = 'workflow.quota.wait';

/** Payload of a quota wake: which paused run to resume, and when it was due. */
export interface QuotaWaitPayload {
    runId: string;
    state: string;
    until: string;
    reason: string;
    stage: string;
    /** Directory whose `.spur/run` holds the wait record (a worktree for lane runs). */
    workdir?: string;
}

const quotaWaitRecordPath = (runId: string): string => `.spur/run/${runId}-quota-wait.json`;

/**
 * True while a run still waits on exactly this wake. The step drops its record when it
 * dispatches again, so a wake that arrives after a manual continue (or for an older wait)
 * must not answer whatever the run is paused on now.
 */
export async function quotaWakeIsCurrent(payload: QuotaWaitPayload, defaultWorkdir: string): Promise<boolean> {
    const fs = createNodeFileSystem(payload.workdir ?? defaultWorkdir);
    try {
        const record = JSON.parse(
            await fs.readFile(fs.resolve(quotaWaitRecordPath(payload.runId))),
        ) as QuotaWaitPayload;
        return record.state === payload.state && record.until === payload.until;
    } catch {
        return false;
    }
}

/** Why a fleet row's usage is honestly unavailable rather than a fabricated figure. */
const FLEET_USAGE_NOTE = 'fleet members report no token usage';

/** A declared `agent.run` post-condition (ADR-118). */
type ContractName = 'answerFile' | 'escalationFile' | 'expectFile' | 'requireDiff' | 'requiresCapabilities';

/** Existing dispatch surfaces resolved from workflow `vars.executor` (D65 1232 / 1305). */
type ExecutorDispatchSurface = 'host' | 'fleet' | 'subprocess';

/**
 * Private option shape and behavior matrix shared by the existing dispatch surfaces (1305/1306).
 *
 * | Policy | Host | Fleet | Subprocess |
 * | --- | --- | --- | --- |
 * | session/role/input shape | common guard | common guard | common guard |
 * | blank prompt | reject (`workItemPromptError`) | reject (`workItemPromptError`) | accepted legacy prompt |
 * | timeout (`timeoutMs`) | host pause | positive before enqueue | positive before spawn |
 * | stale `expectFile` | delete before pause | delete before enqueue/member | delete before spawn |
 * | stale `expectFiles[]` | delete before pause | metadata only | metadata only |
 * | capability/budget shape | host pause | delegated member validation | native validation |
 * | unsupported capability | host pause | member fails before spawn | fail before spawn |
 * | P1 reviewer identity | host pause | actual member attempt | actual subprocess attempt |
 * | exhausted usage budget | host pause | member fails after execution | fail after execution |
 * | executor pin | common availability | declared member identity | pinned executor identity |
 */
interface NormalizedAgentInvocation {
    input: string | undefined;
    agent: string | undefined;
    role: string | undefined;
    sessionOption: string | undefined;
    model: string | undefined;
    mode: string;
    cwd: string;
    continueFlag: boolean | undefined;
    timeoutMs: number | undefined;
    answerFile: string | undefined;
    expectFile: string | undefined;
    expectFiles: string[];
    escalationFile: string | undefined;
    requireDiff: boolean | undefined;
    requireDiffAllowCleanCheck: boolean | undefined;
    capture: boolean;
    skill: string | null;
    inputs: WorkItem['inputs'];
    ownedSections: string[];
    /** 1736: the routing stage this dispatch belongs to (`design|implement|verify|repair`). */
    routeStage: string | undefined;
    /** 1737: design scope (`feature|task`); default `task`. */
    routeScope: string | undefined;
    surface: ExecutorDispatchSurface;
    flags: Record<string, string | boolean>;
}

/** Config slice injected at composition root for agent.run steps (R1, task 0451). */
export interface AgentRunAgentConfig {
    default?: string;
    sessionAffinity?: boolean;
    /** Configured secret values that must never reach persisted action results. */
    secretValues?: readonly string[];
    /**
     * Pathspec exclude globs for the requireDiff empty-implement gate (R4, task 0451).
     * Defaults to `['docs/tasks3/*', 'docs/features/*']` when absent.
     */
    excludeGlobs?: string[];
}

/** Agent service operations used by a workflow stage, including member-side dispatch. */
export type WorkflowAgentService = Pick<
    AgentService,
    'runTraced' | 'executorAvailability' | 'resolveRoleFresh' | 'resolve'
> & {
    executorVendorOf?: AgentService['executorVendorOf'];
    executorAccountOf?: AgentService['executorAccountOf'];
    routingPolicy?: AgentService['routingPolicy'];
};

/** Run-scoped executor pin written by precheck/start (B7 R1 / task 0894). */
export interface ExecutorPin {
    /** Executor name — the dispatch selector for every stage of the role. */
    name: string;
    /** Canonical agent binary, when the resolution surfaced it. */
    agent?: string;
    /** Model override captured at resolution. */
    model?: string;
    /** Capability tier of the resolved executor (tier id or tier name — display metadata). */
    tier?: number | string;
    /** 1739: true when the pin was elected automatically (elicit-routing); never for an explicit pin. */
    auto?: boolean;
    /** Runner session-capability record (B8) — Spur reads whichever fields exist. */
    capabilities?: SessionCapabilityRecord;
}

/**
 * Parse the `__executor.<role>` run var. An absent or corrupt pin degrades to
 * unpinned dispatch (the stage resolves the way it always did) — a malformed pin
 * must never hard-fail a run that precheck already certified.
 */
export function parseExecutorPin(raw: unknown): ExecutorPin | undefined {
    if (typeof raw !== 'string' || raw.trim() === '') return undefined;
    try {
        const parsed = JSON.parse(raw) as ExecutorPin;
        return typeof parsed?.name === 'string' && parsed.name !== '' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Workflow action that delegates to AgentService.runTraced — the pipeline's
 * non-interactive agent dispatch path (task 0295 / R3).
 *
 * **Non-interactive contract (R3 / task 0295):** every `agent.run` dispatched
 * by a workflow uses {@link AgentService.runTraced}, which forces
 * `{ mode: 'pipe' }` output (nonInteractive) — the subprocess therefore
 * inherits pipe-no-TTY stdout/stderr, so output streams live via onOutput
 * without a child TTY. Direct `spur agent run` from a terminal keeps its
 * interactive streaming behavior because it uses {@link AgentService.run},
 * not this action.
 *
 * **Invocation capture (R1 / task 0295):** the resolved agent, argv (post
 * slash-command translation), cwd, output mode, timeout, continue state, and
 * stdin interactivity are captured before dispatch and returned in
 * `ActionResult.data.invocation` for the workflow run trace.
 *
 * Options:
 * - `input` (string, conditionally required): prompt or slash command. Only optional
 *   when `continue: true` on an agent whose resume mode carries no prompt (codex).
 * - `agent` (string): agent selector; defaults to the service's default.
 * - `model` (string): model override.
 * - `mode` ("text" | "json"): agent output mode (→ PromptOptions.mode).
 * - `cwd` (string): working directory; defaults to context.workdir.
 * - `continue` (boolean): explicit continue flag. When unset, the session latch
 *   (`vars.__agentSession`) auto-determines continue-on/open-new.
 * - `capture` (boolean): when true, the agent's stdout is also returned in
 *   `data.answer` for downstream steps. Capture is
 *   available because the non-interactive path captures stdout regardless —
 *   `capture` here only controls whether `answer` is surfaced in `data`.
 * - `answerFile` (string): persist the captured stdout to a file (implies capture).
 *   Relative paths resolve against `cwd`; parent dirs are created.
 * - `expectFile` (string): post-exit verification — after a successful (exit-0)
 *   agent run, assert the file exists. If absent, downgrade to `ok:false` with a
 *   clear error. Catches "agent exited 0 but didn't produce the expected artifact"
 *   defects (R6-S2a). Relative paths resolve against `cwd`. The target is deleted
 *   before dispatch (task 0751 R3): a file left by a prior run can never satisfy
 *   the assertion — only an artifact produced by the current run can.
 * - `escalationFile` (string): opt-in escalation contract (0933 R26). After a
 *   successful (exit-0) run, a NON-EMPTY file at this path means the agent paused
 *   the step on an operator question instead of finishing: the step succeeds with
 *   `data.escalated = true` and `requireDiff` (incl. the 0487 scope guard) is
 *   skipped for that attempt only — an escalated implement legitimately ends
 *   without task changes. When the file is absent or empty the attempt was a
 *   normal completion and the post-exit chain (expectFile/requireDiff) applies
 *   unchanged. Like `expectFile`, the target is deleted before dispatch (0933 R1
 *   freshness rule, 0751 R3): a stale question left by a prior run can never pause
 *   this run — only a question written by the current attempt can. On a resume
 *   re-entry the pipeline's onEnter shell consumes the question first (appends the
 *   Q/A to the transcript and removes the file), so the pre-dispatch delete no-ops.
 *   Relative paths resolve against `cwd`.
 * - `requireDiff` (boolean): post-exit verification — after a successful (exit-0)
 *   agent run, fail the step unless the working tree has non-corpus changes
 *   (untracked/staged/unstaged, docs/tasks3|docs/features excluded). Catches the
 *   silent no-op defect — "agent exited 0 but did nothing" (R3, task 0424).
 *   Also gates diff *scope* (R1, task 0487): when `vars.wbs` names a task whose
 *   body backticks at least one path, changes outside those paths fail
 *   the step by name; the project config's `workflows.implementScopeAllowlist`
 *   (task 1720) admits its exact files and `dir/**` prefixes on top.
 *   Bypass with the run var `implementScopeGuard: "off"`.
 * - `requireDiffAllowCleanCheck` (boolean, optional): admission for
 *   verification-only re-runs (task 0976). When `requireDiff` is about to fail
 *   on zero non-corpus changes, run `<vars.spurBin> task check <vars.wbs>
 *   --json` instead; a PASS admits the empty implement as a certification
 *   re-run, any failure (or missing `vars.wbs`) keeps the 0424 R3 violation.
 *   Static YAML option by design (ADR-115) — no run-var knob.
 * - `timeoutMs` (number): subprocess timeout in milliseconds. Forwarded via
 *   `AgentRunOptions.timeout` to `ProcessExecutor.run`, which kills the child
 *   on elapse. On timeout, the agent step exits non-zero → `ok:false` → pipeline
 *   routes to `failed`. Absent by default (no timeout).
 * - `requiresCapabilities` (object, optional; task 0706 R4): declared minimum
 *   enforcement per closed capability axis (`fsRead | fsWrite | networkEgress |
 *   processSpawn | externalMutationApproval` → `available | enforced`). Compared
 *   against the resolved executor's attestation BEFORE spawn; unknown/unavailable
 *   fails closed (0706 R5). Actions without it dispatch unchanged.
 * - `maxTokens` / `maxCostUsd` (number, optional; task 0707 R4): hard post-dispatch
 *   budgets over total measured tokens / reported cost USD. Evaluated once when the
 *   dispatch returns (safe boundary — wall-clock stays the only mid-run control);
 *   exceeded budgets fail the step and emit a bounded `workflow.agent.budget` event;
 *   a cap that cannot be evaluated because usage is unavailable fails closed as
 *   `budget-unverifiable`. Actions without either option dispatch unchanged.
 *   `timeoutMs` remains the only duration control.
 * - `skill` / `inputs` / `expectFiles` / `ownedSections` (optional; D65 1232): the
 *   self-contained work item the stage hands its executor (design §4.1). `expectFile`
 *   folds into `expectFiles`; `skill` is the skill the stage asks for (null when
 *   absent). No executor requires them — a stage that declares none still runs.
 *
 * Executor selection (D65 1232): an `agent.run` dispatches to the executor the run
 * var `vars.executor` selects — `host` (pause with a work item), `fleet` (ADR-126),
 * or absent (this subprocess surface, resolved through the existing tier ladder).
 * Every surface that completes leaves the same durable receipt (design §4.2) under
 * `.spur/run/<runId>/receipts/<state>.json`.
 *
 * On any failed run (non-zero/null exit, signal, or dispatch error), a
 * partial-work handoff artifact is written to
 * `.spur/memory/runs/<runId>/artifacts/<runId>-<stateOrNodeId>-partial.md` (with a compatibility scratch mirror) (R2b / G2 + R1 / task 0295):
 * exit reason (signal vs exit code vs dispatch error), elapsed ms, the resolved
 * invocation, `git diff --stat`, and a bounded tail of captured stdout/stderr.
 * Best-effort — a write failure here never masks the underlying `ok:false` result.
 *
 * Session latch (Q8) + affinity matrix (H83 / 0451 R3 / 0452 R4 docs):
 *
 *   | affinityOn  | resume via sessionDir/sessionId; latch does NOT set bare continue |
 *   | affinityOff | Q8 latch may set continue:true; 0406 exit-2 → no-resume fallback  |
 *
 * On success, sets `__agentSession: "open"`. Relies on engine `ActionResult.setVars`
 * (F1, available ≥ 0.3.9); on older engines the field is ignored and the latch
 * degrades to explicit per-step `continue`.
 *
 * Resume-mode fallback (task 0406): when affinityOff latch auto-sets continue and the
 * agent's resume mode rejects a new prompt (codex), the action retries once as a fresh
 * dispatch and writes `__agentSession: "no-resume"` so subsequent steps skip the latch.
 *
 * Live output capture (feature D2 / task 0426): the redacted incremental
 * lifecycle events are emitted to the observability bus as `workflow.agent`;
 * the consolidated run-log sink (`.spur/memory/runs/<runId>.log`) subscribes there and
 * captures the child's stdout/stderr (bounded, best-effort) for `spur workflow
 * trace`. The child's output policy is pipe-no-TTY (nonInteractive) and stdin stays `'ignore'`
 * — the observer consumes the `onOutput` relay as-is.
 */
export class AgentRunActionRunner implements ActionRunner {
    readonly kind = KIND;

    private readonly agentService: WorkflowAgentService;

    constructor(
        agentService: WorkflowAgentService,
        private readonly observabilityBus?: WorkflowObservabilityBus,
        private readonly steeringController?: WorkflowSteeringController,
        private readonly agentConfig: AgentRunAgentConfig = {},
        private readonly fleetDeps?: FleetDispatchDeps,
        private readonly getDb?: () => Promise<DbAdapter>,
        /** 1765: injected host-pressure probe seam (process executor, platform, clock). */
        private readonly resourceProbe?: { processExecutor?: ProcessExecutor; platform?: string; now?: () => number },
    ) {
        this.agentService = agentService;
    }

    /**
     * 1741 R1: the bounded routing evidence a trace shows for one routed `agent.run` —
     * stage, routed floor, tier used, vendor, account and the reason it was elected.
     * Fields that cannot be established are omitted (never fabricated).
     */
    private async routingSummary(
        flags: Record<string, string | boolean>,
        pin: ExecutorPin | undefined,
        executorName: string,
        invocation: AgentRunInvocation | undefined,
    ): Promise<Record<string, string>> {
        const out: Record<string, string> = {};
        const flag = (name: string): string => (typeof flags[name] === 'string' ? (flags[name] as string) : '');
        const stage = flag('routeStage');
        const policy =
            typeof this.agentService.routingPolicy === 'function' ? await this.agentService.routingPolicy() : undefined;
        const active = routingActive(policy);
        const invocationTier = typeof invocation?.tier === 'string' ? invocation.tier : undefined;
        if (stage !== '') out.routeStage = stage;
        out.routeReason = active && stage !== '' ? (invocation?.routeReason ?? 'routing-policy') : 'legacy';
        if (invocation?.vendorFallbackReason !== undefined) out.vendorFallbackReason = invocation.vendorFallbackReason;
        if (active && policy !== undefined && stage !== '' && isRoutingStage(stage)) {
            out.routedFloor = resolveStageTier(policy, {
                stage,
                ...(stage === 'design'
                    ? { scope: flag('routeScope') === 'feature' ? ('feature' as const) : ('task' as const) }
                    : {}),
                ...(flag('taskPriority') !== '' ? { priority: flag('taskPriority') } : {}),
                ...(flag('taskComplexity') !== ''
                    ? { complexity: flag('taskComplexity') as StageRequest['complexity'] }
                    : {}),
                ...(flag('repairs') !== '' ? { repairs: Number(flag('repairs')) } : {}),
                ...(flag('coderTier') !== '' ? { coderTier: flag('coderTier') as CapabilityTier } : {}),
            });
        }
        if (
            pin !== undefined &&
            pin.name === executorName &&
            (typeof pin.tier === 'string' || typeof pin.tier === 'number')
        ) {
            out.tierUsed = String(pin.tier);
        } else if (invocationTier !== undefined) {
            out.tierUsed = invocationTier;
        }
        if (executorName !== '') {
            const vendor =
                typeof this.agentService.executorVendorOf === 'function'
                    ? await this.agentService.executorVendorOf(executorName)
                    : undefined;
            if (vendor !== undefined) out.vendor = vendor;
            const account =
                typeof this.agentService.executorAccountOf === 'function'
                    ? await this.agentService.executorAccountOf(executorName)
                    : undefined;
            if (account !== undefined) out.account = account;
        }
        return out;
    }

    /**
     * Third stage outcome (ADR-118): a clean agent exit that missed its own
     * declared post-condition. The `data.outcome` discriminator keeps it
     * distinguishable from an executor failure in the action trace, and the
     * observability bus carries a `workflow.agent.contract-violation` event so
     * the run log names the violated contract and the observed value. Routing
     * the outcome to a dedicated repair edge is the next task's concern; here
     * it is only detected, named, and recorded.
     */
    private contractViolation(
        context: ActionRunContext,
        agentLabel: string,
        contract: ContractName,
        observed: string,
        error: string,
        data: Record<string, unknown>,
    ): ActionResult {
        void this.observabilityBus?.emit('workflow.agent.contract-violation', {
            schemaVersion: 1,
            eventId: crypto.randomUUID(),
            runId: context.runId,
            at: new Date().toISOString(),
            severity: 'warning',
            node: context.stateOrNodeId,
            kind: KIND,
            agent: agentLabel,
            contract,
            observed,
            ...(String(context.vars.wbs ?? '') !== '' ? { task: String(context.vars.wbs) } : {}),
        });
        // 0942 R3 / 1306: the fleet-fallback stamp is NOT applied here — shared
        // finalization applies it to every row once, so an early contract-violation
        // return and the success path cannot drift apart.
        return { ok: false, data: { ...data, outcome: 'contract-violation', contract, observed }, error };
    }

    /**
     * 1765: the host-pressure admission gate for one opted-in fleet stage. Returns `undefined` when
     * the stage may proceed to the existing capability, admission and writer checks, or the terminal
     * ActionResult that pauses (blocked wait) or fails (stale / exhausted) without any dispatch.
     */
    private async resourcePreflightGate(
        context: ActionRunContext,
        input: {
            policy: ResourcePreflightPolicy;
            cwd: string;
            prompt: string;
            addressed: string | undefined;
        },
    ): Promise<{ result: ActionResult } | { beforeSend: NonNullable<FleetDispatchInput['beforeSend']> }> {
        if (this.getDb === undefined || this.fleetDeps === undefined) {
            return {
                result: { ok: false, error: 'agent.run: resourcePreflight requires the project DB and fleet surface' },
            };
        }
        if (context.vars.executorFallback !== undefined) {
            return {
                result: {
                    ok: false,
                    error: 'agent.run: resourcePreflight refuses a stage that declares an executor fallback route',
                },
            };
        }
        if (input.addressed === undefined) {
            return {
                result: {
                    ok: false,
                    error: 'agent.run: resourcePreflight requires an explicit local fleet member (agent: <member>)',
                },
            };
        }
        let member: ResolvedFleetMember;
        try {
            const resolved = await this.fleetDeps.fleet.resolve(input.cwd);
            const found = resolveMemberAddress(resolved.members, input.addressed);
            if ('unavailable' in found) {
                return { result: { ok: false, error: `agent.run: resourcePreflight: ${found.unavailable}` } };
            }
            member = found.member;
        } catch (error) {
            return {
                result: {
                    ok: false,
                    error: `agent.run: resourcePreflight could not resolve member '${input.addressed}': ${(error as Error).message}`,
                },
            };
        }
        if (member.a2a !== undefined || member.project !== undefined) {
            return {
                result: {
                    ok: false,
                    error: `agent.run: resourcePreflight only admits a local member; '${member.instanceId}' is remote or project-addressed`,
                },
            };
        }
        const db = await this.getDb();
        const runRow = await new RunDao(db).traceRowById(context.runId, true);
        const outcome = await runResourcePreflight({
            getDb: () => this.getDb?.() ?? Promise.resolve(db),
            runId: context.runId,
            state: context.stateOrNodeId,
            member: member.instanceId,
            workdir: input.cwd,
            input: input.prompt,
            ...(context.vars.taskSpecPath ? { taskFile: String(context.vars.taskSpecPath) } : {}),
            ...(context.vars.featureSpecPath ? { featureFile: String(context.vars.featureSpecPath) } : {}),
            predecessorDigests: (
                await this.settledPredecessors(
                    createNodeFileSystem(input.cwd),
                    context.runId,
                    context.stateOrNodeId,
                    context.actionId,
                )
            ).map((handoff) => JSON.stringify(handoff)),
            definitionDigest:
                typeof context.vars.__definitionDigest === 'string' ? context.vars.__definitionDigest : '',
            policy: input.policy,
            ownerAttempt: runRow?.owner_attempt ?? null,
            ...(this.resourceProbe?.processExecutor !== undefined
                ? { processExecutor: this.resourceProbe.processExecutor }
                : {}),
            ...(this.resourceProbe?.platform !== undefined ? { platform: this.resourceProbe.platform } : {}),
            ...(this.resourceProbe?.now !== undefined ? { now: this.resourceProbe.now } : {}),
        });
        const view = resourcePreflightView(outcome.record);
        if (outcome.kind === 'admitted') {
            return {
                beforeSend: async (candidate) => {
                    if (
                        candidate.instanceId !== member.instanceId ||
                        candidate.a2a !== undefined ||
                        candidate.project !== undefined
                    )
                        return 'resourcePreflight member changed';
                    const current = await new RunDao(db).traceRowById(context.runId, true);
                    if (
                        !current ||
                        !['running', 'paused'].includes(current.status) ||
                        current.owner_attempt !== runRow?.owner_attempt
                    )
                        return 'resourcePreflight cancelled or ownership lost';
                    if ((this.resourceProbe?.now?.() ?? Date.now()) >= Date.parse(outcome.record.deadlineAt))
                        return 'resourcePreflight deadline elapsed before delivery';
                    return undefined;
                },
            };
        }
        if (outcome.kind === 'pause') {
            return {
                result: {
                    ok: true,
                    pause: true,
                    data: {
                        resourcePreflight: view,
                        reason: 'resource-preflight',
                        resumeCommand: `spur workflow continue ${context.runId}`,
                    },
                },
            };
        }
        return {
            result: {
                ok: false,
                data: { resourcePreflight: view, reason: outcome.kind },
                error: `agent.run: resourcePreflight ${outcome.kind}: ${outcome.reason}`,
            },
        };
    }

    /**
     * Fleet executor surface (task 0942, ADR-126) — the third executor branch,
     * taken ONLY when the run var selects `executor: fleet`. Resolves to a final
     * ActionResult, or to a declared fallback (`fallbackReason`) that drops to
     * the traditional subprocess path below. Stages requiring postconditions run
     * the same action contract on the member before publishing completion.
     */
    private async executeFleetSurface(
        options: Record<string, unknown>,
        context: ActionRunContext,
        invocation: NormalizedAgentInvocation,
        role: string,
    ): Promise<{ result?: ActionResult; fallbackReason?: string; fallbackExecutor?: string }> {
        const { input, cwd, expectFile, expectFiles, requireDiff, ownedSections, timeoutMs } = invocation;
        if (this.fleetDeps === undefined) {
            return {
                result: {
                    ok: false,
                    error: `agent.run: executor 'fleet' is selected but this host wired no fleet dispatch (ADR-126) — run where the fleet surface is composed`,
                },
            };
        }
        const capabilities = parseRequiresCapabilities(options.requiresCapabilities);
        if (!capabilities.ok) return { result: { ok: false, error: `agent.run: ${capabilities.error}` } };
        // 1765: an opted-in resource preflight is validated before any work-item write, cleanup or
        // dispatch — a malformed policy must never reach an effect.
        let resourcePreflight: ResourcePreflightPolicy | undefined;
        if (options.resourcePreflight !== undefined) {
            if (options.routeStage !== 'verify' || options.executorFallback !== undefined) {
                return {
                    result: {
                        ok: false,
                        error: 'agent.run: resourcePreflight requires routeStage: verify without fallback',
                    },
                };
            }
            const parsed = parseResourcePreflightPolicy(options.resourcePreflight);
            if (!parsed.ok) return { result: { ok: false, error: `agent.run: ${parsed.reason}` } };
            resourcePreflight = parsed.policy;
        }
        // 1333 R5 / ADR-148 §3.1: a step may name the MEMBER it dispatches to. Any other
        // selector is still refused — the fleet uses the declared member executor, never a
        // locally resolved one. A Layer-1 role name is a ladder selector, never a member id:
        // `agent.default: coder` reaches every stage's `agent:` var, so a `role: reviewer`
        // stage on the (1584 default) fleet surface must route by its own role.
        const addressed =
            typeof options.agent === 'string' &&
            options.agent !== '' &&
            options.agent !== 'auto' &&
            !isDeclaredRoleValid(options.agent)
                ? options.agent
                : undefined;
        const delegated = [
            'agent',
            'model',
            'session',
            'continue',
            'answerFile',
            'escalationFile',
            'requireDiff',
            'requireDiffAllowCleanCheck',
            'maxTokens',
            'maxCostUsd',
            'requiresCapabilities',
            'freshSession',
            'compareExecutorWith',
            'priority',
            'sessionAffinity',
            'capture',
            'mode',
        ].filter((key) => {
            const value = options[key];
            return !(value === undefined || value === null || value === false || value === '');
        });
        const promptError = workItemPromptError(input, 'fleet');
        if (promptError !== undefined) return { result: { ok: false, error: promptError } };
        const timeoutError = invocationTimeoutError(timeoutMs);
        if (timeoutError !== undefined) return { result: { ok: false, error: timeoutError } };
        // Read the durable continuation handle before deleting any declared artifact or work-item
        // result. A resumed accepted task is the same delivery attempt; deleting its partial
        // artifact would destroy the evidence needed by the continuation and make a restart
        // non-idempotent.
        const pending = await this.pendingInputRequired(cwd, context);
        // 1765 (R1/R3): a NEW delivery of an opted-in stage passes the host-pressure check before
        // any work item is written, artifacts cleaned or a member asked to run. Pending
        // conversations and already-admitted entries skip it; a blocked wait pauses instead.
        let beforeSend: FleetDispatchInput['beforeSend'];
        if (resourcePreflight !== undefined && pending === null) {
            const gate = await this.resourcePreflightGate(context, {
                policy: resourcePreflight,
                cwd,
                prompt: input as string,
                addressed,
            });
            if ('result' in gate) return gate;
            beforeSend = gate.beforeSend;
        }
        const deliveryIdentity: FleetDeliveryIdentity | undefined =
            pending !== null
                ? pending.actionId === undefined && pending.attempt === undefined
                    ? undefined
                    : { actionId: pending.actionId, attempt: pending.attempt }
                : this.stageActionId(context.actionId) !== undefined || this.getDb !== undefined
                  ? {
                        ...(this.stageActionId(context.actionId) === undefined
                            ? {}
                            : { actionId: this.stageActionId(context.actionId) }),
                        attempt: await this.actionAttempt(context.runId, context.stateOrNodeId, context.actionId),
                    }
                  : undefined;
        let stageWorkItem: Record<string, unknown> | undefined;
        if (delegated.length > 0 && pending === null) {
            stageWorkItem = (await writeFleetWorkItem(
                cwd,
                context.runId,
                context.stateOrNodeId,
                options,
                context.vars,
                this.agentConfig.excludeGlobs,
                // G76 1344: name the tree the turn must run in, so a pipeline running in a lane
                // is judged in that lane — and the member can prove the tree before it runs.
                cwd,
                deliveryIdentity,
            )) as unknown as Record<string, unknown>;
        }
        // G82 1547 R4: a re-entered stage answers the paused A2A conversation it left behind
        // instead of dispatching a fresh prompt into the member.
        // 1555 R5: the fleet member runs in another install, so it cannot read this run's work-item
        // inputs — its prompt carries the settled predecessor signposts instead.
        const fleetPredecessors = describePredecessors(
            await this.settledPredecessors(
                createNodeFileSystem(cwd),
                context.runId,
                context.stateOrNodeId,
                context.actionId,
            ),
        );
        if (pending === null) {
            const freshnessError = await removeStaleArtifacts(
                cwd,
                expectFile !== undefined ? [{ kind: 'expectFile', path: expectFile }] : [],
                'dispatch',
            );
            if (freshnessError !== undefined) return { result: { ok: false, error: freshnessError } };
        }
        const dispatch = await dispatchToFleet(
            {
                ...(beforeSend ? { beforeSend } : {}),
                role,
                ...(pending !== null ? { resume: pending } : {}),
                ...(pending?.memberId !== undefined
                    ? { member: pending.memberId }
                    : addressed !== undefined
                      ? { member: addressed }
                      : {}),
                prompt: `${input as string}${fleetPredecessors}`,
                projectPath: cwd,
                ...(expectFile !== undefined ? { expectFile } : {}),
                ...(expectFiles.length > 0 ? { expectFiles } : {}),
                ...(requireDiff !== undefined ? { requireDiff } : {}),
                requiresCapabilities: capabilities.requires,
                ...(ownedSections.length > 0 ? { ownedSections } : {}),
                ...(timeoutMs !== undefined ? { timeoutMs } : {}),
                runId: context.runId,
                ...(stageWorkItem === undefined ? {} : { workItem: stageWorkItem }),
                state: context.stateOrNodeId,
                ...(deliveryIdentity?.actionId === undefined ? {} : { actionId: deliveryIdentity.actionId }),
                ...(deliveryIdentity?.attempt === undefined ? {} : { attempt: deliveryIdentity.attempt }),
            },
            this.fleetDeps,
        );
        if (
            resourcePreflight !== undefined &&
            pending === null &&
            (dispatch.status === 'not-started' || dispatch.status === 'unavailable')
        ) {
            return {
                result: {
                    ok: false,
                    error:
                        dispatch.status === 'unavailable'
                            ? dispatch.reason
                            : 'resourcePreflight member did not start, fallback refused',
                },
            };
        }
        if (pending !== null && (dispatch.status === 'unavailable' || dispatch.status === 'not-started')) {
            // The original fleet request was already accepted before this answer arrived.  A
            // member-resolution/admission refusal therefore says nothing about whether the
            // answer reached the pinned task; dropping to the traditional subprocess would create
            // a second writer for the same stage.  Keep the lane and handle recoverable and expose
            // accepted uncertainty to the engine instead of returning a fallback reason.
            const memberId = dispatch.status === 'not-started' ? dispatch.memberId : dispatch.member?.instanceId;
            return {
                result: {
                    ok: false,
                    data: {
                        surface: 'fleet',
                        outcome: 'outcome-unknown',
                        reason: 'accepted-unknown',
                        memberId: memberId ?? pending.memberId ?? role,
                        messageId: pending.taskId,
                    },
                    error: `agent.run: resumed fleet answer could not be delivered without proving it was not accepted (${dispatch.status === 'unavailable' ? dispatch.reason : 'not-started'}); traditional fallback is refused`,
                },
            };
        }
        if (pending !== null && (dispatch.status === 'completed' || dispatch.status === 'failed')) {
            await this.clearInputRequired(cwd, context, pending.runId);
        }
        if (
            delegated.length > 0 &&
            (dispatch.status === 'completed' || dispatch.status === 'failed') &&
            dispatch.member?.a2a === undefined &&
            dispatch.member?.project === undefined
        ) {
            const result = await readFleetWorkItemResult(cwd, context.runId, context.stateOrNodeId, deliveryIdentity);
            const routingVar = `__agentRouting_${context.stateOrNodeId}`;
            const routing = result?.setVars;
            // Member workflows record the actual executor under their fixed execute node.
            if (routing?.__agentRouting_execute !== undefined && routing[routingVar] === undefined) {
                routing[routingVar] = routing.__agentRouting_execute;
                delete routing.__agentRouting_execute;
            }
            return {
                result:
                    result === null
                        ? { ok: false, error: 'agent.run: fleet member returned no work-item result' }
                        : {
                              ...result,
                              data: {
                                  ...result.data,
                                  surface: 'fleet',
                                  agent: dispatch.memberId,
                                  memberId: dispatch.memberId,
                                  messageId: dispatch.messageId,
                                  ...(dispatch.status === 'completed' ? { durationMs: dispatch.durationMs } : {}),
                                  usage: unavailableAgentUsage(FLEET_USAGE_NOTE),
                              },
                          },
            };
        }
        if (dispatch.status === 'completed') {
            return {
                result: {
                    ok: true,
                    data: {
                        // Fleet-only identity columns (R4) come from the shared row; the
                        // trace parity test (agent-run-fleet.test.ts) pins the key set
                        // against the subprocess row shape.
                        ...fleetDispatchRow(dispatch, 'done', expectFile),
                        ...(dispatch.remoteBranch !== undefined ? { remoteBranch: dispatch.remoteBranch } : {}),
                        durationMs: dispatch.durationMs,
                        promptPath: dispatch.promptPath,
                    },
                },
            };
        }
        if (dispatch.status === 'input-required') {
            // The member asked a question. Surface it through the WORKFLOW's own operator pause:
            // the task pipeline escalates on a non-empty `<wbs>-question.md`, and the answer comes
            // back on re-entry, where `pendingInputRequired` relays it into the same contextId.
            await this.writeOperatorQuestion(cwd, context, dispatch.prompt);
            await this.rememberInputRequired(cwd, context, dispatch);
            // 1555 R6 (F6): a member's question is a PAUSE, not a failed stage. Returning ok:false
            // made the engine fail the state before the pipeline's escalate edge could ever run, so
            // the operator never saw the question and the stage could not resume. It now reports the
            // same `escalated` outcome the subprocess surface produces (ok + data.escalated), which
            // routes implement -> escalate through the real engine and keeps the lane held.
            return {
                result: {
                    ok: true,
                    data: {
                        ...fleetDispatchRow(dispatch, 'operator-question', expectFile),
                        escalated: true,
                        // The question itself: the stage handoff's open questions, the escalated
                        // transcript and the run log all read it from here.
                        prompt: dispatch.prompt,
                    },
                },
            };
        }
        if (dispatch.status === 'not-started') {
            // 1333 R3 / ADR-148 §3.2: the member never claimed the request, so no work
            // happened — the one definite rung the cold subprocess may take by default.
            // R7: only the DEFAULT changes — an EXPLICIT `executorFallback` declaration keeps
            // today's hard failure, so it is forced onto the `fail` rung.
            const stoppedReason = `member ${dispatch.memberId} did not start the request (definite not-started receipt)`;
            const stopped =
                dispatch.member.a2a !== undefined || dispatch.member.project !== undefined
                    ? fleetUnavailableOutcome(stoppedReason, 'fail', false)
                    : context.vars.executorFallback === undefined
                      ? ({ mode: 'fallback', fallbackReason: stoppedReason } as const)
                      : fleetUnavailableOutcome(stoppedReason, 'fail', true);
            if (stopped.mode === 'fallback') {
                // The cold subprocess runs the MEMBER's executor, never the step's selector
                // or the role pin — same target the CLI path takes (review P2-2).
                return { fallbackReason: stopped.fallbackReason, fallbackExecutor: dispatch.member.executor };
            }
            return {
                result: {
                    ok: false,
                    data: fleetDispatchRow(dispatch, 'failed-agent', expectFile),
                    error: stopped.error,
                },
            };
        }
        if (dispatch.status === 'failed') {
            // A definite receipt ran short of completion: the run errored, so the work
            // may have touched the tree — never re-dispatched on the cold rung.
            return {
                result: {
                    ok: false,
                    data: fleetDispatchRow(dispatch, 'failed-agent', expectFile),
                    error: `agent.run (${dispatch.memberId}) fleet dispatch failed: ${dispatch.reason}`,
                },
            };
        }
        if (dispatch.status === 'outcome-unknown') {
            // G71 R2: the member may still be working, so this is NOT a failure and
            // never a fallback. The error text deliberately avoids /timeout/i — the
            // 0937 classifier reads the text, and `outcome-unknown` must map to the
            // resumable `interrupted` reason, not `failed-timeout`.
            return {
                result: {
                    ok: false,
                    data: fleetDispatchRow(dispatch, 'outcome-unknown', expectFile),
                    error: `fleet dispatch outcome unknown (member ${dispatch.memberId}, message ${dispatch.messageId})`,
                },
            };
        }
        const outcome = fleetUnavailableOutcome(
            dispatch.reason,
            context.vars.executorFallback,
            dispatch.member !== undefined && dispatch.member.a2a === undefined && dispatch.member.project === undefined,
        );
        if (outcome.mode === 'fallback') {
            // The member resolved but the fleet could not take the work: the cold subprocess
            // runs the MEMBER's executor, like every other cold rung (review r2 finding 2).
            return {
                fallbackReason: outcome.fallbackReason,
                ...(dispatch.member !== undefined ? { fallbackExecutor: dispatch.member.executor } : {}),
            };
        }
        return {
            result: {
                ok: false,
                data: {
                    // Nothing was dispatched; the row names the member when one resolved.
                    agent: dispatch.member?.instanceId ?? role,
                    ...(dispatch.member !== undefined ? { memberId: dispatch.member.instanceId } : {}),
                    usage: unavailableAgentUsage('fleet unavailable before dispatch'),
                    reason: 'failed-agent',
                    surface: 'fleet',
                },
                error: outcome.error,
            },
        };
    }

    /** Settled handoffs this run already wrote, newest settlement first, as work-item inputs (G82 1549 R1). */
    private async priorStageHandoffs(
        fs: ReturnType<typeof createNodeFileSystem>,
        runId: string,
        currentState: string,
        currentActionId?: string,
    ): Promise<Array<{ path: string; kind: 'artifact' }>> {
        return (await this.settledPredecessors(fs, runId, currentState, currentActionId)).map((handoff) => ({
            // Action-correlated settlements are immutable records. The mutable state alias is
            // deliberately not fed back into a later stage after a retry.
            path: settledStageHandoffPath('.spur/run', handoff),
            kind: 'artifact' as const,
        }));
    }

    /**
     * The validated settled predecessors of this stage, newest settlement first (1555 R5/R14).
     * Shared by the host work-item inputs and the fleet/subprocess prompt section, so every executor
     * surface sees the same records — a surface that re-derives state from `.txt` sidecars is exactly
     * the gap the post-release review found.
     */
    private async settledPredecessors(
        fs: ReturnType<typeof createNodeFileSystem>,
        runId: string,
        currentState: string,
        currentActionId?: string,
    ): Promise<StageHandoff[]> {
        const runDir = fs.resolve('.spur', 'run');
        const actions = await this.handoffActions(runId);
        const correlatedActionId = this.getDb === undefined ? undefined : currentActionId;
        // Direct unit runners without a DB cannot provide native action rows; production wiring
        // always does, and only that path applies action-id correlation.
        return loadStagePredecessors(fs, runDir, runId, {
            currentState,
            ...(correlatedActionId === undefined || actions.length === 0
                ? {}
                : { currentActionId: correlatedActionId, actions }),
            ...(correlatedActionId === undefined && actions.length > 0 ? { actions } : {}),
        });
    }

    /** Correlation is a production-only guarantee; direct runners without a DB retain legacy aliases. */
    private stageActionId(actionId: string | undefined): string | undefined {
        return this.getDb === undefined ? undefined : actionId;
    }

    /** Native action ledger rows are the only trustworthy source for stage attempt ordering. */
    private async handoffActions(runId: string): Promise<HandoffAction[]> {
        if (this.getDb === undefined) return [];
        const rows = await new ActionRunDao(await this.getDb()).actionRowsByRunId(runId);
        // Capacity probes are not deliveries and have neither a receipt nor a predecessor handoff.
        return rows
            .filter((row) => {
                if (row.kind !== 'agent.run' || !row.result_json?.includes('resource-preflight')) return true;
                try {
                    const result = JSON.parse(row.result_json);
                    return !(result?.pause === true && result.data?.reason === 'resource-preflight');
                } catch {
                    return true;
                }
            })
            .map((row) => ({
                id: row.id,
                node: row.node,
                kind: row.kind,
                status: row.status,
                started_at: row.started_at,
                completed_at: row.completed_at,
            }));
    }

    /** Count native agent.run rows through this action: retries are later attempts of one state. */
    private async actionAttempt(runId: string, state: string, actionId?: string): Promise<number> {
        const actions = await this.handoffActions(runId);
        const matching = actions.filter((action) => action.node === state && action.kind === KIND);
        if (actionId !== undefined) {
            const index = matching.findIndex((action) => action.id === actionId);
            if (index >= 0) return index + 1;
        }
        return Math.max(1, matching.length);
    }

    /**
     * The answer this stage owes a paused A2A conversation, or null (G82 1547 R4).
     *
     * A member that asked for input left `.spur/run/<wt>/<runId>/input-required.json` (task-scoped
     * when `vars.wbs` exists). The operator's answer arrives as `vars.__hitlInput` after the
     * workflow's escalation hop; when both exist, the stage relays the answer into the SAME
     * contextId instead of dispatching the prompt again. A handle with no answer stays paused, so
     * a re-entry before escalation cannot silently drop the member's question.
     */
    private async pendingInputRequired(
        cwd: string,
        context: ActionRunContext,
    ): Promise<{
        taskId: string;
        contextId: string;
        answer: string;
        memberId?: string;
        round?: number;
        workflowRunId?: string;
        runId?: string;
        actionId?: string;
        attempt?: number;
    } | null> {
        const answer = String(context.vars.__hitlInput ?? '').trim();
        if (answer === '') return null;
        const fs = createNodeFileSystem(cwd);
        const wbs = String(context.vars.wbs ?? '');
        const candidates = [
            ...(wbs === '' ? [] : [fs.resolve('.spur', 'run', wbs, 'input-required.json')]),
            fs.resolve('.spur', 'run', context.runId, 'input-required.json'),
        ];
        for (const path of candidates) {
            try {
                if (!(await fs.exists(path))) continue;
                const parsed = JSON.parse(await fs.readFile(path)) as Record<string, unknown>;
                if (typeof parsed.taskId !== 'string' || typeof parsed.contextId !== 'string') continue;
                return {
                    taskId: parsed.taskId,
                    contextId: parsed.contextId,
                    answer,
                    ...(typeof parsed.memberId === 'string' ? { memberId: parsed.memberId } : {}),
                    ...(typeof parsed.round === 'number' && Number.isInteger(parsed.round) && parsed.round > 0
                        ? { round: parsed.round }
                        : {}),
                    ...(typeof parsed.workflowRunId === 'string' && parsed.workflowRunId !== ''
                        ? { workflowRunId: parsed.workflowRunId }
                        : {}),
                    ...(typeof parsed.runId === 'string' ? { runId: parsed.runId } : {}),
                    ...(typeof parsed.actionId === 'string' && parsed.actionId !== ''
                        ? { actionId: parsed.actionId }
                        : {}),
                    ...(typeof parsed.attempt === 'number' && Number.isInteger(parsed.attempt) && parsed.attempt > 0
                        ? { attempt: parsed.attempt }
                        : {}),
                };
            } catch {}
        }
        return null;
    }

    /** Remember the paused member task so the re-entry can answer it (G82 1547 R4). */
    private async rememberInputRequired(
        cwd: string,
        context: ActionRunContext,
        dispatch: {
            remoteTaskId: string;
            contextId: string;
            prompt: string;
            memberId: string;
            runId?: string;
            workflowRunId?: string;
            round?: number;
            actionId?: string;
            attempt?: number;
        },
    ): Promise<void> {
        const fs = createNodeFileSystem(cwd);
        const wbs = String(context.vars.wbs ?? '');
        const handle = {
            taskId: dispatch.remoteTaskId,
            contextId: dispatch.contextId,
            prompt: dispatch.prompt,
            memberId: dispatch.memberId,
            round: dispatch.round ?? 1,
            ...(dispatch.runId === undefined ? {} : { runId: dispatch.runId }),
            ...(dispatch.workflowRunId === undefined ? {} : { workflowRunId: dispatch.workflowRunId }),
            ...(dispatch.actionId === undefined ? {} : { actionId: dispatch.actionId }),
            ...(dispatch.attempt === undefined ? {} : { attempt: dispatch.attempt }),
            workflowState: context.stateOrNodeId,
        };
        const paths = [
            ...(wbs === '' ? [] : [fs.resolve('.spur', 'run', wbs, 'input-required.json')]),
            fs.resolve('.spur', 'run', context.runId, 'input-required.json'),
            ...(dispatch.runId === undefined
                ? []
                : [fs.resolve('.spur', 'run', dispatch.runId, 'input-required.json')]),
        ];
        for (const path of paths) {
            try {
                await fs.writeFile(path, `${JSON.stringify(handle, null, 2)}\n`);
            } catch {
                // A missing run dir never fails the stage: the outcome text carries the handle.
            }
        }
    }

    /** Remove persisted input-required handles once a resumed fleet stage reaches a terminal outcome. */
    private async clearInputRequired(cwd: string, context: ActionRunContext, runId?: string): Promise<void> {
        const fs = createNodeFileSystem(cwd);
        const wbs = String(context.vars.wbs ?? '');
        const paths = [
            ...(wbs === '' ? [] : [fs.resolve('.spur', 'run', wbs, 'input-required.json')]),
            fs.resolve('.spur', 'run', context.runId, 'input-required.json'),
            ...(runId === undefined ? [] : [fs.resolve('.spur', 'run', runId, 'input-required.json')]),
        ];
        for (const path of new Set(paths)) {
            try {
                await fs.deleteFile(path);
            } catch {
                // Already removed or absent — best-effort cleanup.
            }
        }
    }

    /**
     * Write the member's question where the workflow's operator pause reads it (G82 1547 R4). The
     * task pipeline escalates on a non-empty `<wbs>-question.md`; other workflows simply keep the
     * file as evidence.
     */
    private async writeOperatorQuestion(cwd: string, context: ActionRunContext, prompt: string): Promise<void> {
        const wbs = String(context.vars.wbs ?? '');
        if (wbs === '') return;
        const fs = createNodeFileSystem(cwd);
        try {
            await fs.writeFile(fs.resolve('.spur', 'run', `${wbs}-question.md`), `${prompt}\n`);
            // 1555 R6: which stage asked. The pipeline's escalate state reads this and returns the
            // answer to THAT stage, so a review or remediation question never resumes implement.
            await fs.writeFile(fs.resolve('.spur', 'run', `${wbs}-question-from`), `${context.stateOrNodeId}\n`);
        } catch {
            // Evidence only: the result row already names the paused task.
        }
    }

    /**
     * Host executor surface (D65 1232, design §3.1/§3.2) — taken ONLY when the run
     * var selects it. Nothing is dispatched: the work item is written and the engine's
     * action-level pause suspends the
     * run, so `spur workflow run|continue --json` carries the work item to the host
     * session. The host performs the work, writes the receipt, and
     * `spur workflow continue --answer-text <receipt-path>` completes the stage.
     */
    private async executeHostSurface(
        invocation: NormalizedAgentInvocation,
        context: ActionRunContext,
    ): Promise<ActionResult> {
        const { input, cwd, expectFiles, skill, inputs, ownedSections } = invocation;
        const promptError = workItemPromptError(input, 'host');
        if (promptError !== undefined) return { ok: false, error: promptError };
        // Freshness (0751 R3), the same rule the subprocess and fleet surfaces apply: a
        // file left by a PRIOR run must not satisfy this work item's receipt.
        const freshnessError = await removeStaleArtifacts(
            cwd,
            expectFiles.map((path) => ({ kind: 'expectFile', path })),
            'the host work item',
        );
        if (freshnessError !== undefined) return { ok: false, error: freshnessError };
        // G82 1549 R1: the newest settled stage's handoff rides the work item, so a downstream
        // stage receives the structured record as an input instead of chasing `.txt` sidecars.
        const priorHandoffs = await this.priorStageHandoffs(
            createNodeFileSystem(cwd),
            context.runId,
            context.stateOrNodeId,
            context.actionId,
        );
        const workItem: WorkItem = {
            runId: context.runId,
            state: context.stateOrNodeId,
            skill,
            prompt: input as string,
            inputs: [...inputs, ...priorHandoffs],
            expectFiles,
            ownedSections,
        };
        try {
            await writeWorkItem(createNodeFileSystem(cwd), cwd, workItem);
        } catch (error) {
            return {
                ok: false,
                error: `agent.run: work item for '${context.stateOrNodeId}' could not be written: ${(error as Error).message}`,
            };
        }
        // G82 1549 R1: a pause is a pending handoff, not settled evidence. The stage helper
        // writes the sidecar so a later receipt can replace it without overwriting an earlier
        // action-correlated settlement.
        const pauseFs = createNodeFileSystem(cwd);
        const pauseHandoff = await writeStageHandoff(pauseFs, pauseFs.resolve('.spur', 'run'), {
            runId: context.runId,
            ...(asOptionalString(context.vars?.wbs) !== undefined ? { wbs: String(context.vars.wbs) } : {}),
            state: context.stateOrNodeId,
            ...(this.stageActionId(context.actionId) !== undefined
                ? { actionId: this.stageActionId(context.actionId) }
                : {}),
            outcome: 'paused',
            filesChanged: [],
            summary: `stage ${context.stateOrNodeId} paused for the host work item`,
            openQuestions: [],
            attempt: await this.actionAttempt(context.runId, context.stateOrNodeId, context.actionId),
        });
        if (pauseHandoff === null) {
            return {
                ok: false,
                error: `agent.run: pending stage handoff for '${context.stateOrNodeId}' could not be persisted`,
            };
        }
        // The node's own budget rides on the pause so `workflow trace` can label it stalled against
        // that budget rather than the global default (1319 R8).
        return {
            ok: true,
            pause: true,
            data: {
                surface: 'host',
                workItem,
                reason: 'host-work-item',
                ...(invocation.timeoutMs !== undefined ? { timeoutMs: invocation.timeoutMs } : {}),
            },
        };
    }

    async execute(
        options: Record<string, unknown>,
        context: ActionRunContext,
        execution?: { flags: Record<string, string | boolean>; deps?: AgentRunDeps },
    ): Promise<ActionResult> {
        const startedAt = new Date().toISOString();
        const wbs = String(context.vars.wbs ?? '');
        if (this.getDb !== undefined && wbs !== '' && context.workdir !== undefined) {
            await assertTaskDispatchUnclaimed(await this.getDb(), context.workdir, wbs);
        }
        const invocation = normalizeAgentInvocation(options, context, execution?.flags);
        if (options.resourcePreflight !== undefined && invocation.surface !== 'fleet') {
            return { ok: false, error: 'agent.run: resourcePreflight requires the fleet executor' };
        }
        const fallbackState: { reason?: string } = {};
        const dispatched = await this.dispatch(options, context, execution, invocation, fallbackState);
        const result = this.finalizeAgentDispatchResult(invocation, dispatched, fallbackState.reason);
        return await this.recordReceipt(options, context, startedAt, result);
    }

    /**
     * Shared completion decoration for every executor surface (D65 1306) — the one hop between
     * a settled dispatch and {@link recordReceipt}. It adds only what the dispatching path
     * cannot know (the fleet fallback reason) and what the row's own evidence already proves
     * (the objective failure signal). It never rewrites a surface's reported fields, so
     * `surface`, `usage`, `reason` and the redacted stream tails stay that surface's own words
     * and no second failure vocabulary appears beside {@link classifyDispatch}.
     *
     * | Completion | Host | Fleet | Subprocess |
     * | --- | --- | --- | --- |
     * | success | pause row; host owns the receipt | `reason: done`, usage honestly unavailable | `exitCode: 0`, measured usage |
     * | refusal (non-zero) | n/a — nothing dispatched | `reason: failed-agent`; a status-only receipt carries no evidence, so no signal is invented | classified from the redacted stderr tail |
     * | timeout / cancellation | n/a | `outcome-unknown`, never re-dispatched | `signal` row → `timeout` signal, partial work kept |
     * | contract failure | host `continue` validates | delegated member result | `outcome: contract-violation`, never classified |
     * | missing receipt | host `continue` rejects | `no work-item result` → failed | a receipt-write failure never masks the dispatch failure |
     * | fleet fallback | n/a | re-dispatched on the subprocess surface | row carries `fallbackReason` |
     *
     * Ownership exception (ADR-126 A4): a host pause is not a completion — the HOST writes that
     * receipt and `spur workflow continue` validates it, so the pause row is returned untouched.
     */
    private finalizeAgentDispatchResult(
        invocation: NormalizedAgentInvocation,
        result: ActionResult,
        fleetFallbackReason?: string,
    ): ActionResult {
        if (invocation.surface === 'host' && result.pause === true) return result;
        const data: Record<string, unknown> = { ...(result.data ?? {}) };
        let decorated = false;
        // 0942 R3: one stamp for every row — a declared fleet fallback names WHY the
        // traditional surface ran, including the early contract-violation returns.
        if (fleetFallbackReason !== undefined && data.fallbackReason === undefined) {
            data.fallbackReason = fleetFallbackReason;
            decorated = true;
        }
        // 1306: record the classified failure from the row's OWN already-redacted evidence.
        // Reusing the single classifier keeps the provider vocabulary in one place; the
        // signal is additive internal diagnostic data, never a new public enum, and the
        // receipt outcome vocabulary (`receiptOutcomeOf`) is untouched. A contract
        // violation exits 0, so it can never be mistaken for a provider failure.
        if (!result.ok && data.failureSignal === undefined) {
            const signal = asOptionalString(data.signal);
            const classified = classifyDispatch({
                exitCode: typeof data.exitCode === 'number' ? data.exitCode : 1,
                stdout: asOptionalString(data.stdoutTail) ?? '',
                stderr: asOptionalString(data.stderrTail) ?? result.error ?? '',
                ...(signal !== undefined ? { signal } : {}),
            });
            if (classified !== undefined) {
                data.failureSignal = classified;
                decorated = true;
            }
        }
        // An undecorated row keeps its exact identity, including an absent `data`.
        return decorated ? { ...result, data } : result;
    }

    /**
     * Write the stage's durable receipt (design §4.2) — one shape for the subprocess and
     * fleet surfaces. A host pause writes nothing here: the HOST owns that receipt, and
     * `spur workflow continue` validates and persists it. Evidence is the receipt, so a
     * receipt that cannot be written fails the stage rather than reporting a completion
     * whose proof is missing (ADR-126 A4).
     */
    private async recordReceipt(
        options: Record<string, unknown>,
        context: ActionRunContext,
        startedAt: string,
        result: ActionResult,
    ): Promise<ActionResult> {
        const surface = asOptionalString(result.data?.surface);
        // A host pause writes no receipt here: the HOST owns it and `continue` validates it.
        // A declared fleet fallback that re-dispatched leaves THIS stage's receipt as the
        // subprocess one — its not-started evidence is the result's `fallbackReason`, and
        // ADR-126 A4 permits that re-dispatch.
        if (surface === 'host' || (result.pause === true && result.data?.reason === 'resource-preflight'))
            return result;
        const executor: WorkItemExecutor = surface === 'fleet' ? 'fleet' : 'subprocess';
        const cwd = asOptionalString(options.cwd) ?? context.workdir ?? '.';
        const fs = createNodeFileSystem(cwd);
        const outcome = receiptOutcomeOf(result);
        const files: string[] = [];
        const declaredFiles = [...declaredExpectFiles(options)];
        const answerFile = asOptionalString(options.answerFile);
        if (answerFile !== undefined) declaredFiles.push(answerFile);
        for (const path of new Set(declaredFiles)) {
            if (await fs.exists(resolveUnder(cwd, path))) files.push(path);
        }
        const receipt: WorkItemReceipt = {
            runId: context.runId,
            state: context.stateOrNodeId,
            executor,
            outcome: outcome.outcome,
            startedAt,
            finishedAt: new Date().toISOString(),
            files,
            reason: result.ok ? null : (result.error ?? null),
            ...(outcome.contract !== undefined ? { contract: outcome.contract } : {}),
        };
        const handoffFs = fs;
        const handoffRunDir = resolveUnder(cwd, '.spur/run');
        const handoffAttempt = await this.actionAttempt(context.runId, context.stateOrNodeId, context.actionId);
        // G82 1549 R1: the typed stage handoff rides beside the receipt, so a downstream stage
        // reads outcome/files/verdict/open questions instead of a `.txt` sidecar.
        // 1555 R5/R6: an escalated stage is a PAUSE, not a completion — writing `done` here would
        // offer the next stage an unfinished result as settled evidence.
        const escalated = result.data?.escalated === true;
        try {
            await writeReceipt(fs, cwd, receipt);
        } catch (error) {
            // Never mask the dispatch's own failure with a plumbing failure; a completion
            // whose evidence is missing is the one case that must not be reported as done.
            if (!result.ok) return result;
            return {
                ok: false,
                data: result.data,
                error: `agent.run: durable receipt for '${context.stateOrNodeId}' could not be written (${executor}): ${(error as Error).message}`,
            };
        }
        const handoffDetails = {
            ...(this.stageActionId(context.actionId) !== undefined
                ? { actionId: this.stageActionId(context.actionId) }
                : {}),
            attempt: handoffAttempt,
            ...(asOptionalString(context.vars?.wbs) !== undefined ? { wbs: String(context.vars.wbs) } : {}),
        };
        try {
            if (escalated) {
                const pendingHandoff = await writeStageHandoff(handoffFs, handoffRunDir, {
                    runId: context.runId,
                    ...handoffDetails,
                    state: context.stateOrNodeId,
                    outcome: 'paused',
                    filesChanged: (await gitNonCorpusChangedFiles(cwd)).map((change) => change.path),
                    summary: `stage ${context.stateOrNodeId} paused for operator input`,
                    openQuestions: [asOptionalString(result.data?.prompt) ?? 'the stage paused for operator input'],
                });
                if (pendingHandoff === null) {
                    throw new Error(`stage handoff for '${context.stateOrNodeId}' could not be persisted`);
                }
            } else {
                const handoffFiles = receipt.files.filter((path) => {
                    const rel = relative(cwd, resolveUnder(cwd, path));
                    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
                });
                await settleStageHandoff(
                    handoffFs,
                    handoffRunDir,
                    { ...receipt, files: handoffFiles },
                    {
                        ...handoffDetails,
                        summary: result.ok
                            ? `stage ${context.stateOrNodeId} completed`
                            : `stage ${context.stateOrNodeId} failed: ${result.error ?? 'unknown'}`,
                        openQuestions: [],
                    },
                );
            }
        } catch (error) {
            if (!result.ok) return result;
            throw error;
        }
        return result;
    }

    async dispatch(
        options: Record<string, unknown>,
        context: ActionRunContext,
        execution?: { flags: Record<string, string | boolean>; deps?: AgentRunDeps },
        preNormalized?: NormalizedAgentInvocation,
        fallbackState?: { reason?: string },
    ): Promise<ActionResult> {
        const invocation = preNormalized ?? normalizeAgentInvocation(options, context, execution?.flags);
        const { input, agent, role, sessionOption, mode, cwd } = invocation;
        // 0687 R3: explicit `inline` is no longer rejected on dispatch surfaces;
        // it flows to AgentService.resolveAgent which substitutes tier resolution
        // with a substitution warning (host-session inline never reaches here).
        // Declared step role (0538 R2): threaded onto the underlying `spur agent run`
        // so the resolution records the reason even when the `agent:` pin beats it.
        // B7 R3 (0894): optional stage session policy — 'reuse' | 'fresh'. An
        // invalid value fails the step here; `spur workflow validate` rejects it
        // earlier at the definition gate.
        const sessionError = validateDeclaredSessionOption(sessionOption);
        if (sessionError !== undefined) return { ok: false, error: sessionError };
        // 1736: the optional routing stage input fails closed on an unknown stage,
        // naming the accepted ones. The policy itself decides whether it is used.
        const routeStageError = validateDeclaredRouteStage(invocation.routeStage);
        if (routeStageError !== undefined) return { ok: false, error: routeStageError };
        // 1737: optional design scope — only `feature` | `task` are accepted.
        const routeScopeError = validateDeclaredRouteScope(invocation.routeScope);
        if (routeScopeError !== undefined) return { ok: false, error: routeScopeError };
        // B7 R4 (0894): the declaration source rides the action result — a reviewer
        // stage that opted into reuse explicitly is distinguishable from a default.
        const sessionDeclared = sessionOption !== undefined;
        // B7 R1 (0894): run-scoped executor pin. Precheck/start resolved every
        // declared role once into `__executor.<role>`; the per-stage path reads the
        // pin and performs no doctor/detection call.
        const roleValid = isDeclaredRoleValid(role);
        let pin = roleValid ? parseExecutorPin(context.vars[`__executor.${role}`]) : undefined;
        // B7 R6 (0895): pre-spawn pin availability read through the config loader
        // (the B6 drain invalidates the loader cache, so this sees a mid-run
        // disable). Disabled → re-resolve the role ONCE per run: the fresh pin is
        // written back for later stages and THIS stage starts fresh (design §4).
        // A second disable exhausts the role's ladder for the run — the stage
        // fails as an executor failure (ADR-118 reserves its third
        // contract-violation outcome for declared post-conditions) instead of
        // hunting executors.
        // Routed dispatches re-resolve and dispatch with the same stage request: a repair's coder
        // tier is the pin it started from, before any mid-run replacement.
        const automaticPin = pin?.auto === true;
        const compareExecutorWith = asOptionalString(options.compareExecutorWith) ?? 'implement';
        const startingTier = typeof pin?.tier === 'string' ? pin.tier : undefined;
        let repairs = 0;
        const routeFlags = (): Record<string, string> => {
            const text = (name: string): string => {
                const value = context.vars[name];
                return typeof value === 'string' ? value.trim() : '';
            };
            const out: Record<string, string> = {};
            const stage = invocation.routeStage ?? '';
            if (stage !== '') {
                out.routeStage = stage;
                if (invocation.routeScope !== undefined && invocation.routeScope !== '') {
                    out.routeScope = invocation.routeScope;
                }
                if (text('taskComplexity') !== '') out.taskComplexity = text('taskComplexity');
                // 1740: the batch id scopes the quota climb cap (its own run when unset).
                out.batchId = text('batchId') !== '' ? text('batchId') : context.runId;
                if (stage === 'repair') {
                    out.repairs = String(repairs);
                    if (startingTier !== undefined) out.coderTier = startingTier;
                }
            }
            // 1738: verification routes with every actual coder's executor and vendor so the
            // resolver can prefer another vendor and filter writers before ranking.
            const verifies = role === 'reviewer' || stage === 'verify';
            if (verifies) {
                const coders = coderIdentitiesFromVars(context.vars, `__agentRouting_${compareExecutorWith}`);
                out.writerExecutors = JSON.stringify(coders.map((coder) => coder.agent));
                out.writerVendors = JSON.stringify([
                    ...new Set(
                        coders
                            .map((coder) => coder.vendor)
                            .filter((vendor): vendor is string => typeof vendor === 'string' && vendor.length > 0),
                    ),
                ]);
            }
            if ((stage !== '' || verifies) && text('taskPriority') !== '') out.taskPriority = text('taskPriority');
            return out;
        };
        // With routing on, an automatic pin nothing can replace goes back to `auto`: the executor
        // then waits for a quota reset or asks, instead of this step failing or hiding it.
        let pinDropped = false;
        const canDropPin = async (): Promise<boolean> =>
            automaticPin &&
            (invocation.routeStage ?? '') !== '' &&
            typeof this.agentService?.routingPolicy === 'function' &&
            routingActive(await this.agentService.routingPolicy());
        let pinReresolved: ExecutorAvailability | undefined;
        let disabledPinName: string | undefined;
        if (pin !== undefined && roleValid && typeof this.agentService?.executorAvailability === 'function') {
            const availability = await this.agentService.executorAvailability(pin.name);
            if (availability?.disabled === true) {
                const availabilityNote = `owner=${availability.owner ?? 'operator'}${
                    availability.reason !== undefined ? ` reason=${availability.reason}` : ''
                }`;
                disabledPinName = pin.name;
                if (context.vars[`__executorReresolved.${role}`] === 'true') {
                    return {
                        ok: false,
                        error:
                            `agent.run: pinned executor '${pin.name}' for role '${role}' was disabled again after ` +
                            `re-resolution (${availabilityNote}); the run-scoped re-resolution ladder is exhausted ` +
                            'for this run. Restore executor availability or abort the run.',
                    };
                }
                // 1255 R1/R3: the re-resolution replaces the DISABLED executor with a fresh
                // role pick, so the requirement flag rides along — the fresh candidate must be
                // able to serve this stage (and the next-checked capability record below stays
                // the re-resolved executor's).
                const rerollCapabilityFlag = requiresCapabilitiesFlagForResolve(options.requiresCapabilities);
                const rerolled =
                    typeof this.agentService.resolveRoleFresh === 'function'
                        ? await this.agentService.resolveRoleFresh({
                              ...routeFlags(),
                              role,
                              ...(rerollCapabilityFlag !== undefined
                                  ? { requiresCapabilities: rerollCapabilityFlag }
                                  : {}),
                          })
                        : undefined;
                if (rerolled?.ok !== true && (await canDropPin())) {
                    pin = undefined;
                    pinDropped = true;
                } else if (rerolled === undefined || !rerolled.ok) {
                    const reason = rerolled !== undefined ? rerolled.message : 'no agent service for re-resolution';
                    return {
                        ok: false,
                        error:
                            `agent.run: pinned executor '${pin.name}' for role '${role}' was disabled mid-run ` +
                            `(${availabilityNote}) and role re-resolution failed: ${reason}`,
                    };
                } else {
                    const rerolledCapabilities = getAgentSessionCapability(rerolled.agent);
                    pin = {
                        name: rerolled.executor ?? rerolled.agent,
                        agent: rerolled.agent,
                        ...(rerolled.model !== undefined ? { model: rerolled.model } : {}),
                        ...(rerolled.tier !== undefined ? { tier: rerolled.tier } : {}),
                        ...(rerolledCapabilities !== undefined ? { capabilities: rerolledCapabilities } : {}),
                        ...(automaticPin ? { auto: true } : {}),
                    };
                    pinReresolved = availability;
                }
            }
        }
        // B7 R3 (0894): policy defaults by role — coder stages carry implement
        // context forward; reviewer/planner/scribe dispatch fresh so a review
        // never inherits the implementer's context (design §4, operator-confirmed).
        const sessionPolicy = sessionOption ?? (role === 'coder' ? 'reuse' : 'fresh');
        // 1739: repair-tier quality climb. With `agent.routing` active and an automatic pin,
        // later repairs take max(coder tier, repair.then); a floor above the pin re-resolves
        // upward, persists the replacement pin and starts a fresh session with the current
        // gate log and findings (already carried by the repair stage's input).
        let repairClimb: { from: string; tier: string; repairNumber: number } | undefined;
        let repairPersistedPin = false;
        if (
            invocation.routeStage === 'repair' &&
            pin !== undefined &&
            pin.auto === true &&
            roleValid &&
            typeof this.agentService?.routingPolicy === 'function' &&
            typeof this.agentService?.resolveRoleFresh === 'function'
        ) {
            const policy = await this.agentService.routingPolicy();
            if (routingActive(policy)) {
                const counters: Array<{ name: string; value: number }> = [];
                for (const name of ['gate-fix-attempt', 'review-fix-attempt']) {
                    const file = `.spur/run/${context.runId}-${name}`;
                    let raw = '';
                    try {
                        raw = (
                            await createNodeFileSystem(cwd).readFile(createNodeFileSystem(cwd).resolve(file))
                        ).trim();
                    } catch {
                        raw = '';
                    }
                    if (raw === '') {
                        counters.push({ name, value: 0 });
                        continue;
                    }
                    if (!/^\d+$/.test(raw)) {
                        return { ok: false, error: `agent.run: repair counter ${name} is malformed ('${raw}')` };
                    }
                    counters.push({ name, value: Number(raw) });
                }
                const repairNumber = counters.reduce((total, entry) => total + entry.value, 0);
                repairs = repairNumber;
                const currentTier = typeof pin.tier === 'string' ? (pin.tier as CapabilityTier) : undefined;
                if (currentTier !== undefined && repairNumber >= 1 && TIER_RANK[currentTier] !== undefined) {
                    const floor = resolveStageTier(policy, {
                        stage: 'repair',
                        coderTier: currentTier,
                        repairs: repairNumber,
                    });
                    if (TIER_RANK[floor] > TIER_RANK[currentTier]) {
                        const rerolled = await this.agentService.resolveRoleFresh({
                            ...routeFlags(),
                            role: role as string,
                            coderTier: currentTier,
                        });
                        if (rerolled?.ok) {
                            const rerolledCapabilities = getAgentSessionCapability(rerolled.agent);
                            pin = {
                                name: rerolled.executor ?? rerolled.agent,
                                agent: rerolled.agent,
                                ...(rerolled.model !== undefined ? { model: rerolled.model } : {}),
                                ...(rerolled.tier !== undefined ? { tier: rerolled.tier } : {}),
                                ...(rerolledCapabilities !== undefined ? { capabilities: rerolledCapabilities } : {}),
                                auto: true,
                            };
                            repairClimb = {
                                from: currentTier,
                                tier: rerolled.tier ?? floor,
                                repairNumber,
                            };
                            repairPersistedPin = true;
                            const repairFs = createNodeFileSystem(cwd);
                            try {
                                await repairFs.ensureDir(repairFs.resolve('.spur', 'run'));
                                await repairFs.writeFile(
                                    repairFs.resolve('.spur', 'run', `${context.runId}-repair-tier.json`),
                                    `${JSON.stringify({ repairNumber, from: currentTier, tier: rerolled.tier ?? floor, reason: 'repair-tier' })}\n`,
                                );
                            } catch {
                                // Recording is best-effort; the climb itself already holds.
                            }
                        } else {
                            pin = undefined;
                            pinDropped = true;
                        }
                    }
                }
            }
        }
        // R1 (0451): config is injected at composition root, not read from a fake cast.
        // Affinity config via this.agentConfig below.
        let dispatchAgent = pin !== undefined ? pin.name : agent;
        let model = invocation.model ?? pin?.model;

        const sessionAffinityVar = context.vars.sessionAffinity;
        const affinityDisabled =
            sessionAffinityVar === 'false' ||
            (typeof sessionAffinityVar === 'boolean' && !sessionAffinityVar) ||
            options.sessionAffinity === false ||
            this.agentConfig.sessionAffinity === false;
        const affinityOn = !affinityDisabled;

        // 0710 R1: `freshSession: true` bypasses the inherited workflow session —
        // the action never reads the role session slot or the latch, and never
        // publishes affinity vars back. Review/verify stages declare it (or the
        // role default applies — 0894 R3) so they certify a state with no
        // implementation-session contamination.
        const freshSession =
            options.freshSession === true ||
            sessionPolicy === 'fresh' ||
            pinReresolved !== undefined ||
            pinDropped ||
            repairClimb !== undefined;
        // 0710 R4/R5: declarative risk-policy inputs. `priority` comes from the
        // task frontmatter via a pipeline var; `compareExecutorWith` names the
        // node whose routing evidence the distinctness check compares against.
        const priority = asOptionalString(options.priority);

        const agentLabel = dispatchAgent ?? '<default>';
        // B8 R1: the runner's capability record drives every resume/session-dir
        // decision on this path — no agent-name conditional below. The record is
        // keyed by canonical agent (aliases resolved); a binary unknown to the
        // runner leaves `sessionCaps` undefined and keeps legacy behavior with
        // the 0406 fresh-retry fallback as the safety net.
        const affinityAgent = dispatchAgent ?? this.agentConfig.default;
        const canonicalAffinityAgent = affinityAgent !== undefined ? resolveAgentName(affinityAgent) : undefined;
        // B7 R1 (0894): the pin carries the capability record captured at precheck;
        // the live runner record is the fallback (pin.agent, then the resolved
        // selector) so a pin that predates capability capture still gates correctly.
        const pinCanonical = pin?.agent !== undefined ? resolveAgentName(pin.agent) : undefined;
        const sessionCaps =
            pin?.capabilities ??
            (pinCanonical !== undefined ? getAgentSessionCapability(pinCanonical) : undefined) ??
            (canonicalAffinityAgent !== undefined ? getAgentSessionCapability(canonicalAffinityAgent) : undefined);
        // R2: a `false` resume-by-id record means no resume flag of any kind is
        // emitted — the dispatch is fresh and the result records `session: 'fresh'`.
        let resumeSupported = sessionCaps?.supportsResumeById !== false;
        // B7 R5 (0894): a record without resume-by-id dispatches every stage fresh;
        // the notice is emitted ONCE per run (guarded by the run var), not per stage.
        const noResumeNotYetWarned = !resumeSupported && context.vars.__executorNoResumeWarned !== 'true';
        if (noResumeNotYetWarned) {
            void this.observabilityBus?.emit('workflow.executor-no-resume', {
                schemaVersion: 1,
                eventId: crypto.randomUUID(),
                sequence: 0,
                runId: context.runId,
                at: new Date().toISOString(),
                severity: 'warning',
                kind: KIND,
                node: context.stateOrNodeId,
                executor: pin?.name ?? agentLabel,
            });
        }
        // Session-dir label. Never a literal agent name as the fallback: this directory
        // names the source the history importer attributes the run's sessions to
        // (`history-service.ts` maps `.spur/run/<id>/agent-sessions/<agent>/` back to a
        // source), so a hardcoded fallback mislabelled unrelated executors' sessions as
        // that source. `default` states "no agent declared" instead of claiming one.
        const targetAgentDir = dispatchAgent ?? this.agentConfig.default ?? 'default';
        const prevAgent = freshSession ? undefined : asOptionalString(context.vars.__agentSessionAgent);

        // B7 R2 (0894): session state is role-scoped — `__session.<role>.{dir,id}`.
        // The legacy global keys remain only for the (pre-dispatch-fatal) role-less
        // path, whose behavior is unchanged.
        const sessionDirVar = roleValid ? `__session.${role}.dir` : '__agentSessionDir';
        const sessionIdVar = roleValid ? `__session.${role}.id` : '__agentSessionId';
        // 0895 P2: a cleared slot reads as '' — treat it as absent, never as a
        // resumable session of the previous executor.
        let sessionDir = freshSession ? undefined : asOptionalString(context.vars[sessionDirVar]) || undefined;
        if (affinityOn) {
            if (!sessionDir || (prevAgent && prevAgent !== targetAgentDir)) {
                // 1026 R3: session logs land in the durable per-run dir, outside scratch.
                ensureDurablePlaneIgnored(cwd); // durable writes must not shift the proof-input tree
                sessionDir = join(runSessionsDir(cwd, context.runId), targetAgentDir);
            }
        } else {
            // Without affinity, still write session logs under the durable per-run
            // sessions dir instead of the agent's cwd (project root). One-hop dir only —
            // not persisted to __agentSessionDir for subsequent hops, since affinity
            // tracking is off.
            if (!sessionDir) {
                ensureDurablePlaneIgnored(cwd);
                sessionDir = join(runSessionsDir(cwd, context.runId), targetAgentDir);
            }
        }
        if (freshSession) {
            // Per-node fresh dir: never the inherited path, never resumed (no
            // sessionId flag below), so no implementation session can be attached.
            sessionDir = join(
                cwd,
                '.spur',
                'run',
                context.runId,
                'agent-sessions',
                targetAgentDir,
                `fresh-${context.stateOrNodeId}`,
            );
        }
        const storedSessionId = freshSession ? undefined : asOptionalString(context.vars[sessionIdVar]) || undefined;

        // Session latch (Q8): auto-determine continue from vars.__agentSession
        // unless the step author set `continue` explicitly.
        let continueFlag = invocation.continueFlag;
        // Fresh actions skip the latch entirely: no inherited resume, ever.
        const latch = freshSession ? undefined : context.vars.__agentSession;
        // Track whether the latch (not an explicit step flag) set continue so
        // the dispatch loop can fall back to a fresh dispatch if the agent's
        // resume mode rejects a new prompt (task 0406 — codex incompatibility).
        // B8 R2: when the capability record declares resume-by-id false, the
        // latch never arms at all — the fresh dispatch is decided up front by
        // the record instead of after a failed resume attempt.
        const latchAutoContinued = continueFlag === undefined && latch === 'open' && resumeSupported;
        if (latchAutoContinued) {
            // R3 (0451): affinity on → resume via sessionDir/sessionId only, not bare continue.
            // Affinity off → restore Q8: latch open sets continue:true.
            if (!affinityOn) {
                continueFlag = true;
            }
            // affinityOn: leave continueFlag undefined — resume via sessionDir/sessionId only.
        }

        // B8 0898 R1: a resume-only step against a record that cannot resume by id has no
        // prompt to fall back to — name the missing capability instead of failing generically.
        if (input === undefined && continueFlag === true && !resumeSupported) {
            const gate = evaluateSessionCapabilities({ resumeById: 'enforced' }, sessionCaps, agentLabel);
            return this.contractViolation(
                context,
                agentLabel,
                'requiresCapabilities',
                gate.observed,
                `agent.run (${agentLabel}) continue without input requires resume-by-id before spawn (ADR-118): ${gate.reason}`,
                {},
            );
        }

        // Input required unless continue is effectively true on a resume-only agent.
        if (input === undefined && !continueFlag) {
            return {
                ok: false,
                error: `agent.run: input is required (use continue: true for resume-only, or provide a prompt)`,
            };
        }

        // Run-time enforcement (0538 R2): the validate verb rejects a role-less or
        // unknown-role step at the schema gate; this is the guard for any dispatch
        // that bypassed validate — fail before a subprocess spawns.
        const roleError = validateDeclaredRole(role);
        if (roleError !== undefined) return { ok: false, error: roleError };
        const validatedRole = role as string;

        // 0942/ADR-126: the opt-in fleet executor surface. Taken ONLY when the
        // run var selects it; every default path in this method is untouched.
        // On an unavailable fleet the run either falls back to the traditional
        // subprocess below (declared via `executorFallback: traditional`, reason
        // recorded) or fails explicitly with the 0937 reason `failed-agent` —
        // never a silent downgrade.
        if (invocation.surface === 'fleet') {
            const fleet = await this.executeFleetSurface(options, context, invocation, validatedRole);
            if (fleet.result !== undefined) return fleet.result;
            if (fallbackState !== undefined) fallbackState.reason = fleet.fallbackReason;
            // 1333 R3: the cold subprocess runs the MEMBER's executor, outranking the step
            // selector and the role pin — clear pre-fallback pin metadata so the old pin's
            // model/session capabilities cannot contaminate the fallback executor.
            if (fleet.fallbackExecutor !== undefined) {
                dispatchAgent = fleet.fallbackExecutor;
                if (pin !== undefined && pin.name !== fleet.fallbackExecutor) {
                    pin = undefined;
                    model = invocation.model;
                    const fbCanonical = resolveAgentName(fleet.fallbackExecutor);
                    const fbCaps = fbCanonical !== undefined ? getAgentSessionCapability(fbCanonical) : undefined;
                    resumeSupported = fbCaps?.supportsResumeById !== false;
                }
            }
        }

        // D65 1232: the host executor surface, beside the fleet branch and selected the
        // same way — by the run var, never by a flag. The work item is written and the
        // action result pauses the engine before any consumer can run.
        if (invocation.surface === 'host') {
            return await this.executeHostSurface(invocation, context);
        }

        const flags = invocation.flags;
        if (dispatchAgent !== undefined) flags.agent = dispatchAgent;
        // B7 R1 (0894): tell the service the executor was resolved at precheck so
        // its per-stage resolution skips the usability probe.
        if (pin !== undefined) flags.pinResolved = 'true';
        flags.role = validatedRole;
        Object.assign(flags, routeFlags());
        // 1740: dispatching again ends any earlier wait, so its queued wake finds no record.
        const recordFs = createNodeFileSystem(cwd);
        const waitRecordPath = recordFs.resolve(quotaWaitRecordPath(context.runId));
        if (await recordFs.exists(waitRecordPath)) await recordFs.deleteFile(waitRecordPath);
        // 1740: an automatic pick stays subject to the quota rules; an operator pin does not.
        if (automaticPin) flags.autoPin = 'true';
        if (model !== undefined) flags.model = model;
        flags.mode = mode as string;
        if (cwd !== '') flags.cwd = cwd as string;
        // B7 R7 (0895): the E6 run→session mapping and per-step cost attribution
        // join on this id — the workflow run id, not a freshly minted one.
        // E73 (1527 R1): pass `step` and `parent-run-id` so coordination_runs keys
        // per step (`<runId>:<state>`) with the workflow run as parent.
        flags['run-id'] = context.runId;
        if (invocation.surface === 'fleet' || context.vars.__memberQuestionFile !== undefined)
            flags['fleet-member'] = true;
        // 1740: the task id rides the dispatch flags so a quota climb row names its task.
        if (typeof context.vars.wbs === 'string' && context.vars.wbs !== '') flags.task = context.vars.wbs;
        if (context.stateOrNodeId !== '') {
            flags.step = context.stateOrNodeId;
            flags['parent-run-id'] = context.runId;
        }

        if (sessionDir) {
            flags.sessionDir = sessionDir;
            // B8 R2: no `--resume`/`--session-id` style flag when the record
            // declares resume-by-id false — the dir (log capture) stays, the id goes.
            if (affinityOn && storedSessionId && resumeSupported) {
                flags.sessionId = storedSessionId;
            }
        }

        const { timeoutMs } = invocation;
        const timeoutError = invocationTimeoutError(timeoutMs);
        if (timeoutError !== undefined) return { ok: false, error: timeoutError };
        if (timeoutMs !== undefined) flags.timeout = String(timeoutMs);
        // B8 R2: an explicit or latch-derived continue on a resume-incapable agent
        // is suppressed — the record decides, the stage gets a fresh dispatch.
        if (continueFlag !== undefined && resumeSupported) flags.continue = continueFlag;

        // `answerFile` implies capture: persist the agent's stdout to a file a
        // downstream shell step can read (the engine only propagates setVars, not
        // result.data, so a file is the deterministic transport for the answer —
        // e.g. the verify step writing its PASS/FAIL verdict artifact).
        const { answerFile, expectFile, escalationFile, requireDiff, requireDiffAllowCleanCheck, capture } = invocation;

        // Capability requirements (0706 R4/R8): validate the closed vocabulary at
        // the action boundary — an invalid shape fails the step before any dispatch.
        // Valid shapes serialize into flags for the service-side pre-spawn gate.
        const requiresCapabilities = parseRequiresCapabilities(options.requiresCapabilities);
        if (!requiresCapabilities.ok) {
            return { ok: false, error: `agent.run: ${requiresCapabilities.error}` };
        }

        // B8 R4: session-capability requirements compare against the runner's
        // capability record for the RESOLVED executor agent, BEFORE any subprocess
        // spawn. An unmet requirement is the ADR-118 contract-violation outcome,
        // naming the executor and the missing capability. A binary unknown to the
        // runner attests nothing — requirements fail closed (0706 R2 rule).
        if (hasSessionCapabilityRequirement(requiresCapabilities.requires)) {
            let capabilityAgent: string | undefined;
            if (pin !== undefined) {
                // B7 R1 (0894): the pin IS the precheck resolution — no per-stage call.
                capabilityAgent = pin.agent ?? pin.name;
            } else {
                try {
                    const resolveFlags: Record<string, string> = { role: role as string };
                    if (dispatchAgent !== undefined) resolveFlags.agent = dispatchAgent;
                    if (model !== undefined) resolveFlags.model = model;
                    const resolved = await this.agentService.resolve(resolveFlags);
                    if (resolved.ok) capabilityAgent = resolved.executor ?? resolved.agent;
                } catch {
                    capabilityAgent = undefined;
                }
            }
            const sessionGate = checkSessionCapabilities(requiresCapabilities.requires, capabilityAgent, agentLabel);
            if (!sessionGate.ok) {
                return this.contractViolation(
                    context,
                    agentLabel,
                    'requiresCapabilities',
                    sessionGate.observed,
                    `agent.run (${agentLabel}) requiresCapabilities unmet before spawn (ADR-118): ${sessionGate.reason}`,
                    {},
                );
            }
        }

        // 0710 R4/R5 + 1260 R3: executor-distinctness is a property of the ACTUAL attempt, not of
        // the pre-dispatch pin — the executor loop may replace the executor (escalation, disabled
        // pin re-resolution), and a pin-derived identity would then describe an executor that never
        // spawned. The policy is therefore evaluated in the executor's per-attempt
        // `beforeDispatch` hook, where the identity is the one about to run.
        const requireDistinct = requiresDistinctExecutor(priority);
        const coderIdentities = coderIdentitiesFromVars(context.vars, `__agentRouting_${compareExecutorWith}`);
        // Missing routing evidence is unrecoverable for every attempt, so it still fails before the
        // dispatch chain starts (the same legacy policy call keeps its diagnostic).
        if (requireDistinct && coderIdentities.length === 0) {
            const verdict = checkExecutorIndependence({
                priority: priority as string,
                requireDistinct,
                prior: undefined,
                current: { agent: dispatchAgent ?? agentLabel },
                priorVar: `__agentRouting_${compareExecutorWith}`,
            });
            if (!verdict.ok) return { ok: false, error: verdict.reason };
        }
        const independenceHook = async (attempt: DispatchAttemptIdentity): Promise<void> => {
            if (!requireDistinct) return;
            // 1738: every actual coder identity (retries and repairs included) is checked, not
            // only the last implement routing record.
            const verdict = checkVerifierIndependence({
                priority: priority as string,
                requireDistinct,
                coders: coderIdentities,
                // The attempt's profile identity; a bare-binary dispatch has no profile name.
                current: { agent: attempt.executor ?? attempt.agent },
                codersVar: `__coderIdentities`,
            });
            if (!verdict.ok) throw new Error(verdict.reason);
        };

        // Hard token/cost budgets (0707 R4): validated at the trust boundary.
        const budget = parseAgentBudget(options);
        if (budget.error !== undefined) {
            return { ok: false, error: budget.error };
        }
        if (Object.keys(requiresCapabilities.requires).length > 0) {
            flags.requiresCapabilities = JSON.stringify(requiresCapabilities.requires);
        }

        // R3 (task 0751) freshness, applied to the escalationFile question signal too
        // (0933 R1): a question file left by a PRIOR run must not pause this run, so the
        // target is removed before dispatch; presence after exit-0 proves THIS attempt
        // paused. On a resume re-entry the pipeline consumes the question in its onEnter
        // shell before this delete, so the delete is a no-op there.
        // R3 (task 0751): delete-before-invoke. A verifier answer file left by a PRIOR run must
        // not satisfy this run's expectFile assertion - stat/mtime comparison is racy on coarse
        // filesystem timestamps, so the target is removed before dispatch instead. Presence after
        // exit-0 is then proof THIS run produced it. A caller that legitimately needs an existing
        // file preserved needs a different action, not an expectFile. Deletion failure fails the
        // step before dispatch rather than risking a stale satisfy.
        const staleArtifacts: { kind: 'expectFile' | 'escalationFile'; path: string }[] = [];
        if (escalationFile !== undefined) staleArtifacts.push({ kind: 'escalationFile', path: escalationFile });
        if (expectFile !== undefined) staleArtifacts.push({ kind: 'expectFile', path: expectFile });
        const freshnessError = await removeStaleArtifacts(cwd, staleArtifacts, 'dispatch');
        if (freshnessError !== undefined) return { ok: false, error: freshnessError };

        // 0689: an expectFile/answerFile prompt that names a RELATIVE path lets a
        // headless executor with a scratch-rooted file tool (antigravity-cli)
        // satisfy the write somewhere the post-exit check never looks. Append the
        // resolved absolute path so every agent writes where the guard checks.
        const absoluteArtifactHint = (() => {
            const rel = expectFile ?? answerFile;
            if (rel === undefined || isAbsolute(rel)) return undefined;
            return `\n\nWrite the required artifact to this absolute path: ${join(cwd, rel)}`;
        })();
        const dispatchInput =
            input === undefined || absoluteArtifactHint === undefined ? input : `${input}${absoluteArtifactHint}`;
        // 1555 R5: a subprocess stage gets the same settled-predecessor signposts a host work item
        // carries as inputs; without them it re-derives state the run already proved.
        const predecessorHint = describePredecessors(
            await this.settledPredecessors(
                createNodeFileSystem(cwd),
                context.runId,
                context.stateOrNodeId,
                context.actionId,
            ),
        );
        const briefedInput = predecessorHint === '' ? dispatchInput : `${dispatchInput ?? ''}${predecessorHint}`;

        // Always dispatch via runTraced: forces non-interactive pipe-no-TTY
        // output (H83 R5 / task 0295+0448) so onOutput streams live without a
        // child TTY, and returns the resolved invocation for the run trace
        // (R1). Capture still only controls whether stdout is surfaced as
        // `data.answer` (answerFile / expectFile path).
        // Child-agent lifecycle is fanned out to the observability bus as the
        // `workflow.agent` event; the consolidated run-log sink (feature D2) is a
        // subscriber on that bus, so the agent's stdout/stderr reach the log without
        // a per-step file sink here.
        const observer: AgentExecutionObserver | undefined =
            this.observabilityBus === undefined
                ? undefined
                : (event) => {
                      if (event.kind === 'dropped') droppedChunks += event.chunks;
                      void this.observabilityBus?.emit('workflow.agent', event);
                  };
        const actionId = context.actionId ?? `${context.runId}:${context.stateOrNodeId}`;
        const steeringPolicy = parseSteeringPolicy(options);
        let resumeRetried = false;
        let steeringNote: string | undefined;
        // 0708 R3: reason captured when the steering boundary's timeout default
        // resolved fail-closed (retry-exhausted) instead of continue.
        let steeringFailClosed: string | undefined;
        // 0708 R1: bounded-relay drop telemetry observed during the dispatch.
        let droppedChunks = 0;
        let traced: AgentRunTracedResult;
        const diffBaseline =
            requireDiff === true ? await createGitWorkingTreeSnapshot(cwd, this.agentConfig.excludeGlobs) : undefined;
        try {
            // Outer loop: resume-mode fallback (task 0406). If the session latch
            // auto-set continue and the agent's resume mode rejects a new prompt
            // (exitCode 2 = shim threw before process launch), retry once as a
            // fresh dispatch. Agent-agnostic — works for codex and any agent with
            // the same limitation. The sentinel `__agentSession: 'no-resume'`
            // written on success prevents future steps from repeating the cycle.
            for (;;) {
                steeringNote = undefined;
                let steeringSignal = this.steeringController?.begin(context.runId, actionId, steeringPolicy);
                try {
                    while (true) {
                        const signal =
                            context.signal !== undefined && steeringSignal !== undefined
                                ? AbortSignal.any([context.signal, steeringSignal])
                                : (context.signal ?? steeringSignal);
                        try {
                            traced = await this.agentService.runTraced(briefedInput, flags, execution?.deps, {
                                beforeDispatch: independenceHook,
                                // Task 1275: the per-drain warm-turn dispatcher the keyed drain built
                                // rides the deps bag; the executor branches on it at its dispatch point.
                                ...(execution?.deps?.dispatchTurn !== undefined
                                    ? { dispatchTurn: execution.deps.dispatchTurn }
                                    : {}),
                                correlation: {
                                    runId: context.runId,
                                    executionId: crypto.randomUUID(),
                                    actionId,
                                },
                                ...(observer !== undefined ? { observer } : {}),
                                heartbeatMs: AGENT_RUN_PROGRESS_INTERVAL_MS,
                                ...(signal !== undefined ? { signal } : {}),
                            });
                        } catch (error) {
                            // 1260 R3: a policy refusal raised at the dispatch boundary (or an executor
                            // surface failure) is a failed action, not an unhandled exception. The real
                            // executor catches its own hook refusals pre-spawn; this keeps every surface
                            // (including injected services) fail-closed with a named reason.
                            return {
                                ok: false,
                                error: `agent.run: ${error instanceof Error ? error.message : String(error)}`,
                            };
                        }
                        if (this.steeringController === undefined) break;
                        const decision = await this.steeringController.boundary(traced.exitCode === 0);
                        if (decision.reason?.includes('retry-exhausted')) {
                            steeringFailClosed = decision.reason;
                        }
                        if (decision.operation === 'retry') {
                            steeringSignal = this.steeringController.nextAttempt();
                            continue;
                        }
                        if (decision.operation === 'note') steeringNote = decision.note;
                        if (decision.operation === 'abort' && traced.exitCode === 0) {
                            traced = {
                                ...traced,
                                exitCode: 3,
                                signal: 'STEERING_ABORT',
                                message: 'aborted at steering boundary',
                            };
                        }
                        break;
                    }
                } finally {
                    this.steeringController?.complete();
                }

                // Resume-mode fallback: exitCode 2 signals a dispatch error (shim
                // threw before process launch), not an agent failure or timeout.
                if (!resumeRetried && latchAutoContinued && traced.exitCode === 2) {
                    resumeRetried = true;
                    delete flags.continue;
                    continue;
                }
                break;
            }
            const { exitCode, stdout: answer } = traced;
            const ok = exitCode === 0;
            const invocation = traced.invocation;

            // 1740 R6: a confirmed quota exhaustion that must wait pauses this step. The wait
            // record and its delayed wake are persisted before the pause returns; re-entry on
            // `workflow continue` re-dispatches the same stage against refreshed availability.
            if (traced.quotaWait !== undefined) {
                const wait = traced.quotaWait;
                const waitFs = createNodeFileSystem(cwd);
                const waitRecord = {
                    runId: context.runId,
                    state: context.stateOrNodeId,
                    until: wait.until,
                    reason: wait.reason,
                    stage: wait.stage,
                };
                await waitFs.ensureDir(waitFs.resolve('.spur', 'run'));
                await waitFs.writeFile(
                    waitFs.resolve(quotaWaitRecordPath(context.runId)),
                    `${JSON.stringify(waitRecord)}\n`,
                );
                if (this.getDb !== undefined) {
                    const queue = await createJobQueue<QuotaWaitPayload>(await this.getDb());
                    const delay = Math.max(0, new Date(wait.until).getTime() - Date.now());
                    await queue.enqueue(
                        QUOTA_WAIT_JOB,
                        { ...waitRecord, workdir: waitFs.resolve('.') } satisfies QuotaWaitPayload,
                        {
                            delay,
                        },
                    );
                }
                return {
                    ok: true,
                    pause: true,
                    data: {
                        quotaWait: waitRecord,
                        resumeCommand: `spur workflow continue ${context.runId}`,
                    },
                };
            }

            // 0707 R3/R5/R6: normalized usage + hard-budget evaluation at the
            // post-dispatch safe boundary. Wall-clock (timeoutMs) stays the only
            // mid-run control; token/cost caps are enforced after the dispatch
            // returns. Only actions that DECLARE a budget can fail here — legacy
            // actions keep today's semantics and report usage honestly.
            const usage: NormalizedAgentUsage =
                traced.usage ?? unavailableAgentUsage('dispatch result carried no usage');
            // 1306: every declared post-condition row (ADR-118) reports the SAME dispatch
            // evidence — only the violated contract differs. One builder and one filesystem
            // handle for the whole post-exit chain, so a new contract cannot drift.
            const postConditionData = (): Record<string, unknown> =>
                buildResultData(exitCode, agentLabel, capture, answer, invocation, usage);
            const artifactFs = createNodeFileSystem(cwd);
            let budgetFailure: string | undefined;
            if (ok && budget.budget !== undefined) {
                const evaluation = evaluateAgentBudget(usage, budget.budget);
                if (evaluation.verdict !== 'within') {
                    budgetFailure =
                        evaluation.verdict === 'over'
                            ? `agent.run '${context.stateOrNodeId}' (${agentLabel}) exceeded its declared hard budget: ${evaluation.violations.join('; ')}`
                            : `agent.run '${context.stateOrNodeId}' (${agentLabel}) budget-unverifiable (fail-closed): ${evaluation.reason}`;
                    const budgetEvent: WorkflowAgentBudgetEvent = {
                        schemaVersion: 1,
                        eventId: crypto.randomUUID(),
                        runId: context.runId,
                        at: new Date().toISOString(),
                        severity: 'warning',
                        node: context.stateOrNodeId,
                        kind: KIND,
                        agent: agentLabel,
                        verdict: evaluation.verdict,
                        budget: { ...budget.budget },
                        violations: evaluation.verdict === 'over' ? evaluation.violations : [evaluation.reason],
                    };
                    void this.observabilityBus?.emit('workflow.agent.budget', budgetEvent);
                }
            }
            // 0708 R1/R2/R5: closed-catalog trip-wire evaluation at the
            // post-dispatch safe boundary — runs on EVERY dispatch outcome.
            // Signals read ONLY already-normalized outcomes — the budget
            // verdict, the steering settle reason, the attestation denial
            // marker, the bounded relay's drop telemetry — no duplicated
            // state (R5). A fired wire emits the canonical bounded event
            // (R4); fail policies return through the existing action-failure
            // shape so the state machine follows its declared route (R3),
            // preserving the partial-work artifact and naming the exact
            // next decision (R7).
            const tripSignals: TripWireSignal[] = [];
            if (budgetFailure !== undefined) {
                tripSignals.push({
                    policy: 'hard-budget',
                    observed: budgetFailure,
                    ...(budget.budget !== undefined ? { threshold: JSON.stringify(budget.budget) } : {}),
                    evidenceRef: 'workflow.agent.budget',
                });
            }
            if (steeringFailClosed !== undefined) {
                tripSignals.push({
                    policy: 'retry-exhausted',
                    observed: steeringFailClosed,
                    threshold: 'steering retry maxAttempts',
                    evidenceRef: 'workflow.steering',
                });
            }
            const capabilityDenied =
                traced.exitCode === 2 &&
                traced.message !== undefined &&
                traced.message.startsWith(CAPABILITY_BLOCK_PREFIX);
            if (capabilityDenied) {
                tripSignals.push({
                    policy: 'capability-denied',
                    observed: traced.message ?? 'capability attestation denied dispatch',
                    threshold: 'requiresCapabilities',
                });
            }
            if (droppedChunks > 0) {
                tripSignals.push({
                    policy: 'output-drop',
                    observed: `${droppedChunks} output chunk(s) dropped by the bounded relay`,
                    evidenceRef: 'workflow.agent dropped telemetry',
                });
            }
            const tripwire = evaluateTripWires(tripSignals);
            if (tripwire.fired) {
                const tripwireEvent: WorkflowTripwireFiredEvent = {
                    schemaVersion: 1,
                    eventId: crypto.randomUUID(),
                    runId: context.runId,
                    at: new Date().toISOString(),
                    severity: 'warning',
                    node: context.stateOrNodeId,
                    kind: KIND,
                    policy: {
                        id: tripwire.policy?.id ?? 'unknown',
                        version: tripwire.policy?.version ?? 0,
                    },
                    response: tripwire.policy?.response ?? 'fail',
                    observed: tripwire.observed ?? '',
                    ...(tripwire.threshold !== undefined ? { threshold: tripwire.threshold } : {}),
                    actionId,
                    ...(String(context.vars.wbs ?? '') !== '' ? { task: String(context.vars.wbs) } : {}),
                    evidenceRefs: tripwire.evidenceRef !== undefined ? [tripwire.evidenceRef] : [],
                    nextDecision: tripwire.policy?.nextDecision ?? 'operator review of the failed boundary is required',
                };
                void this.observabilityBus?.emit('workflow.tripwire.fired', tripwireEvent);
                const stop = tripwire.policy === undefined || tripwire.policy.response === 'fail';
                // capability-denied keeps the richer pre-dispatch failure
                // handling below (permission hints, exit-code mapping) — its
                // dispatch never started, so there is no partial work to
                // preserve and the existing path already fails closed.
                if (stop && !capabilityDenied) {
                    if (traced.exitCode !== 2) {
                        // Preserve partial work for operator inspection (R7);
                        // validation failures (exit 2) never reached a subprocess.
                        await writePartialWorkArtifact(context, agentLabel, model, traced, cwd, sessionDir);
                    }
                    return {
                        ok: false,
                        data: postConditionData(),
                        error: `${tripwire.reason}. Next decision required: ${tripwire.policy?.nextDecision ?? 'operator review required'}`,
                    };
                }
            }

            if (capture && answerFile !== undefined) {
                const target = resolveUnder(cwd, answerFile);
                await artifactFs.ensureDir(dirname(target));
                await artifactFs.writeFile(target, answer);
            }

            // ADR-118: a declared answerFile is a post-condition — a clean exit
            // that produced no captured answer violates it. The empty file would
            // leave a downstream consumer nothing to derive a verdict from.
            if (ok && answerFile !== undefined && answer.trim() === '') {
                return this.contractViolation(
                    context,
                    agentLabel,
                    'answerFile',
                    'empty',
                    `agent.run (${agentLabel}) exited 0 but produced an empty answer for answerFile: ${answerFile}`,
                    postConditionData(),
                );
            }

            // 0933 R26: escalation contract detection. After exit-0, a non-empty
            // escalationFile means the agent paused the step on an operator
            // question instead of finishing. The step succeeds with
            // `data.escalated = true`; expectFile and requireDiff (incl. the 0487
            // scope guard) are skipped for THAT attempt only. Absent/empty file →
            // normal completion, post-exit chain unchanged below.
            let escalated = false;
            if (ok && escalationFile !== undefined) {
                const stat = await artifactFs.stat(resolveUnder(cwd, escalationFile));
                escalated = stat !== null && stat.size > 0;
            }

            // R6-S2a: verify expected side-effect artifact exists after exit-0.
            if (ok && !escalated && expectFile !== undefined) {
                const target = resolveUnder(cwd, expectFile);
                if (!(await artifactFs.exists(target))) {
                    await writePartialWorkArtifact(
                        context,
                        agentLabel,
                        model,
                        traced,
                        cwd,
                        sessionDir,
                        this.agentConfig.secretValues,
                    );
                    const partialWorkPath = `.spur/run/${context.runId}-${context.stateOrNodeId}-partial.md`;
                    return this.contractViolation(
                        context,
                        agentLabel,
                        'expectFile',
                        'missing',
                        `agent.run (${agentLabel}) exited 0 but expected file is absent: ${expectFile}; executor contract failure preserved at ${partialWorkPath}`,
                        buildResultData(
                            exitCode,
                            agentLabel,
                            capture,
                            tail(
                                redactAndBound(answer, this.agentConfig.secretValues ?? [], Number.MAX_SAFE_INTEGER),
                                4096,
                            ),
                            invocation,
                            usage,
                            traced.stdout,
                            traced.stderr ?? undefined,
                            this.agentConfig.secretValues,
                        ),
                    );
                }
                // ADR-118: `expectFile empty` is a distinct miss from `missing` —
                // the agent produced the file but left it with no content, which
                // needs a different repair than a file it never wrote at all.
                const expectStat = await artifactFs.stat(target);
                if (expectStat !== null && expectStat.size === 0) {
                    return this.contractViolation(
                        context,
                        agentLabel,
                        'expectFile',
                        'empty',
                        `agent.run (${agentLabel}) exited 0 but the expected file is empty: ${expectFile}`,
                        postConditionData(),
                    );
                }
            }

            const stepLabel = context.stateOrNodeId;

            // R3 (task 0424): empty-implement no-op guard. After exit-0, fail the
            // step when the agent produced no non-corpus working-tree changes — a
            // silent no-op must not drift into test/review where it is caught only
            // after a full pipeline pass. Mirrors expectFile's post-exit check, but
            // over `git status --porcelain` (covers untracked new files too, which
            // `git diff` misses) with the corpus dirs excluded (the pipeline itself
            // writes docs/tasks3|docs/features). Tree-level approximation: a
            // pre-existing dirty tree reads as non-empty — safe direction, a false
            // pass would silently certify an empty implement.
            if (ok && !escalated && requireDiff === true) {
                const changed =
                    diffBaseline === undefined
                        ? await gitNonCorpusChangedFiles(cwd, this.agentConfig.excludeGlobs)
                        : await gitChangesSinceSnapshot(cwd, diffBaseline, this.agentConfig.excludeGlobs);
                if (changed.length === 0) {
                    // Verification-only re-run admission (task 0976): an empty
                    // implement is legitimate when the task's declared solution
                    // state is already clean — a passing `spur task check` proves
                    // the corpus is complete and anchored, so this run certifies
                    // rather than implements.
                    if (requireDiffAllowCleanCheck === true) {
                        const admission = await taskCheckClean(
                            cwd,
                            String(context.vars.wbs ?? ''),
                            String(context.vars.spurBin ?? 'spur'),
                        );
                        if (admission.ok) {
                            // Admitted: fall through to normal step completion.
                        } else {
                            return this.contractViolation(
                                context,
                                agentLabel,
                                'requireDiff',
                                'empty',
                                `agent.run '${stepLabel}' (${agentLabel}) exited 0 but produced zero non-corpus file changes, and the verification-only admission failed — ${admission.detail}. Fix the task corpus (task check must pass) or make a real change.`,
                                postConditionData(),
                            );
                        }
                    } else {
                        return this.contractViolation(
                            context,
                            agentLabel,
                            'requireDiff',
                            'empty',
                            `agent.run '${stepLabel}' (${agentLabel}) exited 0 but produced zero non-corpus file changes — empty implement (no-op). The implement agent must change at least one file outside the configured task/feature folders; fix the implement input and re-run the pipeline.`,
                            postConditionData(),
                        );
                    }
                }
                // R1 (task 0487): diff-scope guard. An implement step that wandered
                // into a *sibling* task's surfaces is the 0486 failure mode — two
                // separate executors each pulled freshly-committed-but-still-`todo`
                // 0485 work into 0486's diff, costing three reverts and a full run.
                // The empty-implement gate above cannot see it: the diff is non-empty,
                // just partly someone else's. Reject on the way out, naming the file.
                const wbs = String(context.vars.wbs ?? '');
                const guardOff = String(context.vars.implementScopeGuard ?? '') === 'off';
                const scope = guardOff ? { rogue: [], allowed: [] } : await findOutOfScopeChanges(cwd, wbs, changed);
                if (scope.rogue.length > 0) {
                    const allowNote =
                        scope.allowed.length > 0
                            ? ` Always allowed here (workflows.implementScopeAllowlist): ${scope.allowed.join(', ')}.`
                            : '';
                    return this.contractViolation(
                        context,
                        agentLabel,
                        'requireDiff',
                        `out-of-scope: ${scope.rogue.join(', ')}`,
                        `agent.run '${stepLabel}' (${agentLabel}) changed files outside task ${wbs}'s declared surfaces: ${scope.rogue.join(', ')}. Implement only the target WBS; revert the out-of-scope changes (or name those paths in the task body).${allowNote} Set the run var implementScopeGuard: "off" to bypass.`,
                        postConditionData(),
                    );
                }
            }

            if (!ok) {
                await writePartialWorkArtifact(
                    context,
                    agentLabel,
                    model,
                    traced,
                    cwd,
                    sessionDir,
                    this.agentConfig.secretValues,
                );
            }

            // Actionable failure message (R4 / task 0295): identify the workflow
            // step and configured timeout, then distinguish signal termination from
            // dispatch failure and a plain non-zero exit.
            // R2 (task 0424): subprocess failures name the partial-work artifact
            // path and the resume action — a timed-out implement must not be a dead
            // end that leaves the partial tree undiscoverable.
            // The timed-out-implement runbook framing only fits a signal termination; a plain
            // non-zero exit (executor startup / permission / auth failure) is not a resumable
            // partial implement, and naming that runbook sent the 2026-08-26 dogfood chasing a
            // timeout that never happened.
            const partialWorkPath = `.spur/run/${context.runId}-${stepLabel}-partial.md`;
            const partialWorkHint = `partial work (if any) preserved at ${partialWorkPath}; resume from that tree per the timed-out-implement runbook (plugins/sp/skills/spur-dev/references/execution-workflow.md)`;
            const exitWorkHint = `partial work (if any) preserved at ${partialWorkPath}; the executor exited on its own, so inspect that tree and the executor's stderr before retrying (plugins/sp/skills/spur-dev/references/execution-workflow.md)`;
            // 0687 R9: an OS permission denial is the whole story — name it verbatim rather
            // than leaving the operator with a bare exit code and a runbook that does not
            // apply. The classifier suppresses escalation for the same evidence.
            const permissionEvidence = permissionFailureEvidence(`${traced.stderr ?? ''}\n${traced.stdout ?? ''}`);
            const error = ok
                ? undefined
                : traced.signal !== undefined
                  ? timeoutMs !== undefined
                      ? `agent.run '${stepLabel}' (${agentLabel}) terminated by signal ${traced.signal} (configured timeout: ${timeoutMs}ms; timeout or cancellation); ${partialWorkHint}`
                      : `agent.run '${stepLabel}' (${agentLabel}) was cancelled by signal ${traced.signal}; ${partialWorkHint}`
                  : traced.message !== undefined
                    ? `agent.run '${stepLabel}' (${agentLabel}) dispatch failed: ${traced.message}`
                    : permissionEvidence !== undefined
                      ? `agent.run '${stepLabel}' (${agentLabel}) exited with code ${exitCode}: the executor was denied an OS permission — ${permissionEvidence}. This is an environment constraint, not a model or quota failure; grant the executor its state directory and any local socket bind it needs, then retry`
                      : `agent.run '${stepLabel}' (${agentLabel}) exited with code ${exitCode}; ${exitWorkHint}`;

            // R2 (0451): key __agentSessionAgent off the resolved invocation.agent
            const resolvedAgent = invocation?.agent ?? targetAgentDir;
            let resolvedSessionDir = sessionDir;
            if (ok && affinityOn && resolvedAgent !== targetAgentDir && !context.vars[sessionDirVar]) {
                ensureDurablePlaneIgnored(cwd);
                resolvedSessionDir = join(runSessionsDir(cwd, context.runId), resolvedAgent);
            }

            let discoveredSessionId = storedSessionId;
            // B8 R2: no session discovery on a resume-incapable agent — the id
            // would never be consumed (no resume flag is ever emitted for it).
            if (ok && affinityOn && resolvedSessionDir && !discoveredSessionId && resumeSupported) {
                discoveredSessionId = await discoverSessionId(resolvedSessionDir);
            }

            if (ok && affinityOn && resolvedSessionDir) {
                try {
                    const sidecarPath = join(cwd, '.spur', 'run', `${context.runId}-agent-session.json`);
                    const fs = createNodeFileSystem(cwd);
                    await fs.ensureDir(dirname(sidecarPath));
                    await fs.writeFile(
                        sidecarPath,
                        JSON.stringify(
                            {
                                agent: resolvedAgent,
                                sessionId: discoveredSessionId ?? null,
                                sessionDir: resolvedSessionDir,
                                openedAt: new Date().toISOString(),
                            },
                            null,
                            2,
                        ),
                    );
                } catch {
                    // R9 (0452): best-effort sidecar write — never overrides agent ok/error.
                    // No workflow.debug bus event; failure is informational only.
                }
            }

            const resultData = buildResultData(
                exitCode,
                agentLabel,
                capture,
                answer,
                invocation,
                usage,
                // 0485 R6: carry stream tails on failure records only.
                ok ? undefined : traced.stdout,
                ok ? undefined : (traced.stderr ?? undefined),
                this.agentConfig.secretValues,
            );
            // B8 R2 + B7 R2/R3/R4 (0894): the result records the session outcome
            // (`reused` when the role slot actually resumed, `fresh` otherwise) and
            // whether the policy was declared on the step or applied by role default.
            const resumedDispatch =
                ok && affinityOn && !freshSession && resumeSupported && storedSessionId !== undefined;
            // 1306: the terminating signal rides the failure row so shared finalization can
            // classify a timeout/cancellation from the row itself, without a second stream read.
            if (!ok && traced.signal !== undefined) resultData.signal = traced.signal;
            // 1323 AC3: adaptive-ladder decisions (breaker trips/skips, timeout-exhausted
            // failovers, escalations) and the derived timeout budget (carried on the traced
            // invocation) persist with the action row so the run trace can audit them.
            if (traced.ladder !== undefined && traced.ladder.length > 0) resultData.ladder = traced.ladder;
            resultData.session = resumedDispatch ? ('reused' as const) : ('fresh' as const);
            resultData.sessionSource = sessionDeclared ? ('declared' as const) : ('default' as const);
            // 0933 R26: surface the escalation on the result record — the pipeline
            // escalate state keys off the file, but traces/progress read data.
            if (escalated) {
                resultData.escalated = true;
                resultData.escalationFile = escalationFile;
            }
            // B7 R1 (0894): record the actually dispatched model (pin or step override).
            if (model !== undefined) resultData.model = model;
            // 0942 R3 / 1306: the `fallbackReason` stamp lives in shared finalization — one
            // place for every row, success or early contract violation.
            // B7 R6/R7 (0895): trace columns — the dispatched executor, the session
            // the stage is associated with (accepted resume id, else the discovered
            // id), and the pin re-resolution outcome with its owner/reason.
            const actualExecutor = invocation?.executor ?? dispatchAgent;
            resultData.executor = actualExecutor;
            // 1741 R1: routed stage, floor, tier used, vendor, account and reason ride the row.
            Object.assign(resultData, await this.routingSummary(flags, pin, actualExecutor ?? '', invocation));
            const tracedSessionId = resumedDispatch ? storedSessionId : discoveredSessionId;
            if (tracedSessionId !== undefined) resultData.sessionId = tracedSessionId;
            if (pinReresolved !== undefined) {
                resultData.pinReresolved = true;
                if (disabledPinName !== undefined) resultData.pinReresolvedFrom = disabledPinName;
                if (pinReresolved.owner !== undefined) resultData.pinReresolvedOwner = pinReresolved.owner;
                if (pinReresolved.reason !== undefined) resultData.pinReresolvedReason = pinReresolved.reason;
            }
            // 1738: the actual executor's review vendor (explicit or inferred); undefined when
            // the roster cannot name it.
            const actualExecutorVendor =
                typeof this.agentService?.executorVendorOf === 'function'
                    ? await this.agentService.executorVendorOf(invocation?.executor ?? resolvedAgent)
                    : undefined;
            // B7 R6 (0895): the re-resolve writeback — fresh pin, the
            // once-per-run marker, and the ABANDONED session slot of the
            // previous executor (a later reuse stage must not pair the
            // re-resolved executor with the old session id; '' reads as
            // absent). Persisted even on stage failure: the ladder spend is a
            // run-level fact, not a success reward — re-running it would
            // re-pay a doctor walk and could re-resolve a second time.
            const reresolvedVars: Record<string, string> | undefined =
                pinReresolved !== undefined && roleValid
                    ? {
                          [`__executor.${role}`]: JSON.stringify(pin),
                          [`__executorReresolved.${role}`]: 'true',
                          [sessionDirVar]: '',
                          [sessionIdVar]: '',
                      }
                    : repairPersistedPin && roleValid
                      ? {
                            [`__executor.${role}`]: JSON.stringify(pin),
                            ...(repairClimb !== undefined
                                ? {
                                      __repairTier: JSON.stringify({
                                          repairNumber: repairClimb.repairNumber,
                                          from: repairClimb.from,
                                          tier: repairClimb.tier,
                                          reason: 'repair-tier',
                                      }),
                                  }
                                : {}),
                        }
                      : undefined;
            return {
                ok,
                data: resultData,
                error,
                // Latch: mark the session open after the first successful agent.run so later
                // steps auto-continue (Q8). When we fell back to a fresh dispatch because
                // the agent's resume mode rejected continue (task 0406), write 'no-resume'
                // so subsequent steps skip the latch and avoid repeating the wasted dispatch.
                // B8 R2: the record declaring resume-by-id false writes 'no-resume' up front —
                // downstream steps skip the latch without a failed resume attempt.
                // 0710: fresh-session actions publish ONLY routing evidence — never their
                // own session identity — so a review/verify hop cannot leak its session into
                // a subsequent implement/test-fix resume.
                setVars: ok
                    ? {
                          ...(freshSession
                              ? {}
                              : {
                                    __agentSession:
                                        resumeRetried || !resumeSupported ? ('no-resume' as const) : ('open' as const),
                                    ...(affinityOn && resolvedSessionDir
                                        ? { [sessionDirVar]: resolvedSessionDir }
                                        : {}),
                                    ...(affinityOn && resumeSupported && (discoveredSessionId || storedSessionId)
                                        ? { [sessionIdVar]: discoveredSessionId || storedSessionId }
                                        : {}),
                                    ...(affinityOn ? { __agentSessionAgent: resolvedAgent } : {}),
                                }),
                          // B7 R5 (0894): the one-per-run no-resume notice latches here so
                          // later stages of the same run stay silent.
                          ...(noResumeNotYetWarned ? { __executorNoResumeWarned: 'true' } : {}),
                          // B7 R6 (0895): the re-resolve writeback (pin, marker,
                          // abandoned slot clear) lives in `reresolvedVars` and is
                          // shared by the success and failure outcomes.
                          ...(reresolvedVars ?? {}),
                          // 0710 R3: bounded routing evidence for later independence checks.
                          // 1738: include the vendor and accumulate every coder identity of the run
                          // (actual attempts across retries, repairs and resume).
                          ...(() => {
                              const actualVendor = actualExecutorVendor;
                              const identity: AgentRoutingIdentity = {
                                  agent: invocation?.executor ?? resolvedAgent,
                                  ...((invocation?.model ?? model) !== undefined
                                      ? { model: invocation?.model ?? model }
                                      : {}),
                                  ...(actualVendor !== undefined ? { vendor: actualVendor } : {}),
                              };
                              return {
                                  [`__agentRouting_${context.stateOrNodeId}`]: JSON.stringify(identity),
                                  ...(validatedRole === 'coder'
                                      ? {
                                            __coderIdentities: JSON.stringify(
                                                mergeCoderIdentity(context.vars.__coderIdentities, identity),
                                            ),
                                        }
                                      : {}),
                              };
                          })(),
                          ...(steeringNote !== undefined ? { __steeringNote: steeringNote } : {}),
                      }
                    : (reresolvedVars ?? undefined),
            };
        } finally {
            if (diffBaseline !== undefined) await deleteSnapshotIndex(diffBaseline);
        }
    }
}

/** 1738: parse a persisted array of identity objects (or JSON strings) — malformed entries drop. */
function parseIdentityList(raw: unknown): AgentRoutingIdentity[] {
    if (typeof raw !== 'string' || raw === '') return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: AgentRoutingIdentity[] = [];
        for (const entry of parsed) {
            const id =
                typeof entry === 'string'
                    ? parseAgentRoutingIdentity(entry)
                    : parseAgentRoutingIdentity(JSON.stringify(entry));
            if (id !== undefined) out.push(id);
        }
        return out;
    } catch {
        return [];
    }
}

/** 1738: every actual coder identity of the run; falls back to the legacy single implement record. */
function coderIdentitiesFromVars(
    vars: Record<string, unknown> | undefined,
    fallbackVar: string,
): AgentRoutingIdentity[] {
    const list = parseIdentityList(vars?.__coderIdentities);
    if (list.length > 0) return list;
    const legacy = parseAgentRoutingIdentity(vars?.[fallbackVar]);
    return legacy === undefined ? [] : [legacy];
}

/** 1738: append an actual coder identity once (deduped by executor name) across retries and resume. */
function mergeCoderIdentity(existingRaw: unknown, identity: AgentRoutingIdentity): AgentRoutingIdentity[] {
    const list = parseIdentityList(existingRaw);
    if (!list.some((coder) => coder.agent === identity.agent)) list.push(identity);
    return list;
}

async function discoverSessionId(sessionDir: string): Promise<string | undefined> {
    try {
        const fs = createNodeFileSystem();
        if (!(await fs.exists(sessionDir))) return undefined;
        const entries = await fs.readDir(sessionDir);
        if (entries.length === 0) return undefined;
        // R5 (0451): prefer only *.json files when selecting newest — non-json files
        // (log, tmp, etc.) should not win by mtime. Newest-json heuristic: when
        // multiple session files exist, the newest by mtime wins. This is a best-effort
        // heuristic; a future agent-native session discovery API would replace it.
        const jsonEntries = entries.filter((e) => e.toLowerCase().endsWith('.json'));
        if (jsonEntries.length === 0) return undefined;
        let newestFile: string | undefined;
        let newestMtime = 0;
        for (const entry of jsonEntries) {
            const fullPath = join(sessionDir, entry);
            const st = await fs.stat(fullPath);
            if (st?.isFile() && st.mtimeMs > newestMtime) {
                newestMtime = st.mtimeMs;
                newestFile = entry;
            }
        }
        if (!newestFile) return undefined;
        return newestFile.replace(/\.json$/i, '');
    } catch {
        return undefined;
    }
}

/**
 * Build the `ActionResult.data` payload. Always includes `exitCode`, `agent`,
 * and (when available) the resolved `invocation` for the run trace (R1 / task
 * 0295). Includes `answer` only when the caller asked for capture, to keep
 * non-capture results lean.
 */
function buildResultData(
    exitCode: number,
    agentLabel: string,
    capture: boolean,
    answer: string,
    invocation: AgentRunInvocation | undefined,
    usage: NormalizedAgentUsage,
    stdout?: string,
    stderr?: string,
    secretValues: readonly string[] = [],
): Record<string, unknown> {
    const data: Record<string, unknown> = { exitCode, agent: agentLabel, usage };
    if (capture) {
        // On success, `answer` is the explicit capture contract. On failure it
        // becomes persisted diagnostic output, so apply the same redaction and
        // total bound as the tails; otherwise raw stdout would bypass R6 through
        // `data.answer` whenever capture/answerFile is enabled.
        data.answer =
            exitCode === 0 ? answer : tail(redactAndBound(answer, secretValues, Number.MAX_SAFE_INTEGER), 4096);
    }
    if (invocation !== undefined) data.invocation = invocation;
    // 0485 R6: persist the last ≤4 KB of each stream on FAILURE records so an
    // exhaustion post-mortem can confirm what the provider actually emitted.
    // Omitted on success and when a stream is empty (lean records).
    if (stdout !== undefined && stdout.length > 0) {
        data.stdoutTail = tail(redactAndBound(stdout, secretValues, Number.MAX_SAFE_INTEGER), 4096);
    }
    if (stderr !== undefined && stderr.length > 0) {
        data.stderrTail = tail(redactAndBound(stderr, secretValues, Number.MAX_SAFE_INTEGER), 4096);
    }
    return data;
}

/**
 * 1255 R3: serialize this action's capability requirements into the `requiresCapabilities`
 * resolve flag. The resolver's role walk reads the same flag the pre-spawn guard does, so a
 * fresh role re-resolution (disabled pin) filters candidates by capability too. An invalid
 * shape serializes to `undefined` here — the fail-closed validation stays at the pre-spawn
 * boundary (`parseRequiresCapabilities` at the flag-building step), never duplicated leniently.
 */
function requiresCapabilitiesFlagForResolve(raw: unknown): string | undefined {
    const parsed = parseRequiresCapabilities(raw);
    if (!parsed.ok || Object.keys(parsed.requires).length === 0) return undefined;
    return JSON.stringify(parsed.requires);
}

function asOptionalString(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    return String(value);
}

/** Parse option shape once without moving admission checks or effects across a surface boundary. */
function normalizeAgentInvocation(
    options: Record<string, unknown>,
    context: ActionRunContext,
    flags: Record<string, string | boolean> | undefined,
): NormalizedAgentInvocation {
    const answerFile = asOptionalString(options.answerFile);
    const surface: ExecutorDispatchSurface =
        context.vars.executor === 'fleet' ? 'fleet' : selectsHostExecutor(context.vars) ? 'host' : 'subprocess';
    return {
        input: asOptionalString(options.input),
        agent: asOptionalString(options.agent),
        role: asOptionalString(options.role),
        sessionOption: asOptionalString(options.session),
        model: asOptionalString(options.model),
        mode: asOptionalString(options.mode) ?? 'text',
        cwd: asOptionalString(options.cwd) ?? context.workdir ?? '.',
        continueFlag: asOptionalBoolean(options.continue),
        timeoutMs: asOptionalNumber(options.timeoutMs),
        answerFile,
        expectFile: asOptionalString(options.expectFile),
        expectFiles: declaredExpectFiles(options),
        escalationFile: asOptionalString(options.escalationFile),
        requireDiff: asOptionalBoolean(options.requireDiff),
        requireDiffAllowCleanCheck: asOptionalBoolean(options.requireDiffAllowCleanCheck),
        capture: asOptionalBoolean(options.capture) || answerFile !== undefined,
        skill: asOptionalString(options.skill) ?? null,
        inputs: declaredInputs(options.inputs),
        ownedSections: declaredStrings(options.ownedSections),
        routeStage: asOptionalString(options.routeStage),
        routeScope: asOptionalString(options.routeScope),
        surface,
        flags: { ...flags },
    };
}

/** Common declared session-option validation shared across host, fleet and subprocess admission. */
function validateDeclaredSessionOption(sessionOption: string | undefined): string | undefined {
    if (sessionOption !== undefined && sessionOption !== 'reuse' && sessionOption !== 'fresh') {
        return `agent.run: session must be 'reuse' or 'fresh' (got '${sessionOption}')`;
    }
    return undefined;
}

/** 1736: validate the optional `routeStage` stage input against the closed stage vocabulary. */
function validateDeclaredRouteStage(routeStage: string | undefined): string | undefined {
    if (routeStage !== undefined && routeStage !== '' && !(ROUTING_STAGES as readonly string[]).includes(routeStage)) {
        return `agent.run: routeStage must be one of ${ROUTING_STAGES.join(', ')} (got '${routeStage}')`;
    }
    return undefined;
}

/** 1737: validate the optional `routeScope` design scope input. */
function validateDeclaredRouteScope(routeScope: string | undefined): string | undefined {
    if (routeScope !== undefined && routeScope !== '' && routeScope !== 'feature' && routeScope !== 'task') {
        return `agent.run: routeScope must be 'feature' or 'task' (got '${routeScope}')`;
    }
    return undefined;
}

/** True when the step declared a valid Layer-1 role (0538 R2). */
function isDeclaredRoleValid(role: string | undefined): role is string {
    return role !== undefined && (AGENT_ROLE_NAMES as readonly string[]).includes(role);
}

/** Common declared role validation shared across host, fleet and subprocess admission. */
function validateDeclaredRole(role: string | undefined): string | undefined {
    if (!isDeclaredRoleValid(role)) {
        return `agent.run: step must declare a Layer-1 role: (scribe | coder | reviewer | planner) beside agent: (0538 R2)${role === undefined ? '' : ` — unknown role '${role}'`}`;
    }
    return undefined;
}

/** Work-item transports need a prompt; the subprocess path retains its resume/blank-prompt semantics. */
function workItemPromptError(input: string | undefined, surface: 'host' | 'fleet'): string | undefined {
    return input === undefined || input.trim() === ''
        ? `agent.run: ${surface} dispatch requires an input prompt (continue/resume is not a ${surface} surface)`
        : undefined;
}

/** Used only at the native/fleet boundary: a host work-item pause does not enforce a native timeout. */
function invocationTimeoutError(timeoutMs: number | undefined): string | undefined {
    return timeoutMs !== undefined && timeoutMs <= 0 ? 'agent.run: timeoutMs must be > 0' : undefined;
}

/**
 * The columns every dispatched fleet row repeats (0942 R4): member identity, the honest usage
 * note and `surface: 'fleet'`, with the reason the control plane actually returned. Key order
 * matches the subprocess row's parity contract; success-only columns are spread by the caller.
 */
function fleetDispatchRow(
    dispatch: { memberId: string; messageId: string },
    reason: string,
    expectFile: string | undefined,
): Record<string, unknown> {
    return {
        agent: dispatch.memberId,
        usage: unavailableAgentUsage(FLEET_USAGE_NOTE),
        ...(expectFile !== undefined ? { expectFile } : {}),
        reason,
        surface: 'fleet',
        memberId: dispatch.memberId,
        messageId: dispatch.messageId,
    };
}

/**
 * Resolve a declared artifact path against the dispatch cwd — one rule for every freshness
 * check, post-condition read and receipt file row, so an absolute declaration is not joined
 * onto the project root a second time.
 */
function resolveUnder(cwd: string, path: string): string {
    return isAbsolute(path) ? path : join(cwd, path);
}

/**
 * Delete only the artifacts this surface already owns, in declaration order. Failing removal
 * stops admission so proof from a prior attempt cannot satisfy the current dispatch.
 */
async function removeStaleArtifacts(
    cwd: string,
    artifacts: readonly { kind: 'expectFile' | 'escalationFile'; path: string }[],
    boundary: 'dispatch' | 'the host work item',
): Promise<string | undefined> {
    const fs = createNodeFileSystem(cwd);
    for (const { kind, path } of artifacts) {
        const target = resolveUnder(cwd, path);
        if (!(await fs.exists(target))) continue;
        try {
            await fs.deleteFile(target);
        } catch (error) {
            return `agent.run: ${kind} ${path} exists from a previous run and could not be removed before ${boundary}: ${(error as Error).message}`;
        }
    }
    return undefined;
}

/** The stage's declared completion artifacts: `expectFile` folds into `expectFiles` (D65 1232). */
function declaredExpectFiles(options: Record<string, unknown>): string[] {
    const single = asOptionalString(options.expectFile);
    return [
        ...new Set([
            ...(single !== undefined && single !== '' ? [single] : []),
            ...declaredStrings(options.expectFiles),
        ]),
    ];
}

/**
 * Map a finished dispatch onto the receipt outcome (design §4.2, ADR-126 A4): a
 * `contract-violation` is its own outcome, a clean exit is `done`, and a dispatch that
 * stopped without a definite terminal word — a timeout or a signal — is
 * `outcome-unknown`, never `failed`. The wording is the 0937 classifier's.
 */
function receiptOutcomeOf(result: ActionResult): { outcome: ReceiptOutcome; contract?: string } {
    const data = result.data ?? {};
    if (data.escalated === true) return { outcome: 'outcome-unknown' };
    const contract = asOptionalString(data.contract);
    if (data.outcome === 'contract-violation') {
        return { outcome: 'contract-violation', ...(contract !== undefined ? { contract } : {}) };
    }
    if (result.ok) return { outcome: 'done' };
    const error = result.error ?? '';
    // The 0937 classifier's wording: a definite non-start, a wait that stopped without a
    // definite receipt (outcome-unknown / timeout / signal), and a plain failure.
    if (/not[-_ ]?started/i.test(error)) return { outcome: 'not-started' };
    if (/outcome[-_ ]?unknown/i.test(error) || /timeout|terminated by signal|cancelled by signal/i.test(error)) {
        return { outcome: 'outcome-unknown' };
    }
    return { outcome: 'failed' };
}

function asOptionalBoolean(value: unknown): boolean | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        const n = Number(value);
        return Number.isNaN(n) ? undefined : n;
    }
    return undefined;
}

/**
 * Extract completed requirements from a task markdown body for the partial-work
 * artifact heuristic section (R4, task 0454).
 *
 * Heuristic: Plan `- [x]` items and Solution `R\d+` mentions.
 * Labeled as heuristic — never claims MET.
 */
export function extractCompletedRequirementsHeuristic(taskMarkdown: string): string[] {
    const found = new Set<string>();

    // 1. Plan checklist items currently `- [x]`
    const planMatch = taskMarkdown.match(/^#{2,3}\s+Plan\s*$/m);
    if (planMatch) {
        const rest = taskMarkdown.slice((planMatch.index ?? 0) + planMatch[0].length);
        const nextSection = rest.match(/^#{2,3}\s+/m);
        const planBody = nextSection ? rest.slice(0, nextSection.index ?? 0) : rest;
        const xItems = planBody.match(/^\s*-\s*\[x\]\s*(.+)$/gim);
        if (xItems) {
            for (const item of xItems) {
                const text = item.replace(/^\s*-\s*\[x\]\s*/i, '').trim();
                if (text) found.add(`- [x] ${text}`);
            }
        }
    }

    // 2. Solution body R# mentions (## Solution or ### Solution — task corpus uses H3)
    const solutionMatch = taskMarkdown.match(/^#{2,3}\s+Solution\s*$/m);
    if (solutionMatch) {
        const rest = taskMarkdown.slice((solutionMatch.index ?? 0) + solutionMatch[0].length);
        const nextSection = rest.match(/^#{2,3}\s+/m);
        const solutionBody = nextSection ? rest.slice(0, nextSection.index ?? 0) : rest;
        const rMatches = solutionBody.match(/\bR\d+\b/g);
        if (rMatches) {
            for (const r of [...new Set(rMatches)].sort()) {
                found.add(r);
            }
        }
    }

    return found.size > 0 ? [...found] : ['unknown — Solution empty and Plan checkboxes open'];
}

/**
 * Write a machine-readable partial-work handoff artifact after a failed
 * or timed-out implement hop (R2b / task 0375). Best-effort: never masks
 * the action result the caller already returns.
 */
async function writePartialWorkArtifact(
    context: ActionRunContext,
    agentLabel: string,
    model: string | undefined,
    traced: AgentRunTracedResult,
    cwd: string,
    sessionDir: string | undefined,
    secretValues: readonly string[] = [],
): Promise<void> {
    try {
        const signal = traced.signal;
        const exitReason =
            signal !== undefined
                ? `killed by signal ${signal} (likely timeout or cancellation)`
                : traced.message !== undefined
                  ? `dispatch error: ${traced.message}`
                  : `exited with code ${traced.exitCode}`;
        const diffStat = await gitDiffStat(cwd);
        const stdoutTail = tail(
            redactAndBound(traced.stdout, secretValues, Number.MAX_SAFE_INTEGER),
            PARTIAL_ARTIFACT_TAIL_CHARS,
        );
        const stderrTail = tail(
            redactAndBound(traced.stderr ?? '', secretValues, Number.MAX_SAFE_INTEGER),
            PARTIAL_ARTIFACT_TAIL_CHARS,
        );
        const headerLine = model !== undefined ? `${agentLabel} (model: ${model})` : agentLabel;
        const inv = traced.invocation;
        const argvLine = redactAndBound(
            inv ? `${inv.command} ${inv.argv.join(' ')}` : '(invocation not captured)',
            secretValues,
            PARTIAL_ARTIFACT_TAIL_CHARS,
        );

        // R4 (0482): resume-context block — the dead agent's transcript lives in
        // the session dir (plus the latched sidecar when affinity is on). Naming
        // it here lets an operator resume without re-deriving the output contract.
        const latchedSessionPath = join(cwd, '.spur', 'run', `${context.runId}-agent-session.json`);
        const fs = createNodeFileSystem(cwd);
        const latchedSession = (await fs.exists(latchedSessionPath))
            ? redactAndBound(await fs.readFile(latchedSessionPath), secretValues, PARTIAL_ARTIFACT_TAIL_CHARS)
            : '(none captured)';
        const resumeContext = [
            '',
            '## resume context',
            '',
            `- session dir: ${sessionDir ?? '(none captured)'}`,
            `- latched session file: ${latchedSessionPath}`,
            `- latched session snapshot: ${latchedSession}`,
            '',
        ].join('\n');

        // R4 (0454): completed-requirements heuristic section
        let completedSection = '';
        const wbs = String(context.vars.wbs ?? '');
        if (wbs) {
            try {
                const fs = createNodeFileSystem(cwd);
                const locator = TaskLocator.forDirs(fs, [
                    join(cwd, 'docs', 'tasks3'),
                    join(cwd, 'docs', 'tasks2'),
                    join(cwd, 'docs', 'tasks'),
                ]);
                const hit = await locator.findByWbs(wbs);
                if (hit) {
                    const taskMarkdown = await fs.readFile(hit.filePath);
                    const completed = extractCompletedRequirementsHeuristic(taskMarkdown);
                    completedSection = [
                        '',
                        '## completed requirements (heuristic)',
                        '',
                        // Plan rows already start with `- [x]`; R# tokens need a bullet.
                        ...completed.map((l) => (l.startsWith('-') ? l : `- ${l}`)),
                        '',
                    ].join('\n');
                }
            } catch {
                // Best-effort: task file lookup failure is not a partial-artifact failure.
            }
        }
        const body = [
            `# Partial-work handoff — ${headerLine}`,
            '',
            `- run: ${context.runId}`,
            `- state: ${context.stateOrNodeId}`,
            `- agent: ${agentLabel}`,
            `- model: ${model ?? '(default)'}`,
            `- exit reason: ${exitReason}`,
            `- elapsed: ${traced.durationMs ?? 'unknown'}ms`,
            '',
            '## resolved invocation',
            '',
            `- command: ${argvLine}`,
            `- cwd: ${inv?.cwd ?? '(inherit)'}`,
            `- mode: ${inv?.mode ?? 'unknown'}`,
            `- timeoutMs: ${inv?.timeoutMs ?? '(none)'}`,
            `- continue: ${inv?.continue ?? false}`,
            `- output: ${inv?.outputMode ?? 'unknown'}`,
            `- stdinInteractive: ${inv?.stdinInteractive ?? false}`,
            `- translatedFrom: ${inv?.translatedFrom ?? '(none)'}`,
            '',
            '## git diff --stat',
            '```',
            diffStat || '(no diff)',
            '```',
            '',
            '## stdout tail',
            '```',
            stdoutTail || '(empty)',
            '```',
            '',
            '## stderr tail',
            '```',
            stderrTail || '(empty)',
            '```',
            resumeContext,
            completedSection,
        ].join('\n');

        const target = join(cwd, '.spur', 'run', `${context.runId}-${context.stateOrNodeId}-partial.md`);
        const retained = await resolveDurableArtifactPath(
            fs,
            cwd,
            join(runArtifactsDir(cwd, context.runId), `${context.runId}-${context.stateOrNodeId}-partial.md`),
            'runs',
        );
        ensureDurablePlaneIgnored(cwd);
        await fs.ensureDir(dirname(retained));
        await atomicWriteAsync(retained, body, context.runId, fs);
        await fs.ensureDir(dirname(target));
        await fs.writeFile(target, body);
    } catch {
        // R9 (0452): best-effort partial-work artifact — never mask ok:false.
        // Standalone helper has no logger/bus; caller already has the failure result.
    }
}

async function gitDiffStat(cwd: string): Promise<string> {
    try {
        const result = await new NodeProcessExecutor().run({
            command: 'git',
            args: ['diff', '--stat'],
            cwd,
            timeout: 5_000,
            maxOutput: 1024 * 1024,
            forceBuffered: true,
            rejectOnError: false,
        });
        return result.exitCode === 0 ? result.stdout.trim() : '';
    } catch {
        return '';
    }
}

/**
 * Empty-implement gate probe (R3, task 0424): which non-corpus files did the
 * working tree change? `git status --porcelain` — covers untracked new files
 * (which `git diff` misses) plus staged and unstaged modifications — with the
 * corpus pathspecs excluded. Non-git or unreadable trees read as "no changes"
 * so the gate rejects (conservative: a false rejection is a diagnostic, a false
 * pass would certify an empty implement).
 *
 * R4 (0451): excludeGlobs parameter replaces the hardcoded pathspec list so
 * all configured task folders (docs/tasks, docs/tasks2, ...) plus docs/features
 * are excluded. When called from tests without excludeGlobs, defaults cover
 * the active folder + docs/features for backward compatibility.
 *
 * R1 (0487): returns the paths rather than a boolean — the scope guard needs to
 * name the rogue file, and "is the diff empty" is just `length === 0`.
 */
/**
 * Verification-only re-run admission for the requireDiff gate (task 0976):
 * `<spurBin> task check <wbs> --json` exit 0 means the task corpus declares a
 * clean, anchor-verified solution state — an empty non-corpus diff is then a
 * legitimate certification re-run, not a silent no-op. Any spawn/check failure
 * is reported in `detail` so the step violation names the actual blocker.
 */
async function taskCheckClean(cwd: string, wbs: string, spurBin: string): Promise<{ ok: boolean; detail: string }> {
    if (wbs === '') return { ok: false, detail: 'vars.wbs is missing — cannot run task check' };
    // D65 1240: `spurBin` legitimately resolves to a two-token launch string — under a JS runtime
    // `resolveSpurBin()` returns `<runtime> <mainModule>` (apps/cli/src/workflow/resolve-spur-bin.ts)
    // — so passing it straight into `command` asked the executor to spawn a program named
    // "bun /path/index.ts", which fails and reads as a REJECTED admission. Every other spurBin
    // consumer splits first; this one did not.
    const split = splitLaunchCommand(spurBin, 'agent.run "spurBin"');
    if ('error' in split)
        return { ok: false, detail: `\`${spurBin} task check ${wbs}\` unusable launch: ${split.error}` };
    try {
        const result = await new NodeProcessExecutor().run({
            command: split.command,
            args: [...split.leadingArgs, 'task', 'check', wbs, '--json'],
            cwd,
            maxOutput: 1024 * 1024,
            forceBuffered: true,
            rejectOnError: false,
        });
        const tail = (result.stdout || result.stderr).trim().split('\n').slice(-2).join(' | ');
        return {
            ok: result.exitCode === 0,
            detail: `\`${spurBin} task check ${wbs}\` exit ${result.exitCode}: ${tail || '(no output)'}`,
        };
    } catch (error) {
        return { ok: false, detail: `\`${spurBin} task check ${wbs}\` spawn failed: ${String(error)}` };
    }
}

interface ChangedPath {
    path: string;
    untracked: boolean;
}

interface GitWorkingTreeSnapshot {
    indexFile: string;
    tree: string;
}

async function createGitWorkingTreeSnapshot(
    cwd: string,
    excludeGlobs: string[] = ['docs/tasks3/*', 'docs/features/*'],
): Promise<GitWorkingTreeSnapshot | undefined> {
    const indexFile = join(tmpdir(), `spur-implement-scope-${crypto.randomUUID()}.index`);
    const fs = createNodeFileSystem(cwd);
    let keepIndex = false;
    try {
        await fs.ensureDir(dirname(indexFile));
        const env = Object.fromEntries(
            Object.entries(getEnvVars()).filter((entry): entry is [string, string] => entry[1] !== undefined),
        );
        env.GIT_INDEX_FILE = indexFile;
        const executor = new NodeProcessExecutor();
        const common = { cwd, env, forceBuffered: true, rejectOnError: false } as const;
        const read = await executor.run({ command: 'git', args: ['read-tree', 'HEAD'], ...common });
        if (read.exitCode !== 0) return undefined;
        const excludes = excludeGlobs.map((glob) => `:(exclude)${glob}`);
        const add = await executor.run({ command: 'git', args: ['add', '-A', '--', '.', ...excludes], ...common });
        if (add.exitCode !== 0) return undefined;
        const tree = await executor.run({ command: 'git', args: ['write-tree'], ...common });
        if (tree.exitCode !== 0 || tree.stdout.trim() === '') return undefined;
        keepIndex = true;
        return { indexFile, tree: tree.stdout.trim() };
    } catch {
        return undefined;
    } finally {
        if (!keepIndex && (await fs.exists(indexFile))) await fs.deleteFile(indexFile);
    }
}

async function deleteSnapshotIndex(snapshot: GitWorkingTreeSnapshot): Promise<void> {
    try {
        await createNodeFileSystem().deleteFile(snapshot.indexFile);
    } catch {
        // Best-effort scratch cleanup; a stale ignored index cannot affect the real Git index.
    }
}

async function gitChangesSinceSnapshot(
    cwd: string,
    before: GitWorkingTreeSnapshot,
    excludeGlobs: string[] = ['docs/tasks3/*', 'docs/features/*'],
): Promise<ChangedPath[]> {
    const after = await createGitWorkingTreeSnapshot(cwd, excludeGlobs);
    if (after === undefined) return gitNonCorpusChangedFiles(cwd, excludeGlobs);
    try {
        const result = await new NodeProcessExecutor().run({
            command: 'git',
            args: ['diff', '--name-status', '-z', before.tree, after.tree],
            cwd,
            maxOutput: 1024 * 1024,
            forceBuffered: true,
            rejectOnError: false,
        });
        return result.exitCode === 0
            ? parseNameStatusPaths(result.stdout)
            : gitNonCorpusChangedFiles(cwd, excludeGlobs);
    } finally {
        await deleteSnapshotIndex(after);
    }
}

function parseNameStatusPaths(stdout: string): ChangedPath[] {
    const fields = stdout.split('\0').filter(Boolean);
    const changes: ChangedPath[] = [];
    for (let i = 0; i < fields.length; ) {
        const status = fields[i++] ?? '';
        if (/^[RC]/.test(status)) i++;
        const path = fields[i++] ?? '';
        if (path) changes.push({ path, untracked: status === 'A' });
    }
    return changes;
}

async function gitNonCorpusChangedFiles(
    cwd: string,
    excludeGlobs: string[] = ['docs/tasks3/*', 'docs/features/*'],
): Promise<ChangedPath[]> {
    try {
        const excludes = excludeGlobs.map((g) => `:(exclude)${g}`);
        const result = await new NodeProcessExecutor().run({
            command: 'git',
            // `-uall`: without it git collapses an untracked directory to a single
            // `packages/` entry, so the scope guard could only name the directory
            // (R1, 0487). The empty/non-empty answer is unaffected.
            args: ['status', '--porcelain', '-uall', '--', '.', ...excludes],
            cwd,
            maxOutput: 1024 * 1024,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (result.exitCode !== 0) return [];
        return parsePorcelainV1(result.stdout);
    } catch {
        return [];
    }
}

/** One exact file or explicit directory/glob prefix declared by the target task. */
export interface TaskScopeRule {
    path: string;
    prefix: boolean;
}

/**
 * The scope allowlist a task body declares: exact backticked files plus explicit
 * directory/glob prefixes. Line anchors (`file.ts:12`, `file.ts:10-20`) and glob
 * tails (`plugins/sp/**`) are stripped. New files beside an exact declared file
 * are allowed; an existing sibling file is not. Prose in backticks (commands,
 * flags, bare identifiers) is skipped; tokens that look like paths are kept:
 *   - contain `/` (package/module path), or
 *   - look like a root-level file (`AGENTS.md`, `README.md`) — a single segment
 *     with a short extension. Without this, a task that legitimately edits
 *     `AGENTS.md` (R5/R6) fails its own scope guard once the body also names
 *     package paths (non-empty allowlist + exact-match root files rejected).
 *
 * Exported for tests — the allowlist derivation is the guard's whole risk
 * surface (too narrow → it fails honest work; too wide → it lets conflation in).
 */
export function extractTaskScopeAllowlist(taskMarkdown: string): TaskScopeRule[] {
    const rules = new Map<string, TaskScopeRule>();
    for (const match of taskMarkdown.matchAll(/`([^`\n]+)`/g)) {
        let token = (match[1] ?? '').trim();
        const prefix = /\/\*+$/.test(token);
        token = token
            .replace(/:\d+(-\d+)?$/, '')
            .replace(/\/\*+$/, '')
            .replace(/\/$/, '')
            .replace(/^\.\//, '');
        if (/\s/.test(token) || token.startsWith('-') || token.startsWith('/') || token.startsWith('../')) {
            continue;
        }
        // Path-like: has a slash, or is a single segment with a file extension.
        const isPath = token.includes('/') || /^[\w.-]+\.\w{1,10}$/.test(token);
        if (!isPath) continue;
        const isFile = /\.[\w-]{1,10}$/.test(token);
        const rule = { path: token, prefix: prefix || !isFile };
        rules.set(`${rule.prefix ? 'prefix' : 'file'}:${rule.path}`, rule);
    }
    return [...rules.values()];
}

/** Exact declared paths, declared directory/glob prefixes, and new sibling files are in scope. */
function isInScope(change: ChangedPath, allowlist: readonly TaskScopeRule[]): boolean {
    return allowlist.some((rule) => {
        if (rule.prefix) return change.path === rule.path || change.path.startsWith(`${rule.path}/`);
        if (change.path === rule.path) return true;
        return change.untracked && dirname(change.path) === dirname(rule.path);
    });
}

/** The project config file the always-allowed list can never admit (task 1720 R3). */
const IMPLEMENT_SCOPE_CONFIG_PATH = '.spur/config.yaml';

/**
 * Admitted by a `workflows.implementScopeAllowlist` entry (task 1720 R2/R3): an exact file admits
 * that file only (never new siblings), and the config file itself is never admitted.
 */
function isAlwaysAllowed(path: string, entries: readonly string[]): boolean {
    if (path === IMPLEMENT_SCOPE_CONFIG_PATH) return false;
    return entries.some((entry) =>
        entry.endsWith('/**') ? path.startsWith(`${entry.slice(0, -3)}/`) : path === entry,
    );
}

/**
 * Changed files outside the target task's declared surfaces (R1, task 0487).
 *
 * Fails **open** when the task file is unreadable or names no paths at all: an
 * empty allowlist would reject every change, converting a missing task body into
 * a blanket pipeline halt. The guard exists to catch a diff that reaches into
 * another task's surface, not to police tasks that describe their scope in prose.
 *
 * The locator searches the project's CONFIGURED task folders (`.spur/config.yaml`
 * `tasks.folders`, active folder first) plus the legacy `docs/tasks{,2,3}` trio. It previously
 * searched only that hard-coded trio, so in this repo — whose active folder is `docs/tasks5` —
 * the lookup missed and the guard failed open on exactly the tasks it exists to police (session
 * finding after 1088: a rework dispatch changed files far outside the task body's declared
 * surface and nothing reported it). A miss stays fail-open, but it is now a genuine miss.
 */
async function findOutOfScopeChanges(
    cwd: string,
    wbs: string,
    changed: readonly ChangedPath[],
): Promise<{ rogue: string[]; allowed: readonly string[] }> {
    if (!wbs) return { rogue: [], allowed: [] };
    try {
        const fs = createNodeFileSystem(cwd);
        const legacy = [join(cwd, 'docs', 'tasks3'), join(cwd, 'docs', 'tasks2'), join(cwd, 'docs', 'tasks')];
        const configured: string[] = [];
        try {
            const { foldersConfig, tasksDir } = await resolvePlanningFolders(fs);
            for (const folder of [tasksDir, ...Object.keys(foldersConfig.folders)]) {
                configured.push(isAbsolute(folder) ? folder : join(cwd, folder));
            }
        } catch {
            // Unreadable/invalid config: the legacy trio still covers a pre-config layout.
        }
        const locator = TaskLocator.forDirs(fs, [...new Set([...configured, ...legacy])]);
        const hit = await locator.findByWbs(wbs);
        if (!hit) return { rogue: [], allowed: [] };
        const allowlist = extractTaskScopeAllowlist(await fs.readFile(hit.filePath));
        if (allowlist.length === 0) return { rogue: [], allowed: [] };
        // Task 1720 R3/R6: the project list is read only after the fail-open check, in its own try
        // so an unreadable/invalid config becomes an empty list and the guard stays strict.
        let allowed: string[] = [];
        try {
            allowed = await resolveImplementScopeAllowlist(cwd);
        } catch {
            allowed = [];
        }
        const rogue = changed
            .filter((change) => !isInScope(change, allowlist) && !isAlwaysAllowed(change.path, allowed))
            .map((change) => change.path);
        return { rogue, allowed };
    } catch {
        return { rogue: [], allowed: [] };
    }
}

function tail(text: string, maxChars: number): string {
    if (text.length <= maxChars) return text;
    const marker = '... (truncated) ...\n';
    if (maxChars <= marker.length) return marker.slice(0, maxChars);
    return `${marker}${text.slice(text.length - (maxChars - marker.length))}`;
}
