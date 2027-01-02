import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
    CLAIM_TTL_MS,
    CoordinationRunDao,
    type InboxClaim,
    ProjectClaimDao,
    SystemEventDao,
    uniqueTempPath,
} from '@gobing-ai/spur-domain';
import { type AgentName, type AgentProcessOptions, type AgentSpec, AiRunner } from '@gobing-ai/ts-ai-runner';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { WorkflowAgentService } from '../workflow/actions/agent-run';
import { FRESH_SESSION_ROLES } from '../workflow/fleet-dispatch';
import type { FleetPhaseEmit } from '../workflow/fleet-work-item';
import { type FleetMemberWorkflowRunner, runFleetWorkItem } from '../workflow/fleet-work-item';
import type { A2aTurnOutcome, A2aWorkShape } from './a2a-member-transport';
import { failedOutcome, notStartedOutcome } from './a2a-task-mapping';
import type { AgentRunDeps, AgentService } from './agent-service';
import type { DeliveryReconciler } from './delivery-reconciler';
import type { FleetService } from './fleet-service';
import { InboxService } from './inbox-service';
import type { MemberAgentProcess, MemberSessionDeps } from './member-session';
import { MemberSession } from './member-session';
import { piMemberDriver } from './pi-member';
import { normalizeProjectPath } from './project-registry';
import { REMOTE_WRITER_ARTIFACT, readWriterGit, remoteWriterReceipt } from './remote-writer-receipt';
import { parseStoredSpurOp } from './spur-op';
import type { StrategyRuntime } from './strategy-runtime';
import { FOLLOW_POLL_INTERVAL_MS } from './system-event-follow';
import type { SystemEventBus } from './system-event-tap';
import { warmPoolHolder } from './warm-session-pool';
import { createWarmTurnDispatcher } from './warm-turn-dispatch';
import { a2aMemberLane, laneForRequestKey } from './worktree-lane-service';
import { WRITE_SLOT_TTL_MS } from './write-slot-service';

/**
 * G71 R2: while a KEYED dispatch's run is live, the MEMBER keeps the write slot claimed for it
 * alive — the orchestrator's standby heartbeat (1073) stops once the receipt row is `running`.
 * Fenced by holder identity: if someone else holds the slot this member is fenced out, so it
 * stops heartbeating and lets the run finish. Returns the stop function.
 *
 * Exported because it is the one piece of the keyed drain path that cannot be exercised through
 * the loop itself: the loop's wake wait owns the clock, so a fake-timer test would deadlock in
 * `waitForWake` rather than reach the interval.
 */
export function createWriteSlotHeartbeat(input: {
    projectPath: string;
    recipient: string;
    getDb: () => Promise<Awaited<ReturnType<MemberSessionDeps['getDb']>>>;
}): () => void {
    const timer = setInterval(() => {
        void (async () => {
            const dao = new ProjectClaimDao(await input.getDb());
            const row = await dao.get(input.projectPath, 'write');
            if (row === null || row.holderId !== input.recipient) {
                // Fenced out (someone else holds the slot) or released: stop heartbeating and
                // let the run finish — the holder identity is the fence, not a guess.
                clearInterval(timer);
                return;
            }
            await dao.heartbeat(input.projectPath, 'write', input.recipient, WRITE_SLOT_TTL_MS, row.ownerEpoch);
        })().catch(() => undefined);
    }, WRITE_SLOT_TTL_MS / 3);
    (timer as { unref?: () => void }).unref?.();
    return () => clearInterval(timer);
}

/**
 * The self-draining agent loop (task 0968, feature G67): `spur agent loop --spec <id>`
 * used to own this orchestration inside the CLI command module. It moves here so the
 * application layer owns the loop and a future non-CLI surface can run it; the CLI
 * keeps flag parsing and injects its collaborators through {@link AgentLoopDeps}.
 */

/** Backstop drain cadence when `--poll` is absent or malformed. */
export const DEFAULT_LOOP_POLL_MS = 2000;

/**
 * 1422: how often a live keyed drain stats its own `cancel-requested` file. One stat per second
 * only while the drain runs, and the run id names the directory, so a stale file cannot abort a
 * later run. Frozen because the server's 10s wait is sized against it.
 */
export const CANCEL_POLL_MS = 1_000;

/** The per-run cancel-requested marker the server writes and this loop polls (1422). */
export function cancelRequestedPath(projectPath: string, runId: string): string {
    return join(projectPath, '.spur', 'run', runId, 'cancel-requested');
}

/**
 * Watch one run's cancel marker and abort its child when it appears (1422 R2). Returns the stop
 * function; the poll is unref'd so it can never hold the process open after the drain settles.
 */
export function startCancelPoll(input: {
    projectPath: string;
    runId: string;
    controller: AbortController;
    /** Called once, when the request is seen — before the abort lands. */
    onRequested?: () => void;
    pollMs?: number;
}): () => void {
    const file = cancelRequestedPath(input.projectPath, input.runId);
    const fs = createNodeFileSystem(input.projectPath);
    const timer = setInterval(() => {
        try {
            // `exists` is the sync stat on this facade; the interval is the async boundary.
            if (fs.exists(file) === true) {
                input.onRequested?.();
                input.controller.abort();
            }
        } catch {
            /* a file removed between the stat and the read is simply not a cancel */
        }
    }, input.pollMs ?? CANCEL_POLL_MS);
    (timer as { unref?: () => void }).unref?.();
    return () => clearInterval(timer);
}

/**
 * G71 R4 / decision D2: the orchestrator answers its inbox in prose and leaves dispatch to the
 * deterministic strategy tick. Appended to the orchestrator's drained prompt only.
 */
export const ORCHESTRATOR_REPLY_INSTRUCTION =
    'Answer each request through the A2A task plane (`a2a.threads.send` over the private ledger); do not dispatch or edit tasks.';

/** Injectable knobs for {@link runAgentLoopCore} — tests pass maxIterations/signal to bound runs. */
export interface AgentLoopRuntime {
    /** Aborting ends the loop cleanly (SIGINT/SIGTERM in the CLI action). */
    signal?: AbortSignal;
    /** Hard cap on iterations (tests only); undefined = run until aborted. */
    maxIterations?: number;
    /**
     * G66 test seam: overrides the `TeamAgentProcess` persistent member mode
     * spawns (never invoked in `resume`/`one-shot` modes). Production uses the
     * runner's process class directly.
     */
    memberProcessFactory?: (options: AgentProcessOptions) => MemberAgentProcess;
    /** 1274 test seam: overrides {@link ORCHESTRATOR_CONVERSATION_SHUTDOWN_GRACE_MS}. */
    conversationShutdownGraceMs?: number;
}

/**
 * 1274 R3: how long loop shutdown waits for an in-flight orchestrator conversation to settle its
 * claimed rows before releasing ownership anyway. A third of the claim TTL, like the renewal
 * cadence, so a successor never waits on a hung chat for longer than one renewal interval.
 */
export const ORCHESTRATOR_CONVERSATION_SHUTDOWN_GRACE_MS = CLAIM_TTL_MS / 3;

/**
 * Structural collaborator set for the loop (task 0968 R2). Every CLI-only
 * collaborator is injected as a function so no module under `packages/app/src`
 * imports from `apps/`.
 */
export interface AgentLoopDeps {
    cwd: string;
    getDb(): Promise<Awaited<ReturnType<MemberSessionDeps['getDb']>>>;
    /** stdout sink — the reconcile report. */
    write(text: string): void;
    /** stderr sink — warnings, delivery failures, idle-hold failures. */
    error(text: string): void;
    /** Per-loop bus-bound agent service. */
    agentService(bus: SystemEventBus): WorkflowAgentService & Pick<AgentService, 'run'>;
    fleet: FleetService;
    /** In-process member workflow runner; local fleet rows must use the durable engine path. */
    memberWorkflow?: FleetMemberWorkflowRunner;
    /** Strategy runtime factory (the CLI builds one bound to its `./task` services). The
     * emitter argument carries the loop's bus so strategy enqueues leave phase marks. */
    makeStrategyRuntime(emitPhase?: FleetPhaseEmit): Promise<StrategyRuntime>;
    /** The recipient's agent spec listing. */
    listAgentSpecs(): Promise<AgentSpec[]>;
    reconciler: Pick<DeliveryReconciler, 'reconcile'>;
    drain(flags: Record<string, string | boolean>): Promise<{
        prompt?: string;
        flags: Record<string, string | boolean>;
        claimed: InboxClaim[];
        /** The claimed rows' request keys (G71 R1) — a `fleet:task:*` key marks a keyed dispatch. */
        requestKeys?: Array<string | null | undefined>;
    }>;
    settle(claimed: InboxClaim[], outcome: 'accepted' | 'not-started'): Promise<void>;
    attachLedger(bus: SystemEventBus): Promise<{ flush(): Promise<void>; unsubscribe(): void }>;
    /**
     * 1076 R2: name the run a member's live frames belong to, for the duration of a keyed drain.
     * Optional — a host without a supervisor simply keeps untagged frames.
     */
    setSupervisorRun?(agentId: string, runId: string | undefined): void;
    /** A2A member turn driver; used only for a spec materialized with type `a2a`. */
    a2aTurn?(claimed: InboxClaim[], options: { timeoutMs?: number; work?: A2aWorkShape }): Promise<A2aTurnOutcome[]>;
    memberSession: MemberSessionDeps;
    /**
     * Optional lazy warm-session pool (G82 1550 R2). 1558 R2: this injection IS the warm path — with
     * no pool the loop runs the CLI/resume executor and never attempts `openTurnSession`. When
     * supplied, keyed turns take their session slot from the pool, so a caller that wants to hold
     * sessions across drains evicts them on an idle TTL and owns the disposal.
     */
    warmPool?: import('./warm-session-pool').WarmSessionPool<import('@gobing-ai/ts-ai-runner').TurnSession>;
}

/** Already-validated loop input (flag parsing stays in the transport). */
export interface AgentLoopRunInput {
    recipient: string;
    pollMs: number;
    flags: Record<string, string | boolean>;
    /** Internal one-task mode (G81 1511): claim and run only this inbox message, then exit. */
    messageId?: string;
    runtime?: AgentLoopRuntime;
    runDeps?: AgentRunDeps;
}

/** Claim a single inbox message by id for one member, returning the drained prompt + flags. */
async function claimTargetMessage(
    getDb: AgentLoopDeps['getDb'],
    recipient: string,
    flags: Record<string, string | boolean>,
    messageId: string,
): Promise<{
    prompt?: string;
    flags: Record<string, string | boolean>;
    claimed: InboxClaim[];
    requestKeys?: Array<string | null>;
}> {
    const inbox = new InboxService({ getDb });
    const target = await inbox.get(messageId);
    if (target === null || target.toId !== recipient) return { flags, claimed: [] };
    const claim = await inbox.claimById(messageId);
    if (claim === null) return { flags, claimed: [] };
    const fleetTask = target.taskId ?? /^fleet:task:([^:]+):[1-9][0-9]*$/.exec(target.requestKey ?? '')?.[1];
    const parentRunId = target.parentRunId ?? /^([^:/][^/]*)\/[^/]+$/.exec(target.requestKey ?? '')?.[1];
    return {
        prompt: `Pending messages:\n- ${target.fromId || 'operator'}: ${target.body}`,
        flags: {
            ...flags,
            'spec-id': recipient,
            requestMessage: claim.id,
            'request-message': claim.id,
            ...(fleetTask !== undefined ? { task: fleetTask } : {}),
            ...(parentRunId !== undefined ? { parentRunId, 'parent-run-id': parentRunId } : {}),
        },
        claimed: [claim],
        requestKeys: [target.requestKey],
    };
}

/** Cancellable sleep; resolves immediately if the signal is already aborted. */
export function loopSleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal?.aborted) {
            resolve();
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            'abort',
            () => {
                clearTimeout(timer);
                resolve();
            },
            { once: true },
        );
    });
}

/** Render a reconcile report as run-log lines (0834 R2): summary, then one line per held message. */
function formatReconcileReport(report: {
    unresolved: Array<{ messageId: string; reason: string; injectAttempts: number; runId?: string }>;
    exhausted: string[];
    scanned: number;
}): string {
    const lines = [
        `reconcile: scanned=${report.scanned} unresolved=${report.unresolved.length} exhausted=${report.exhausted.length}`,
    ];
    for (const u of report.unresolved) {
        const run = u.runId !== undefined ? ` run=${u.runId}` : '';
        lines.push(`  ${u.messageId} ${u.reason} attempts=${u.injectAttempts}${run}`);
    }
    return lines.join('\n');
}

/**
 * The four wake sources (0839 R1): a human request (a ledgered `message.sent`
 * — Board/server senders persist it), a strategy change (`strategy.changed`,
 * emitted by StrategyRuntime.setStrategy), a task or capacity change
 * (`fleet.capacity.changed`, emitted by WriteSlotService claim/release), and a
 * completion receipt (`agent.invoke.exit`, persisted by every ledger-attached
 * run — 0833 writes the receipt in the same exit sink). Nothing else wakes the
 * loop; an unfiltered follow would re-create the hot loop with extra steps.
 */
const WAKE_EVENT_NAMES = [
    'message.sent', // human request / orchestrator order   (existing)
    'message.replied',
    'task.created',
    'task.updated',
    'strategy.changed', // strategy change                      (new)
    'fleet.capacity.changed', // task or capacity change        (new)
    'agent.invoke.exit', // completion receipt (0833 writes it in the same sink)
] as const;
type WakeSource = (typeof WAKE_EVENT_NAMES)[number] | 'backstop-timeout';

/** What ended one wait: the wake event consumed, or the `--poll` backstop timeout. */
interface WakeResult {
    source: WakeSource;
    /** The ledger cursor the loop resumes from — never replays a seen row. */
    sequence: number;
}

/** Batch size for the wake poll — mirrors the shared follower's query batch. */
const WAKE_FOLLOW_BATCH = 512;

/**
 * Wait for the next wake event on the `system_events` ledger (0839 R4/R5):
 * keyset-follows `sequence > afterSequence` at the shared follower cadence
 * ({@link FOLLOW_POLL_INTERVAL_MS}), returning on the first wake event, or
 * `{ source: 'backstop-timeout' }` after `timeoutMs` (R5's `--poll`), or on
 * abort. The cursor only ever moves forward: non-matching rows are consumed,
 * and the timeout/abort snapshot is `latestSequence()` — a wake never replays
 * an event the loop has already seen. Built on `dao.follow` (the same query
 * `followSystemEventsAfter` tails) because the frozen signature passes a dao,
 * not a getDb factory; the ledger — not a second transport — stays the source.
 */
export async function waitForWake(
    dao: SystemEventDao,
    afterSequence: number,
    timeoutMs: number,
    signal?: AbortSignal,
): Promise<WakeResult> {
    const deadline = Date.now() + timeoutMs;
    let cursor = afterSequence;
    for (;;) {
        if (signal?.aborted === true) {
            return { source: 'backstop-timeout', sequence: cursor };
        }
        const rows = await dao.follow(cursor, WAKE_FOLLOW_BATCH);
        for (const row of rows) {
            const sequence = row.sequence;
            if (sequence === null || sequence <= cursor) continue;
            cursor = sequence;
            if ((WAKE_EVENT_NAMES as readonly string[]).includes(row.event_name)) {
                return { source: row.event_name as WakeSource, sequence };
            }
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            return { source: 'backstop-timeout', sequence: cursor };
        }
        await loopSleep(Math.min(FOLLOW_POLL_INTERVAL_MS, remaining), signal);
    }
}

/** Ledger event name for the recorded idle hold (0839 R3; rendered by G63 0844). */
const IDLE_HOLD_EVENT = 'fleet.idle-hold';

/**
 * Record the operator-readable hold reason when nothing is runnable (0839 R3),
 * sourced from 0838's StrategyRuntime.selectNext — one `system_events` row
 * ONLY when the hold key changes (a steadily idle orchestrator writes one row,
 * not one per wake; a run that did work resets the caller's key via the loop
 * body). The loop's cwd is the project: strategy/claims/corpus/fleet resolve
 * against it, and the hold lands in the same ledger the loop follows. A
 * selectNext failure (no corpus, unmigrated db) is logged, never fatal — the
 * hold row is advisory, and silence must not wedge a consuming loop.
 */
export async function recordIdleHold(
    deps: AgentLoopDeps,
    recipient: string,
    source: WakeSource,
    lastHoldKey: string,
): Promise<string> {
    const projectPath = normalizeProjectPath(deps.cwd);
    let holds: Array<{ wbs: string; reason: string }>;
    try {
        // Construction is inside the try on purpose: a bare project (no corpus,
        // no agent config) must degrade to "no hold row", never wedge the loop.
        const runtime = await deps.makeStrategyRuntime();
        holds = (await runtime.selectNext(projectPath)).holds;
    } catch (error) {
        deps.error(`idle-hold: strategy selectNext failed: ${error instanceof Error ? error.message : String(error)}`);
        return lastHoldKey;
    }
    const holdKey =
        holds.length === 0
            ? 'idle'
            : holds
                  .map((h) => `${h.wbs}:${h.reason}`)
                  .sort()
                  .join(',');
    if (holdKey === lastHoldKey) return lastHoldKey;
    await new SystemEventDao(await deps.getDb()).insert({
        id: randomUUID(),
        event_name: IDLE_HOLD_EVENT,
        occurred_at: new Date().toISOString(),
        actor: recipient,
        payload_json: JSON.stringify({ projectPath, source, holdKey, holds }),
    });
    return holdKey;
}

/**
 * `spur agent loop --spec <id> [--poll <ms>]` — the persistent self-draining wrapper
 * the supervisor spawns (0258 R6). Each iteration WAITS for a wake on the
 * `system_events` ledger (0839: a human request, a strategy change, a capacity
 * change, or a completion receipt) and only then drains the inbox via
 * `drainPending`; an empty drain records the idle hold reason instead of a
 * silent sleep (R3). `--poll` is the backstop timeout — with no wake event the
 * loop still drains every `--poll` ms (R5, no migration for promoted loops).
 * Idle wakes cost no model call and no dispatch (R2). This is the long-lived,
 * attachable process — the member no longer dies after one successful drain.
 * Exits cleanly on abort (SIGINT/SIGTERM); crash-restart is the supervisor's
 * job.
 *
 * G66 (task 0896): the member keeps ONE coding-agent session for the loop's
 * lifetime, in the warmest mode its agent supports — `persistent` (one
 * `TeamAgentProcess`, prompts injected via stdin), `resume` (each drain passes
 * the previous drain's session id), or `one-shot` (today's behavior, with one
 * `member-no-session` warning per member lifetime). The mode comes from the
 * executor's capability record. Sessions reset deliberately — reason-named in
 * the run record — on persistent-process exit (`restart`), loop shutdown
 * (`operator`), or {@link MAX_CONSECUTIVE_FAILED_DRAINS} consecutive failed
 * drains (`failed-drains`). Delivery state stays in the DB: a resumed session
 * never redelivers a settled message (0831/0834 guarantees untouched).
 */
export async function runAgentLoopCore(deps: AgentLoopDeps, input: AgentLoopRunInput): Promise<number> {
    const { recipient, pollMs, flags, runtime = {}, runDeps } = input;
    // 0831 R4: the loop shares runAgentRun's acceptance rule — a per-process bus so
    // `agent.invoke.start` (via the agent runner) marks the invocation accepted.
    const bus = new EventBus() as SystemEventBus;
    const svc = deps.agentService(bus);
    // Task 1273: one emitter for every fleet phase mark this loop process owns —
    // strategy enqueue, member claim, work-item boundaries.
    const emitPhase: FleetPhaseEmit = (phase, payload) => {
        void bus.emit(`fleet.phase.${phase}`, payload);
    };

    const fleet = deps.fleet;
    const declaration = await fleet.load(deps.cwd);
    const claims = new ProjectClaimDao(await deps.getDb());
    const projectPath = normalizeProjectPath(deps.cwd);
    const binding = declaration === null ? null : await fleet.resolveOrchestrator(projectPath);
    const owner =
        binding?.instanceId === recipient
            ? await (async () => {
                  await fleet.assertLaunchGroundTruth(projectPath);
                  return claims.claim(projectPath, 'orchestrator', recipient, CLAIM_TTL_MS);
              })()
            : null;
    if (binding?.instanceId === recipient && owner === null) {
        deps.error(`Orchestrator ${recipient} already has a live owner`);
        return 2;
    }
    let ownershipLost = false;
    let renewal = Promise.resolve();
    const ownerTimer =
        owner === null
            ? undefined
            : setInterval(() => {
                  renewal = renewal
                      .then(async () => {
                          if (
                              !(await claims.heartbeat(
                                  projectPath,
                                  'orchestrator',
                                  recipient,
                                  CLAIM_TTL_MS,
                                  owner.ownerEpoch,
                              ))
                          ) {
                              ownershipLost = true;
                          }
                      })
                      .catch(() => {
                          ownershipLost = true;
                      });
              }, CLAIM_TTL_MS / 3);
    // G66: loop-lifetime member session state — declared before the try so the
    // shutdown path can name the operator reset on the way out. The session
    // service (task 0967) owns the mode, resume id, live process, and
    // failed-drain budget; the loop only drives it.
    // G71 R1: ONE strategy-runtime instance for the loop's lifetime. It owns the
    // standby write-slot heartbeat, so re-creating it per wake would leak a timer per
    // iteration and leave the lease unheartbeated between them.
    let strategyRuntime: StrategyRuntime | undefined;
    // 1274 (G74 R2): the orchestrator's own conversation runs BESIDE the scheduling tick, never
    // in front of it — a long chat turn used to hold every dispatch until it ended. At most one
    // conversation is in flight; ticks stay serialized by this loop alone. A wake that lands
    // while the chat is held is recorded, and the chat's end re-wakes the loop at once so the
    // queued inbox drains without waiting for the `--poll` backstop.
    let conversation: Promise<void> | undefined;
    let wokeDuringConversation = false;
    let wakeNow = new AbortController();
    const memberSession = new MemberSession(
        {
            ...deps.memberSession,
            ...(runtime.memberProcessFactory !== undefined ? { processFactory: runtime.memberProcessFactory } : {}),
        },
        recipient,
    );
    try {
        const targetMessageId = input.messageId;
        const turnGeneration =
            targetMessageId !== undefined
                ? 1
                : ((await new CoordinationRunDao(await deps.getDb()).maxGeneration(recipient)) ?? 0) + 1;
        if (targetMessageId === undefined) {
            // G71 R2 (1091): finalize this spec's orphaned runs BEFORE the first drain — and before
            // the reconcile below reads them — so a killed turn has a definite receipt instead of
            // staying `running` forever. A loop that died ungracefully (SIGKILL/OOM/crash) never
            // reaches `AgentService.run`'s exit sink; the supervisor runs at most one loop per spec,
            // so every `running` row for this spec at loop start is an orphan.
            const reaped = await new CoordinationRunDao(await deps.getDb()).reapOrphanedRunning(
                recipient,
                new Date().toISOString(),
            );
            if (reaped.length > 0) {
                const events = new SystemEventDao(await deps.getDb());
                for (const row of reaped) {
                    await events.insert({
                        id: randomUUID(),
                        event_name: 'agent.invoke.exit',
                        occurred_at: new Date().toISOString(),
                        actor: recipient,
                        run_id: row.run_id,
                        payload_json: JSON.stringify({
                            agent: recipient,
                            operation: 'orphan-reap',
                            exitCode: 137,
                            runId: row.run_id,
                        }),
                    });
                }
                deps.error(
                    `reaped ${reaped.length} orphaned run(s) left running by a previous ${recipient} loop: ${reaped
                        .map((row) => row.run_id)
                        .join(', ')}`,
                );
            }
            // 0834 R2: reconcile unfinished requests and runs BEFORE the first drain —
            // ambiguous work is named (outcome-unknown, never requeued) and budget-
            // exhausted rows are marked failed, so the loop never re-dispatches them.
            const report = await deps.reconciler.reconcile(recipient);
            deps.write(formatReconcileReport(report));
            if (owner) {
                strategyRuntime = await deps.makeStrategyRuntime(emitPhase);
                await strategyRuntime.resume(projectPath);
            }
        }

        let invocationStarted = false;
        bus.on('agent.invoke.start', (event) => {
            if (event && typeof event === 'object' && 'operation' in event && event.operation === 'prompt') {
                invocationStarted = true;
            }
        });

        // 0839 R4 wake-then-drain: the drain runs only AFTER a wake (a wake event on
        // the ledger, or the `--poll` backstop timeout — R5 keeps `--poll` as the
        // backstop so a promoted loop keeps consuming at the same worst-case latency
        // with no migration). The cursor starts at the current ledger tail so a
        // long-idle ledger fires no spurious immediate wake, and never replays a
        // seen row (waitForWake owns the forward-only guarantee).
        const wakeDao = targetMessageId === undefined ? new SystemEventDao(await deps.getDb()) : undefined;
        let cursor = wakeDao === undefined ? 0 : await wakeDao.latestSequence();
        let lastHoldKey = '';

        // G66 R1: the member's session mode resolves ONCE per loop lifetime from
        // the executor's runner capability record — the drain path below has no
        // per-agent branches. Orchestrator loops dispatch instead of draining and
        // keep no member session state; a member with no spec file cannot resolve
        // an agent binary and silently keeps one-shot behavior.
        let memberSpec: AgentSpec | undefined;
        if (targetMessageId === undefined && binding?.instanceId !== recipient) {
            memberSpec = (await deps.listAgentSpecs()).find((entry) => entry.id === recipient);
            if (memberSpec !== undefined && memberSpec.type !== 'a2a') {
                await memberSession.start(memberSpec);
            }
        }
        // G66 R1 (resume): the run id of the drain's invoke exit keys the run→session
        // mapping the observer writes, so the NEXT drain can resume that session.
        let lastExitRunId: string | undefined;
        bus.on('agent.invoke.exit', (event) => {
            if (event === null || typeof event !== 'object') return;
            const record = event as { correlation?: { runId?: string }; runId?: string };
            const runId = record.correlation?.runId ?? record.runId;
            if (runId !== undefined) lastExitRunId = runId;
        });

        let iteration = 0;

        /**
         * One drain → execute → settle pass (G71 R1/R4). Returns whether anything ran, so the
         * caller can decide between a fresh idle hold and a reset one.
         *
         * A batch carrying a dispatch key runs through `svc.run` even for a
         * persistent member: that is the only path that writes the `coordination_runs` receipt
         * 1073's dispatcher waits on — a stdin-accepted send writes none. Unkeyed
         * conversational traffic keeps the stdin path (0831's acceptance-is-delivery contract).
         */
        const runDrain = async (opts: { replyInstruction?: boolean } = {}): Promise<boolean> => {
            const {
                prompt,
                flags: rewritten,
                claimed,
                requestKeys,
            } = targetMessageId !== undefined
                ? await claimTargetMessage(deps.getDb, recipient, flags, targetMessageId)
                : await deps.drain({ ...flags, drain: true, ...(owner === null ? { singleMessage: true } : {}) });
            if (prompt === undefined) return false;
            // Reset per iteration: each drain is an independent delivery attempt.
            invocationStarted = false;
            lastExitRunId = undefined;
            const keyed = (requestKeys ?? []).some((key) => typeof key === 'string' && key.length > 0);
            const body = opts.replyInstruction === true ? `${prompt}\n\n${ORCHESTRATOR_REPLY_INSTRUCTION}` : prompt;
            const ledger = await deps.attachLedger(bus);
            let drainFailed: boolean;
            let stopHeartbeat: (() => void) | undefined;
            let stopCancelPoll: (() => void) | undefined;
            // A requested cancel is a DELIVERED run (1422 R5): it must settle `accepted`, or the
            // release would redeliver it ahead of the member's next queued request.
            let cancelRequested: boolean = false;
            try {
                if (memberSpec?.type === 'a2a') {
                    if (deps.a2aTurn === undefined) {
                        deps.error(`member ${recipient}: A2A turn service is not wired`);
                        drainFailed = true;
                    } else {
                        const results = await deps.a2aTurn(claimed, {
                            work: {
                                ...(typeof rewritten.expectFile === 'string'
                                    ? { expectFile: rewritten.expectFile }
                                    : {}),
                                ...(typeof rewritten.expectFiles === 'string'
                                    ? { expectFiles: [rewritten.expectFiles] }
                                    : {}),
                                ...(rewritten.requireDiff === true ? { requireDiff: true } : {}),
                                ...(typeof rewritten.ownedSections === 'string'
                                    ? { ownedSections: [rewritten.ownedSections] }
                                    : {}),
                            },
                        });
                        // A not-started turn wrote nothing, so it never counts as an invocation; a
                        // failed or canceled one is the drain's failure (ADR-126 A4 vocabulary).
                        invocationStarted = results.some((result) => !notStartedOutcome(result));
                        drainFailed = results.some((result) => failedOutcome(result) || notStartedOutcome(result));
                        for (const result of results) {
                            if (result.output !== undefined && result.output !== '') deps.write(result.output);
                        }
                    }
                } else if (!keyed && memberSession.mode === 'persistent' && memberSpec !== undefined) {
                    // G66 R2: one long-lived member process for the loop's
                    // lifetime — each drained prompt is injected through its
                    // stdin. A successful send IS the delivery acceptance
                    // (0831): the prompt reached the agent, so the claimed
                    // rows settle delivered, never redelivered (R5).
                    try {
                        const process = await memberSession.ensureProcess(memberSpec);
                        const sent = await process.send(body);
                        if (!sent.ok) {
                            // 0831: a not-accepted send is a never-started
                            // delivery — report it like the one-shot path
                            // reports a failed spawn, then release below.
                            deps.error('member session: drain delivery failed: stdin send not accepted');
                        }
                        invocationStarted = sent.ok;
                        drainFailed = !sent.ok;
                    } catch (error) {
                        drainFailed = true;
                        deps.error(
                            `member session: drain delivery failed: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                } else {
                    // R2: a keyed run holds the write slot, so the member heartbeats it
                    // for the run's duration. An unkeyed batch claims no slot.
                    // G76 1341: lane mode runs the keyed attempt in its lane, derived from the
                    // request key — the write claim is keyed by the lane realpath.
                    const firstKey = requestKeys?.[0];
                    const firstClaim = claimed[0];
                    const a2aMessage =
                        firstClaim !== undefined && firstKey?.startsWith('a2a:')
                            ? await new InboxService({ getDb: deps.getDb }).get(firstClaim.id)
                            : null;
                    // G85 1685: one claimed row with a stored SpurOp carries that message's
                    // operation context (the inbox message id IS the operation id); a turn that
                    // merges several messages gets none.
                    const claimedRow =
                        claimed.length === 1 && firstClaim !== undefined
                            ? await new InboxService({ getDb: deps.getDb }).get(firstClaim.id)
                            : null;
                    const storedOp = parseStoredSpurOp(claimedRow?.op ?? null);
                    const operationFlag =
                        claimedRow !== null && storedOp !== null
                            ? JSON.stringify({
                                  operationId: claimedRow.id,
                                  op: `${storedOp.type}.${storedOp.action}`,
                                  target: storedOp.id,
                                  origin: /^fleet:task:/.test(claimedRow.requestKey ?? '') ? 'gtd' : 'a2a',
                                  caller: claimedRow.fromId ?? 'operator',
                              })
                            : undefined;
                    const isA2aRequest =
                        (firstKey?.startsWith(`a2a:${recipient}:`) === true ||
                            firstKey?.startsWith('a2a::') === true) &&
                        a2aMessage?.fromId === 'a2a';
                    const isA2a = declaration?.maxWriters !== undefined && isA2aRequest;
                    const taskLane = keyed && firstKey ? laneForRequestKey(projectPath, declaration, firstKey) : null;
                    const a2aLane =
                        isA2a && declaration?.maxWriters !== undefined
                            ? await a2aMemberLane(
                                  projectPath,
                                  declaration,
                                  (await fleet.memberAddresses(projectPath)).find(
                                      (member) => member.instanceId === recipient,
                                  )?.localId,
                              )
                            : null;
                    const lane = taskLane ?? a2aLane?.cwd ?? null;
                    const laneCwd =
                        lane !== null && (await createNodeFileSystem(lane).exists(lane))
                            ? normalizeProjectPath(lane)
                            : null;
                    if ((taskLane !== null || isA2a) && laneCwd === null) {
                        deps.error(
                            `member ${recipient}: write lane ${lane ?? 'for the A2A request'} is missing; request not started`,
                        );
                        drainFailed = true;
                        return false;
                    }
                    const writerBase = parseStoredSpurOp(a2aMessage?.op ?? null)?.payload?.vars?.gtdWriterBase;
                    if (
                        writerBase !== undefined &&
                        (!isA2aRequest ||
                            laneCwd === null ||
                            (await readWriterGit(laneCwd, ['rev-parse', 'HEAD'])) !== writerBase ||
                            (await readWriterGit(laneCwd, ['status', '--porcelain'])) !== '')
                    ) {
                        deps.error(`member ${recipient}: GTD writer lane must start clean at the requested base`);
                        drainFailed = true;
                        return false;
                    }
                    if (keyed) {
                        stopHeartbeat = createWriteSlotHeartbeat({
                            projectPath: isA2a ? projectPath : (laneCwd ?? projectPath),
                            recipient,
                            getDb: deps.getDb,
                        });
                    }
                    // 1076 R2/R3 (ADR-132): a keyed run OWNS its id, so the durable record, the
                    // coordination row, the lineage edge and the live frame tags all name the same
                    // run. AgentService reads `run-id` from the flags; the supervisor is told the
                    // same id for as long as the run is live.
                    const runId = keyed ? randomUUID() : undefined;
                    if (runId !== undefined) deps.setSupervisorRun?.(recipient, runId);
                    // 1422 R2: a keyed run watches its OWN cancel marker. Aborting the controller is
                    // the whole cancel mechanism — the executor turns it into a process-group kill
                    // (ts-runtime), so the member loop, the slot heartbeat and the next claim survive.
                    const cancelController = runId === undefined ? undefined : new AbortController();
                    if (runId !== undefined && cancelController !== undefined) {
                        stopCancelPoll = startCancelPoll({
                            projectPath,
                            runId,
                            controller: cancelController,
                            onRequested: () => {
                                cancelRequested = true;
                            },
                        });
                    }
                    // Task 1273: one execution identity per keyed run — every phase mark
                    // (claim → lifecycle → contract) joins by the same (runId, executionId).
                    const executionId = keyed ? randomUUID() : undefined;
                    if (runId !== undefined && executionId !== undefined) {
                        emitPhase('claim', {
                            phase: 'claim',
                            runId,
                            executionId,
                            at: new Date().toISOString(),
                            member: recipient,
                            // Task 1273: singular first key (metadata-only retention has no arrays) —
                            // the KPI driver attributes the trial by matching the wbs in this key.
                            key: requestKeys?.[0],
                        });
                    }
                    try {
                        if (runId !== undefined && laneCwd !== null && a2aLane !== null) {
                            const fs = createNodeFileSystem(projectPath);
                            const receiptDir = join(projectPath, '.spur', 'run', runId);
                            await fs.ensureDir(receiptDir);
                            await fs.writeFile(join(receiptDir, 'a2a-branch'), `${a2aLane.branch}\n`);
                        }
                        // G66 R1: resume mode re-opens the previous drain's session;
                        // one-shot keeps today's fresh process (R3's warning already
                        // fired once at loop start).
                        const baseFlags = {
                            ...rewritten,
                            ...(laneCwd !== null ? { cwd: laneCwd } : {}),
                            ...(runId !== undefined ? { 'run-id': runId } : {}),
                            ...(executionId !== undefined ? { 'execution-id': executionId } : {}),
                            ...(operationFlag !== undefined ? { operation: operationFlag } : {}),
                        };
                        const drainFlags =
                            memberSession.mode === 'resume' && memberSession.id !== undefined
                                ? { ...baseFlags, 'session-id': memberSession.id }
                                : baseFlags;
                        // Task 1275: the per-drain warm-turn dispatcher. The SESSION is
                        // loop-lifetime (held by `memberSession`); this object is fresh per drain
                        // and only reads the slot. `TURN_SESSION_DRIVERS` now registers claude
                        // (1276), pi (1277) and codex (1278); any other agent still gets
                        // `unsupported-agent` from openTurnSession and every keyed run falls back by name.
                        // Task 1558 R2: baseline-first. The warm dispatcher exists only when the caller
                        // INJECTED a pool — ordinary loops run the CLI/resume executor, so the
                        // loop-lifetime member session is never an implicit warm holder.
                        const turn =
                            deps.warmPool !== undefined &&
                            runId !== undefined &&
                            a2aLane === null &&
                            targetMessageId === undefined
                                ? createWarmTurnDispatcher({
                                      openSession: (agent, policy) => {
                                          // Explicit pool callers may inject a runner; otherwise use the executor's SDK default.
                                          const runner = runDeps?.runner ?? new AiRunner();
                                          // SAFETY: eligibility (fresh-roles + driver qualification)
                                          // already ran on this agent; ts-ai-runner's AgentName is a
                                          // template-literal refinement of the same runtime string.
                                          if (agent === 'pi') {
                                              return runner.openTurnSession('pi', { policy, driver: piMemberDriver() });
                                          }
                                          return runner.openTurnSession(agent as AgentName, { policy });
                                      },
                                      holder: warmPoolHolder(
                                          deps.warmPool,
                                          {
                                              memberId: recipient,
                                              workspace: normalizeProjectPath(deps.cwd),
                                              role: 'member',
                                              policyDigest: 'loop-default',
                                          },
                                          {
                                              memberId: recipient,
                                              ownerEpoch: owner?.ownerEpoch ?? 0,
                                              occupantGeneration: turnGeneration,
                                          },
                                      ) as unknown as typeof memberSession,
                                      binding: {
                                          memberId: recipient,
                                          ownerEpoch: owner?.ownerEpoch ?? 0,
                                          occupantGeneration: turnGeneration,
                                      },
                                      freshRoles: FRESH_SESSION_ROLES,
                                      diagnose: ({ event, reason, turn: receipt }) => {
                                          // Diagnostic evidence is best-effort; a failed insert
                                          // must never fail the drain (R4: evidence, never gate).
                                          void (async () => {
                                              try {
                                                  await new SystemEventDao(await deps.getDb()).insert({
                                                      id: randomUUID(),
                                                      event_name: event,
                                                      occurred_at: new Date().toISOString(),
                                                      actor: recipient,
                                                      payload_json: JSON.stringify({ reason, turn: receipt }),
                                                  });
                                              } catch {
                                                  /* stale-turn evidence is dropped, never promoted */
                                              }
                                          })();
                                      },
                                  })
                                : undefined;
                        const workResult =
                            claimed.length === 1 &&
                            requestKeys?.length === 1 &&
                            requestKeys[0] &&
                            !requestKeys[0].startsWith('a2a:')
                                ? await runFleetWorkItem({
                                      lane: { projectPath, fleet: declaration },
                                      cwd: deps.cwd,
                                      recipient,
                                      key: requestKeys[0],
                                      messageId: claimed[0]?.id ?? '',
                                      flags: drainFlags,
                                      service: svc,
                                      runDeps: cancelController
                                          ? { ...runDeps, signal: cancelController.signal }
                                          : runDeps,
                                      getDb: deps.getDb,
                                      ...(deps.memberWorkflow === undefined
                                          ? {}
                                          : { memberWorkflow: deps.memberWorkflow }),
                                      emitPhase,
                                      ...(turn !== undefined ? { turn } : {}),
                                  })
                                : null;
                        if (workResult !== null) {
                            invocationStarted = true;
                            drainFailed = !workResult.ok;
                        } else {
                            let exitCode: number | undefined;
                            let capturedAnswer = '';
                            try {
                                const svcWithCapture = svc as typeof svc & Partial<Pick<AgentService, 'runCapture'>>;
                                if (isA2aRequest && typeof svcWithCapture.runCapture === 'function') {
                                    const captured = await svcWithCapture.runCapture(body, drainFlags, {
                                        ...runDeps,
                                        ...(turn !== undefined ? { dispatchTurn: turn.dispatchTurn } : {}),
                                        ...(cancelController !== undefined ? { signal: cancelController.signal } : {}),
                                    });
                                    exitCode = captured.exitCode;
                                    capturedAnswer = captured.answer;
                                } else {
                                    exitCode = await svc.run(body, drainFlags, {
                                        ...runDeps,
                                        ...(turn !== undefined ? { dispatchTurn: turn.dispatchTurn } : {}),
                                        ...(cancelController !== undefined ? { signal: cancelController.signal } : {}),
                                    });
                                }
                            } finally {
                                // Same turn receipt a work-item drain records (fleet-work-item.ts), so a
                                // plain keyed task turn is provably warm or names its fallback.
                                const settled = turn?.lastTurn();
                                // A warm turn spawns nothing, so no `agent.invoke.start` marks it; it
                                // reached the worker, and releasing the claim would replay its writes.
                                if (settled?.mode === 'warm') invocationStarted = true;
                                if (settled !== undefined && runId !== undefined) {
                                    emitPhase('turn-settled', {
                                        phase: 'turn-settled',
                                        runId,
                                        ...(executionId !== undefined ? { executionId } : {}),
                                        at: new Date().toISOString(),
                                        turn: settled,
                                    });
                                }
                            }
                            drainFailed = exitCode !== 0 || !invocationStarted;
                            if (!drainFailed && writerBase !== undefined && runId !== undefined && laneCwd !== null) {
                                const branch = await readWriterGit(laneCwd, ['branch', '--show-current']);
                                const receipt = remoteWriterReceipt({
                                    branch,
                                    base: writerBase,
                                    commit: await readWriterGit(laneCwd, ['rev-parse', 'HEAD']),
                                    executor: rewritten.agent,
                                });
                                if (
                                    receipt === undefined ||
                                    branch !== a2aLane?.branch ||
                                    (await readWriterGit(laneCwd, ['status', '--porcelain'])) !== ''
                                ) {
                                    drainFailed = true;
                                    deps.error(`member ${recipient}: GTD writer did not leave a clean committed lane`);
                                } else {
                                    const fs = createNodeFileSystem(projectPath);
                                    const dir = join(projectPath, '.spur', 'run', runId, 'artifacts');
                                    await fs.ensureDir(dir);
                                    const path = join(dir, `${REMOTE_WRITER_ARTIFACT}.json`);
                                    const tmp = uniqueTempPath(path, 'writer');
                                    await fs.writeFile(tmp, JSON.stringify(receipt));
                                    await fs.rename(tmp, path);
                                }
                            }
                            if (
                                isA2aRequest &&
                                firstClaim !== undefined &&
                                !drainFailed &&
                                capturedAnswer.trim() !== ''
                            ) {
                                await new InboxService({ getDb: deps.getDb }).reply(
                                    firstClaim.id,
                                    recipient,
                                    capturedAnswer.trim(),
                                );
                            }
                            if (runId !== undefined && exitCode !== undefined && exitCode !== 0) {
                                const fs = createNodeFileSystem(projectPath);
                                const receiptDir = join(projectPath, '.spur', 'run', runId);
                                await fs.ensureDir(receiptDir);
                                await fs.writeFile(
                                    join(receiptDir, 'exit.json'),
                                    JSON.stringify({
                                        exitCode,
                                        ...(exitCode === 124 ? { reason: 'timeout' } : {}),
                                    }),
                                );
                            }
                        }
                    } finally {
                        stopCancelPoll?.();
                        if (runId !== undefined) deps.setSupervisorRun?.(recipient, undefined);
                    }
                }
            } finally {
                stopHeartbeat?.();
                // 0831 R4: settle even on abort; the loop keeps iterating either
                // way — a released row redelivers on the next drain.
                // A cancel request settles the row delivered: the member was told to stop this run,
                // not to lose it — releasing it would replay the work ahead of the next request.
                await deps.settle(claimed, invocationStarted || cancelRequested ? 'accepted' : 'not-started');
                await ledger.flush();
                ledger.unsubscribe();
            }
            // G66 R4/R7: the service owns the consecutive-failed-drain budget
            // (poisoned-session reset) and the resume-id capture (R1).
            await memberSession.recordDrain(drainFailed, lastExitRunId);
            return true;
        };

        if (targetMessageId !== undefined) {
            await runDrain();
            return 0;
        }

        while (
            !ownershipLost &&
            !runtime.signal?.aborted &&
            (runtime.maxIterations === undefined || iteration < runtime.maxIterations)
        ) {
            const waitSignal =
                runtime.signal === undefined ? wakeNow.signal : AbortSignal.any([runtime.signal, wakeNow.signal]);
            const wake = await waitForWake(wakeDao as SystemEventDao, cursor, pollMs, waitSignal);
            if (wakeNow.signal.aborted) wakeNow = new AbortController();
            cursor = wake.sequence;
            if (runtime.signal?.aborted) break;
            const fleetDeclared = (await fleet.load(deps.cwd)) !== null;
            if (fleetDeclared && owner !== null) {
                strategyRuntime ??= await deps.makeStrategyRuntime(emitPhase);
                const ledger = await deps.attachLedger(bus);
                try {
                    // G71 R4: the orchestrator answers its inbox on the same path as a member's
                    // drain; the DETERMINISTIC strategy tick decides dispatch (D2: the LLM never
                    // does). 1274: the drain starts here but is not awaited (see `conversation`).
                    //
                    // A throwing drain (inbox DB error) must not take the orchestrator down: an
                    // orchestrator outage stops dispatch for the whole project. Log and keep the
                    // wake loop alive — the tick still runs, and the next wake retries the drain.
                    if (conversation === undefined) {
                        wokeDuringConversation = false;
                        conversation = runDrain({ replyInstruction: true })
                            .then(
                                () => undefined,
                                (error: unknown) => {
                                    deps.error(
                                        `orchestrator drain failed: ${error instanceof Error ? error.message : String(error)}`,
                                    );
                                },
                            )
                            .finally(() => {
                                conversation = undefined;
                                if (wokeDuringConversation) wakeNow.abort();
                            });
                    } else {
                        wokeDuringConversation = true;
                    }
                    // G71 R1/R3: settle, then dispatch — both non-blocking. Member work
                    // never runs in the orchestrator process; the receipt is completion.
                    await strategyRuntime.observe(projectPath, { ownerEpoch: owner.ownerEpoch });
                    const ticked = await strategyRuntime.tick(projectPath, {
                        ownerEpoch: owner.ownerEpoch,
                        orchestratorId: recipient,
                    });
                    // Only a wake that dispatched nothing is an idle hold; a dispatch is
                    // work, and the next idle stretch records its own hold row.
                    lastHoldKey =
                        ticked.dispatched.length === 0
                            ? await recordIdleHold(deps, recipient, wake.source, lastHoldKey)
                            : '';
                } finally {
                    await ledger.flush();
                    ledger.unsubscribe();
                }
                iteration++;
                continue;
            }
            // G71 R1: EVERY member loop drains. The fleet bypass that only recorded an idle
            // hold (C1) is deleted, so messages addressed to a member are actually consumed;
            // the hold describes an idle stretch, never a skipped inbox (R3).
            const drained = await runDrain();
            lastHoldKey = drained ? '' : await recordIdleHold(deps, recipient, wake.source, lastHoldKey);
            iteration++;
        }
        return ownershipLost ? 2 : 0;
    } finally {
        // 1274 R3: shutdown bounds the in-flight conversation too — wait for it to settle its
        // claimed rows, but never let a hung chat turn hold the owner claim past the grace.
        if (conversation !== undefined) {
            const graceMs = runtime.conversationShutdownGraceMs ?? ORCHESTRATOR_CONVERSATION_SHUTDOWN_GRACE_MS;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const settled = await Promise.race([
                conversation.then(() => true),
                new Promise<false>((resolve) => {
                    timer = setTimeout(() => resolve(false), graceMs);
                }),
            ]);
            clearTimeout(timer);
            if (!settled) {
                deps.error(
                    `orchestrator conversation still running after ${graceMs}ms at shutdown; releasing ownership`,
                );
            }
        }
        // G66 R4 / G71 R3: a persistent member's process IS its session, so loop shutdown
        // resets it (the next start opens a fresh one). A RESUME member keeps its id — the
        // whole point of `resume` is that a restart re-opens the same conversation, and the
        // id is seeded back from the ledger on the next start.
        if (memberSession.mode === 'persistent' && memberSession.hasLiveState()) {
            await memberSession.reset('operator').catch(() => undefined);
        }
        // Task 1275: the warm turn session is loop-lifetime and dies with the loop in ANY mode —
        // a resume member keeps its id but never its warm worker. `closeTurnSession` never throws.
        await memberSession.closeTurnSession();
        // G71 R1: no orphan standby heartbeat outlives the loop that owns the lease.
        strategyRuntime?.stop();
        if (ownerTimer !== undefined) clearInterval(ownerTimer);
        await renewal;
        if (owner) await claims.release(projectPath, 'orchestrator', recipient, owner.ownerEpoch);
    }
}
