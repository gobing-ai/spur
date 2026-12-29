import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { type FleetStrategy, getEnvVar } from '@gobing-ai/spur-config';
import {
    CoordinationRunDao,
    type DbAdapter,
    type MemberLifecycleState,
    ProjectClaimDao,
    ProjectStrategyDao,
    readLifecycle,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { freshReviewerAvailable } from '../workflow/fleet-dispatch';
import { declaredTaskFiles } from '../workflow/plan-projection';
import {
    type A2aTaskOutcome,
    completedOutcome,
    failedOutcome,
    isTerminalTaskState,
    notStartedOutcome,
    unknownOutcome,
} from './a2a-task-mapping';
import type { A2aTaskService } from './a2a-task-service';
import { DeliveryReconciler, type UnresolvedDelivery } from './delivery-reconciler';
import {
    FleetIntegrationQueue,
    type IntegrationCandidate,
    type IntegrationGateVerdict,
} from './fleet-integration-queue';
import type { FleetService, OrchestratorBinding, ResolvedFleetMember } from './fleet-service';
import { type InboxMessage, InboxService } from './inbox-service';
import { normalizeProjectPath } from './project-registry';
import { readWriterGit, remoteWriterBinding, remoteWriterReceiptOf } from './remote-writer-receipt';
import { acceptsRow, findSpurOpRow, parseStoredSpurOp, renderSpurOp, SPUR_OP_SCHEMA_ID, type SpurOp } from './spur-op';
import { assertTaskDispatchUnclaimed } from './task-claim-service';
import type { TaskService, TaskSummary } from './task-service';
import { isProjectLane, type LaneAttemptState, WorktreeLaneService } from './worktree-lane-service';
import { type DispatchDecision, WRITE_SLOT_TTL_MS, WriteSlotService } from './write-slot-service';

// ---------------------------------------------------------------------------
// Frozen vocabulary (0838, feature G62 — persisted rest/GTD strategy runtime)
// ---------------------------------------------------------------------------

/**
 * The closed strategy set (R5): adding a name is a typed code change, not a plugin.
 * Derived from the config tuple (0858 R1) — `agent.fleet.strategy` validates against
 * the same list, so the two surfaces cannot drift into different vocabularies.
 */
export type StrategyName = FleetStrategy;

/** An unconfigured project starts NOTHING (Q&A — CLOSED): the default is `rest`. */
export const DEFAULT_STRATEGY: StrategyName = 'rest';

/** The "authorized" carrier (Q&A — CLOSED): the task tag `fleet:auto`. Default is never-dispatch. */
export const FLEET_AUTO_TAG = 'fleet:auto';
/** Definitive dispatches of a still-todo task before GTD stops retrying it. */
export const MAX_DISPATCH_ATTEMPTS = 3;

/** Ambiguous message ids named in one `fleet.idle-hold` detail; the rest are counted (bounded payload). */
const MAX_HOLD_DETAIL_IDS = 5;

/**
 * The keyed-dispatch prefix a task's attempts live under (G71 R1). The attempt number
 * is the trailing segment, so the prefix is an exact filter and the suffix an ordinal.
 */
export const FLEET_TASK_KEY_PREFIX = 'fleet:task:';

/** The full attempt-key prefix for one task: `fleet:task:<wbs>:`. */
export function fleetTaskKeyPrefix(wbs: string): string {
    return `${FLEET_TASK_KEY_PREFIX}${wbs}:`;
}

/**
 * Why a candidate was not dispatched (R4). Deliberately DISTINCT from G61
 * 0834's `HoldReason` — that one is delivery state, this is dispatch state;
 * one shared union would re-conflate the separation G61 exists to preserve.
 */
/** The write-pilot priorities: P0 and P1 tasks open a lane whose result must be certifiable. */
const WRITE_PILOT_PRIORITIES: readonly string[] = ['P0', 'P1'];

/** True for a task whose write lane needs a fresh, distinct-profile reviewer (1586 R2). */
function isWritePilotPriority(candidate: { frontmatter?: Record<string, unknown> }): boolean {
    const priority = candidate.frontmatter?.priority;
    return typeof priority === 'string' && WRITE_PILOT_PRIORITIES.includes(priority);
}

function exactCommitReviewer(members: ResolvedFleetMember[], executor?: string): ResolvedFleetMember | undefined {
    const review = findSpurOpRow('stage', 'run');
    return members.find(
        (member) =>
            member.a2a === undefined &&
            member.project === undefined &&
            member.executor !== '' &&
            review !== undefined &&
            acceptsRow(member.accepts, review) &&
            freshReviewerAvailable([member], executor === undefined ? undefined : { executor }).ok,
    );
}

/** The reason a strategy kept a task out of the dispatch queue. */
export type DispatchHoldReason =
    | 'unauthorized'
    | 'not-ready'
    | 'unmet-dependency'
    | 'no-idle-instance'
    /**
     * G84 1581 R3: every remaining member's `accepts` allowlist excludes the dispatched row;
     * detail names the member and `<type>.<action>`.
     */
    | 'member-does-not-accept'
    /**
     * G84 1586 R2: a P0/P1 task would claim a lane whose coder has no fresh, distinct-profile
     * reviewer to judge the result; detail names each candidate and why it failed.
     */
    | 'reviewer-unavailable'
    | 'executor-unavailable'
    /**
     * The member reported `blocked` through its host hooks (G73 R3, task 1080): it is
     * waiting on a human, so dispatch would queue work behind an operator prompt.
     */
    | 'member-blocked'
    | 'rest-after-drain'
    /**
     * A keyed dispatch has no definite receipt yet (G71 R1): the member may still be
     * working, so nothing new may be dispatched. Never a reason to retry or to fail.
     */
    | 'dispatch-in-flight'
    /** Lane mode (G76 1341): lanes in use reached `agent.fleet.maxWriters`; detail `<inUse>/<max>`. */
    | 'writer-cap'
    /**
     * Lane mode (G76 1341, 1746): a declared file is shared with an in-flight lane, or either
     * side has no usable file declaration (unknown footprint); detail `<wbs> <path>` or
     * `<wbs> has no usable file declaration`.
     */
    | 'file-overlap'
    /**
     * G76 1342: a prerequisite finished its pipeline but its lane has not landed, so the code it
     * produced is not on the base yet; detail names the prerequisite wbs.
     */
    | 'awaiting-integration'
    /**
     * G76 1342: this task's lane was retained on a rebase conflict and waits for the operator;
     * detail carries `<lane path> <branch>`.
     */
    | 'integration-conflict';

/**
 * One candidate's latest keyed dispatch attempt (G71 R1). `receipt` is absent while the
 * attempt has no DEFINITE receipt — pending, claimed, running, or `outcome-unknown`, all of
 * which keep the dispatch in flight because the work may still happen (R2).
 */
export interface DispatchAttemptState {
    /** Attempt number of the latest keyed dispatch (the trailing `:<n>` in its request key). */
    attempt: number;
    receipt?: 'completed' | 'failed' | 'not-started';
}

/** One skipped candidate with its actionable hold reason (R4) — never a silent skip. */
export interface DispatchHold {
    wbs: string;
    reason: DispatchHoldReason;
    detail?: string;
}

/** Everything a strategy sees — assembled by {@link StrategyRuntime.selectNext}, never the strategy. */
export interface StrategyContext {
    projectPath: string;
    strategyVersion: number;
    /** From the live orchestrator claim (0836); 0 when none is live (fences every claim). */
    ownerEpoch: number;
    /**
     * Latest accepted lifecycle state per member instanceId (G73 R3, task 1080) —
     * assembled by {@link StrategyRuntime} from the `agent.lifecycle.changed`
     * ledger (the same rows the Board renders). A `blocked` member is never
     * allocated; the strategy stays pure and does no I/O for this map.
     */
    memberLifecycle: ReadonlyMap<string, MemberLifecycleState>;
    candidates: TaskSummary[];
    /** Enabled fleet members (0835) not currently holding a run (the live write-slot holder). */
    idleInstances: ResolvedFleetMember[];
    /** Every enabled member (idle or not) — reviewer eligibility is a roster question (1586 R2). */
    members?: ResolvedFleetMember[];
    remoteWriters?: ReadonlySet<string>;
    /**
     * Injected dependency readiness (Q&A — CLOSED, sourced from
     * `TaskCheckService.firstBlockingPrerequisite` ← task-check.ts L4 rule):
     * null = satisfied, else the blocking wbs. The strategy never parses
     * `dependencies[]` itself.
     */
    dependencyBlocked: (wbs: string) => string | null;
    ready?: (wbs: string) => boolean;
    /**
     * Latest keyed dispatch attempt per candidate wbs (G71 R1). Absent = never
     * dispatched. Assembled by {@link StrategyRuntime} from the inbox request keys;
     * the strategy itself does no I/O — this is what keeps `select` pure.
     */
    dispatchAttempts: ReadonlyMap<string, DispatchAttemptState>;
    /**
     * Lane admission (G76 1341). Absent = the legacy single-writer path (one in-flight
     * attempt holds everything). Present: in-flight lanes with their declared files, the
     * cap, and each candidate's declared files (`declaredTaskFiles`, resolved by the runtime).
     * An empty file list means an unknown footprint (1746).
     */
    lanes?: {
        maxWriters: number;
        inUse: Array<{ wbs: string; files: string[] }>;
        filesOf: (wbs: string) => string[];
        /**
         * G76 1342 landing admission: the first prerequisite with a success receipt and no
         * `fleet.task.integrated` event, or null. Landing state only — never corpus status.
         */
        awaitingIntegration?: (wbs: string) => string | null;
        /** G76 1342: this task's lane retained on a rebase conflict (`integration-conflict`). */
        conflictOf?: (wbs: string) => { path: string; branch: string } | null;
    };
}

/** The strategy's whole output: decisions to dispatch, holds for everything skipped. */
export interface StrategyResult {
    decisions: DispatchDecision[];
    holds: DispatchHold[];
}

/** Options for selecting work without changing persisted runtime state. */
export interface SelectNextOptions {
    /** Read-only callers must not persist defaults or reconcile delivery rows. */
    readOnly?: boolean;
}

/**
 * R5's declared extension point: a frozen `Record<StrategyName, Strategy>`
 * literal. No loader, no discovery, no dynamic `import()` — a third strategy
 * is a code change, which is what keeps the closed `StrategyName` union honest.
 */
export interface Strategy {
    readonly name: StrategyName;
    select(ctx: StrategyContext): StrategyResult;
}

/**
 * `rest` (R2): accepts input, starts nothing — including previously queued
 * assignments that have not started — and lets running work finish. One
 * `rest-after-drain` hold PER candidate (a global flag would hide which work
 * is being held). It does not touch messages, does not cancel running work,
 * and does not release a held write slot: the slot is released by the run's own
 * completion or TTL expiry (0837).
 */
export const restStrategy: Strategy = {
    name: 'rest',
    select: (ctx) => ({
        decisions: [],
        holds: ctx.candidates.map((c) => ({ wbs: c.wbs, reason: 'rest-after-drain' as const })),
    }),
};

/**
 * `gtd` (R3, R4): selects already-authorized eligible work within the existing
 * gates. Per candidate, evaluated in this order, first failure recorded as the
 * hold and the candidate skipped: (1) no `fleet:auto` tag → `unauthorized`;
 * (2) status ≠ todo → `not-ready`; (3) injected dependency gate →
 * `unmet-dependency`; (4) the only member that could take it is `blocked` →
 * `member-blocked`; (5) no idle instance → `no-idle-instance`; (6) the chosen
 * instance's executor unresolved → `executor-unavailable`. Candidates sort by
 * `priority` ascending as a string (the existing P0<P1<… vocabulary; a missing
 * priority sorts last under the sentinel `'P9'`) then by wbs ascending before
 * allocating capacity, and
 * carry `strategyVersion` + `ownerEpoch` for 0837's fences. Never advances,
 * transitions, or verifies a task — `task-pipeline.yaml` owns advancement.
 */
export const gtdStrategy: Strategy = {
    name: 'gtd',
    select: (ctx) => {
        const decisions: DispatchDecision[] = [];
        const holds: DispatchHold[] = [];
        // G73 R3 (1080): a member blocked on a human is unavailable — its process is
        // alive, so only the reported lifecycle can say so. Blocked members stay in the
        // context (never silently dropped) so the miss reports `member-blocked`, not a
        // generic `no-idle-instance`.
        const blockedIdle = ctx.idleInstances.filter(
            (member) => ctx.memberLifecycle.get(member.instanceId) === 'blocked',
        );
        const idle = ctx.idleInstances.filter((member) => ctx.memberLifecycle.get(member.instanceId) !== 'blocked');
        // 1581 R3: GTD dispatches a task.run op, so a member whose `accepts` allowlist excludes it
        // is not a candidate — and the hold names who was skipped rather than reporting "no idle".
        const runRow = findSpurOpRow('task', 'run');
        const acceptsRun = (member: (typeof idle)[number]): boolean =>
            runRow === undefined || acceptsRow(member.accepts, runRow);
        const accepts = (member: ResolvedFleetMember, candidate: TaskSummary): boolean => {
            const assignee = candidate.frontmatter.assignee;
            return typeof assignee === 'string' && assignee !== ''
                ? member.instanceId === assignee
                : member.a2a === undefined &&
                      member.project === undefined &&
                      (member.role === undefined || member.role === 'coder');
        };
        // G71 R1: one in-flight keyed dispatch blocks every NEW write dispatch — the
        // single write slot is held by that member until a definite receipt lands.
        const inFlight = [...ctx.dispatchAttempts.entries()]
            .filter(([, state]) => state.receipt === undefined)
            .map(([wbs, state]) => `${wbs} (attempt ${state.attempt})`);
        const lanes = ctx.lanes;
        const inUse = [...(lanes?.inUse ?? [])];
        const priorityOf = (c: TaskSummary): string => {
            const p = c.frontmatter.priority;
            return typeof p === 'string' && p !== '' ? p : 'P9';
        };
        // Allocate scarce instances in dispatch order, not corpus order.
        const candidates = [...ctx.candidates].sort(
            (a, b) => priorityOf(a).localeCompare(priorityOf(b)) || a.wbs.localeCompare(b.wbs),
        );
        for (const candidate of candidates) {
            const hold = (reason: DispatchHoldReason, detail?: string): void => {
                holds.push({ wbs: candidate.wbs, reason, ...(detail !== undefined && { detail }) });
            };
            // 1. authorization — the `fleet:auto` tag, nothing else (never status, never inference).
            const tags = candidate.frontmatter.tags;
            if (!Array.isArray(tags) || !tags.includes(FLEET_AUTO_TAG)) {
                hold('unauthorized');
                continue;
            }
            // 2. readiness — dispatch readiness, not refine-readiness. G71 R1: wip is a
            //    candidate too (the work was interrupted), everything else is not.
            if ((candidate.status !== 'todo' && candidate.status !== 'wip') || ctx.ready?.(candidate.wbs) === false) {
                hold('not-ready');
                continue;
            }
            // 3. dependencies — the injected L4 rule, never a second parse here.
            const blocking = ctx.dependencyBlocked(candidate.wbs);
            if (blocking !== null) {
                hold('unmet-dependency', blocking);
                continue;
            }
            // 3a. Landing admission (G76 1342). A prerequisite that finished but has not landed
            //     produced no base-ref code yet, so dispatching on corpus status alone would build
            //     on a tree that does not exist. A lane retained on a rebase conflict likewise
            //     waits for the operator: its next attempt is a new lane, never a silent retry.
            const notLanded = lanes?.awaitingIntegration?.(candidate.wbs) ?? null;
            if (notLanded !== null) {
                hold('awaiting-integration', notLanded);
                continue;
            }
            const conflicted = lanes?.conflictOf?.(candidate.wbs) ?? null;
            if (conflicted !== null) {
                hold('integration-conflict', `${conflicted.path} ${conflicted.branch}`);
                continue;
            }
            // 3b. dispatch freshness + in-flight exclusivity (G71 R1). The candidate's
            //     OWN in-flight attempt is named first so the hold reads specifically;
            //     any other in-flight attempt then blocks this candidate too.
            const attempt = ctx.dispatchAttempts.get(candidate.wbs);
            if (attempt !== undefined && attempt.receipt === undefined) {
                hold('dispatch-in-flight', `attempt ${attempt.attempt} has no terminal receipt yet`);
                continue;
            }
            // 3c. Lane mode (G76 1341) replaces the global hold with admission: a free lane
            //     under the cap, and no declared file shared with an in-flight lane (the
            //     scheduleBatch overlap rule). Dispatch attempts, not base-tree status, are in flight.
            const files = lanes?.filesOf(candidate.wbs) ?? [];
            if (lanes !== undefined) {
                if (inUse.length >= lanes.maxWriters) {
                    hold('writer-cap', `${inUse.length}/${lanes.maxWriters}`);
                    continue;
                }
                const mine = new Set(files);
                // 1746: an empty file list is an unknown footprint, so it clashes with any lane.
                const clash = inUse.find(
                    (lane) =>
                        files.length === 0 || lane.files.length === 0 || lane.files.some((file) => mine.has(file)),
                );
                if (clash !== undefined) {
                    const shared = clash.files.find((file) => mine.has(file));
                    hold(
                        'file-overlap',
                        shared !== undefined
                            ? `${clash.wbs} ${shared}`
                            : `${files.length === 0 ? candidate.wbs : clash.wbs} has no usable file declaration`,
                    );
                    continue;
                }
            } else if (inFlight.length > 0) {
                hold('dispatch-in-flight', `waiting on in-flight dispatch ${inFlight.join(', ')}`);
                continue;
            }
            // 4. capacity — an instance holding a run is not idle; once idle
            //    runs out every remaining survivor holds (R4: no silent skip).
            const memberIndex = idle.findIndex((member) => acceptsRun(member) && accepts(member, candidate));
            const member = memberIndex < 0 ? undefined : idle.splice(memberIndex, 1)[0];
            if (member === undefined) {
                const refusing = idle.filter((member) => accepts(member, candidate) && !acceptsRun(member));
                if (refusing.length > 0 && runRow !== undefined) {
                    const names = refusing.map((member) => member.instanceId).join(', ');
                    const verb = refusing.length === 1 ? 'excludes' : 'exclude';
                    hold('member-does-not-accept', `${names} ${verb} ${runRow.type}.${runRow.action}`);
                    continue;
                }
                const blocked = blockedIdle.find((candidateMember) => accepts(candidateMember, candidate));
                if (blocked !== undefined) {
                    hold('member-blocked', `${blocked.instanceId} reported blocked (waiting on a human)`);
                    continue;
                }
                hold('no-idle-instance');
                continue;
            }
            // 5. Executor resolution — '' is the unresolved marker (0835); the
            //    unusable member stays consumed.
            const remote = lanes !== undefined && ctx.remoteWriters?.has(member.instanceId) === true;
            if (
                !remote &&
                (member.a2a !== undefined ||
                    member.project !== undefined ||
                    member.executor === '' ||
                    member.capabilityState === 'unknown')
            ) {
                hold('executor-unavailable');
                continue;
            }
            if (remote && exactCommitReviewer(ctx.members ?? idle) === undefined) {
                idle.splice(memberIndex, 0, member);
                hold('reviewer-unavailable', 'GTD requires a fresh local reviewer for the imported commit');
                continue;
            }
            // 6. Reviewer eligibility (G84 1586 R2). A P0/P1 task opens a write lane whose result
            //     needs a fresh, distinct-profile reviewer; without one the coder would burn a turn
            //     and a slot for work nobody can certify, so the task holds BEFORE the lane opens and
            //     the picked member returns to its original position in the idle pool.
            if (!remote && lanes !== undefined && isWritePilotPriority(candidate)) {
                const reviewer = freshReviewerAvailable(ctx.members ?? idle, member);
                if (!reviewer.ok) {
                    idle.splice(memberIndex, 0, member);
                    hold('reviewer-unavailable', reviewer.reason);
                    continue;
                }
            }
            decisions.push({
                projectPath: ctx.projectPath,
                instanceId: member.instanceId,
                ownerEpoch: ctx.ownerEpoch,
                strategyVersion: ctx.strategyVersion,
                // 0837: requiresWrite mirrors the member's fsWrite attestation —
                // a proven read-only member claims no slot; anything less proven
                // is refused at claim time, never here.
                requiresWrite: remote || member.writeCapable,
                taskId: candidate.wbs,
            });
            // An admitted lane counts against the cap and overlap for the rest of this pass.
            if (lanes !== undefined) inUse.push({ wbs: candidate.wbs, files });
        }
        return { decisions, holds };
    },
};

/** The frozen strategy record (R5) — two entries, typed code change to extend. */
export const STRATEGIES: Readonly<Record<StrategyName, Strategy>> = { rest: restStrategy, gtd: gtdStrategy };

// ---------------------------------------------------------------------------
// StrategyRuntime
// ---------------------------------------------------------------------------

/** Injected seams — the gate owners named in the 0838 Background, never reimplemented here. */
export interface StrategyRuntimeContext {
    /** Factory for the project's migrated SQLite adapter (project_strategy + project_claims + inbox/coordination tables). */
    openDb: (projectPath: string) => Promise<DbAdapter>;
    /** Candidate enumeration — `TaskService.list` (the Background's named gate owner). */
    tasks: Pick<TaskService, 'list'>;
    /**
     * Fleet resolution + orchestrator binding (0835/0836). `load` (optional) reads the
     * declared section; `agent.fleet.maxWriters` present there turns lane mode on (G76 1341).
     */
    fleet: Pick<FleetService, 'resolve' | 'resolveOrchestrator'> & Partial<Pick<FleetService, 'load'>>;
    /**
     * Dependency readiness per candidate, sourced in production from
     * `TaskCheckService.firstBlockingPrerequisite` (the task-check.ts:1343 L4
     * rule) — injected, never re-parsed here (Q&A — CLOSED).
     */
    dependencyBlocked: (projectPath: string, wbs: string) => Promise<string | null>;
    ready?: (candidate: TaskSummary) => Promise<boolean>;
    /**
     * The one dispatch plane (G82 1545). Absent means this host cannot dispatch (the
     * Board's read-only views, tests) — {@link StrategyRuntime.tick} then dispatches
     * nothing and says so instead of faking a decision.
     */
    dispatch?: Pick<A2aTaskService, 'send' | 'get'>;
    /** Fleet phase marks (task 1273); absent where no bus is wired. */
    emitPhase?: import('../workflow/fleet-work-item').FleetPhaseEmit;
    /** Warn sink for housekeeping failures that must not fail a tick. */
    logger?: { warn(message: string, meta?: Record<string, unknown>): void };
    /**
     * G76 1342: the project gate for one lane tree, run before its landing. Absent = the queue
     * runs `spur task gate <wbs> recheck` in the lane, which is the pipeline's own gate command
     * and therefore reuses a PASS receipt when the rebased tree hash is unchanged.
     */
    integrationGate?: (wbs: string, cwd: string) => Promise<'PASS' | 'FAIL'>;
    remoteWrite?: {
        ready(member: ResolvedFleetMember): Promise<boolean>;
        refresh(runId: string): Promise<unknown>;
        review(
            member: ResolvedFleetMember,
            wbs: string,
            cwd: string,
            commit: string,
            base: string,
        ): Promise<IntegrationGateVerdict>;
    };
    /**
     * G76 1342: refresh one feature after its last landing (the once-per-feature sync). Absent
     * means this host owns no feature service — the pipeline's own `done` sync still runs.
     */
    syncFeature?: (featureId: string) => Promise<void>;
    /**
     * G83 1553 (F3): optional feature-lifecycle completion hook invoked after the final task of a
     * feature lands and syncs (when all non-cancelled linked tasks are `done`).
     */
    completeFeature?: (featureId: string) => Promise<boolean | undefined>;
    /** Stable lifecycle generation used to scope crash-recovery completion markers. */
    featureGeneration?: (featureId: string) => Promise<string | null>;
}

/** R6: what a restart found and whether the runtime may accept dispatch work. */
export interface ResumeReport {
    strategy: StrategyName;
    version: number;
    orchestrator: OrchestratorBinding;
    unresolved: UnresolvedDelivery[];
    reconciled: boolean;
}

/** What one {@link StrategyRuntime.tick} did (G71 R1). */
export interface TickReport {
    dispatched: DispatchDecision[];
    holds: DispatchHold[];
}

/** What one {@link StrategyRuntime.observe} resolved (G71 R1). */
export interface ObserveReport {
    /** Member instance id whose write slot was released, when one was. */
    released: string[];
}

/**
 * The strategy runtime (0838): persists the active strategy per project (R1),
 * asks a named strategy for dispatch decisions (R2/R3/R4), and reconciles
 * before accepting work at startup (R6). It NEVER advances, transitions, or
 * verifies a task, never schedules itself (0839 owns wakeup), and the Board
 * reads through {@link getStrategy}/{@link resume} and never writes on open —
 * starting the Board does not reset the active strategy (R1).
 */
/**
 * The definite word for a settled outcome — read from the one vocabulary, never a second
 * status union (G82 1545). Callers must have excluded `unknownOutcome` first.
 */
function definiteWord(outcome: A2aTaskOutcome): 'completed' | 'failed' | 'not-started' {
    if (notStartedOutcome(outcome)) return 'not-started';
    if (completedOutcome(outcome)) return 'completed';
    return failedOutcome(outcome) ? 'failed' : 'not-started';
}

/** The GTD strategy runtime: selection, dispatch, landing and the human-hold projection. */
export class StrategyRuntime {
    constructor(private readonly ctx: StrategyRuntimeContext) {}

    /**
     * The persisted strategy, or the `rest` default (R1). A pure read — the
     * Board may call it freely; only {@link resume} persists the default.
     */
    async getStrategy(projectPath: string): Promise<{ name: StrategyName; version: number }> {
        const normalized = normalizeProjectPath(projectPath);
        const row = await new ProjectStrategyDao(await this.ctx.openDb(normalized)).get(normalized);
        return row === null
            ? { name: DEFAULT_STRATEGY, version: 1 }
            : { name: row.strategy === 'gtd' ? 'gtd' : DEFAULT_STRATEGY, version: row.strategyVersion };
    }

    /**
     * Persist a strategy change; returns the new version. The version
     * increments on EVERY set — a no-op re-set of the same name included — so
     * 0837's `stale-strategy` fence stays monotonic (Q&A — CLOSED).
     */
    async setStrategy(projectPath: string, name: StrategyName): Promise<number> {
        const normalized = normalizeProjectPath(projectPath);
        const db = await this.ctx.openDb(normalized);
        const row = await new ProjectStrategyDao(db).set(normalized, name);
        // 0839 R1: the strategy change is a named ledger event — the wake fact
        // an idle orchestrator loop follows (same db as the persisted row, so
        // the fact is durable before any consumer wakes).
        await new SystemEventDao(db).insert({
            id: randomUUID(),
            event_name: 'strategy.changed',
            occurred_at: new Date().toISOString(),
            actor: 'strategy-runtime',
            payload_json: JSON.stringify({ projectPath: normalized, strategy: name, version: row.strategyVersion }),
        });
        return row.strategyVersion;
    }

    /**
     * Reconcile the DECLARED strategy (0859 R1) into the persisted row: read first, write only
     * on a real difference, and report whether the row changed.
     *
     * `setStrategy` bumps the version on EVERY call, so calling it unconditionally at each
     * start would advance 0837's `stale-strategy` fence and emit a `strategy.changed` wake fact
     * on every restart of an unchanged project. The comparison therefore belongs here, next to
     * the row and the event, rather than at the caller.
     */
    async reconcileStrategy(projectPath: string, name: StrategyName): Promise<boolean> {
        const current = await this.getStrategy(projectPath);
        if (current.name === name) {
            return false;
        }
        await this.setStrategy(projectPath, name);
        return true;
    }

    /**
     * R6 resume, strict order — nothing dispatches until it finishes:
     * (1) read the persisted strategy, persisting `rest` at version 1 when
     * absent (R1); (2) resolve the orchestrator — any non-`bound-online` state
     * returns `reconciled: false` and NO dispatch; (3) reconcile unresolved
     * deliveries (0834) against completion receipts (0833); (4) only then may
     * {@link selectNext} be called.
     */
    async resume(projectPath: string, options: { readOnly?: boolean } = {}): Promise<ResumeReport> {
        const normalized = normalizeProjectPath(projectPath);
        const dao = new ProjectStrategyDao(await this.ctx.openDb(normalized));
        const row = options.readOnly ? await dao.get(normalized) : await dao.set(normalized, DEFAULT_STRATEGY, true);
        const strategy: StrategyName = row?.strategy === 'gtd' ? 'gtd' : DEFAULT_STRATEGY;
        const version = row?.strategyVersion ?? 1;

        const orchestrator = await this.ctx.fleet.resolveOrchestrator(normalized);
        if (orchestrator.state !== 'bound-online') {
            return { strategy, version, orchestrator, unresolved: [], reconciled: false };
        }
        const reconciler = new DeliveryReconciler({ getDb: async () => this.ctx.openDb(normalized) });
        // Only the fleet's own requests can hold its dispatch; an unscoped scan let a
        // stale ad-hoc message to any agent block GTD forever.
        const unresolved: UnresolvedDelivery[] = [];
        const inbox = new InboxService({ getDb: async () => this.ctx.openDb(normalized) });
        for (const member of (await this.ctx.fleet.resolve(normalized)).members) {
            if (!options.readOnly && member.gtdGitRemote !== undefined && this.ctx.remoteWrite !== undefined) {
                for (const request of await inbox.requests(member.instanceId)) {
                    if (
                        request.runStatus === 'running' &&
                        request.runId !== null &&
                        request.runRemoteTaskId !== null &&
                        parseStoredSpurOp(request.op)?.payload?.vars?.gtdWriterBase !== undefined
                    )
                        await this.ctx.remoteWrite.refresh(request.runId);
                }
            }
            unresolved.push(
                ...(options.readOnly
                    ? await reconciler.classify(member.instanceId)
                    : (await reconciler.reconcile(member.instanceId)).unresolved),
            );
        }
        // G76 1341 R4 (design §4.5): lane crash reconciliation, write side only — a
        // read-only resume (Board) never touches git.
        if (!options.readOnly) {
            let recovery = this.laneReconciliations.get(normalized);
            if (recovery === undefined) {
                recovery = (async () => {
                    try {
                        await (await this.laneMode(normalized))?.service.reconcile((wbs, attempt) =>
                            this.attemptState(normalized, wbs, attempt),
                        );
                    } catch (error) {
                        this.laneReconciliations.delete(normalized);
                        this.ctx.logger?.warn('strategy resume: lane reconcile failed', {
                            error: error instanceof Error ? error.message : String(error),
                        });
                    }
                })();
                this.laneReconciliations.set(normalized, recovery);
            }
            await recovery;
        }
        return { strategy, version, orchestrator, unresolved, reconciled: true };
    }

    /** Lane mode (G76 1341): on only when the declared section carries `maxWriters`. */
    private async laneMode(
        normalized: string,
    ): Promise<{ maxWriters: number; laneRoot?: string; service: WorktreeLaneService } | null> {
        const cfg = await this.ctx.fleet.load?.(normalized);
        if (cfg?.maxWriters === undefined) return null;
        return {
            maxWriters: cfg.maxWriters,
            ...(cfg.laneRoot !== undefined ? { laneRoot: cfg.laneRoot } : {}),
            service: new WorktreeLaneService({
                projectPath: normalized,
                ...(cfg.laneRoot !== undefined ? { laneRoot: cfg.laneRoot } : {}),
                getDb: () => this.ctx.openDb(normalized),
            }),
        };
    }

    /** One attempt's state from its keyed inbox row + receipt: superseded attempts are settled. */
    private async attemptState(normalized: string, wbs: string, attempt: number): Promise<LaneAttemptState> {
        const db = await this.ctx.openDb(normalized);
        const attempts = await new InboxService({ getDb: async () => db }).attempts(wbs);
        if (attempts.latest === null || attempts.count < attempt) return 'none';
        if (attempts.count > attempt) return 'terminal';
        const outcome = await this.receiptFor(attempts.latest.toId, attempts.latest.id);
        return outcome === null || unknownOutcome(outcome) ? 'open' : 'terminal';
    }

    /**
     * One non-blocking orchestrator turn (G71 R1/R3). Reconciles once, asks the pure
     * strategy for decisions over a fresh snapshot, then — per decision — claims the write
     * slot and enqueues ONE keyed request through the shared dispatch service. It never
     * awaits a member run: completion is a later wake's {@link observe}, resolved from the
     * `coordination_runs` receipt, never from a terminal or a filesystem poll.
     */
    async tick(projectPath: string, opts: { ownerEpoch: number; orchestratorId: string }): Promise<TickReport> {
        const normalized = normalizeProjectPath(projectPath);
        // Reconcile once, then work from one snapshot: a second selectNext per decision
        // (the pre-G71 shape) re-reconciled twice per tick for no new information.
        const resumed = await this.resume(normalized);
        // G76 1342: land at most one finished lane before selecting, so a dependent task sees
        // the code its prerequisite produced rather than just its corpus status.
        await this.integrateOnce(normalized, opts);
        const { result, statusByWbs } = await this.selectFrom(normalized, resumed);
        const holds: DispatchHold[] = [...result.holds];
        const dispatch = this.ctx.dispatch;
        if (dispatch === undefined) {
            return {
                dispatched: [],
                holds: [
                    ...holds,
                    ...result.decisions.map((decision) => ({
                        wbs: decision.taskId ?? '',
                        reason: 'no-idle-instance' as const,
                        detail: 'this host wired no dispatch service — nothing was enqueued',
                    })),
                ],
            };
        }
        const db = await this.ctx.openDb(normalized);
        const inbox = new InboxService({ getDb: async () => db });
        const slots = new WriteSlotService(this.ctx);
        const lanes = await this.laneMode(normalized);
        const roster = (await this.ctx.fleet.resolve(normalized)).members;
        const dispatched: DispatchDecision[] = [];
        for (const decision of result.decisions) {
            if (decision.ownerEpoch !== opts.ownerEpoch) break;
            const wbs = decision.taskId;
            if (wbs === undefined) continue;
            // A prior keyed attempt means the earlier run never landed a terminal receipt.
            const priorAttempts = (await this.readAttempts(inbox, wbs)).count;
            const resumeHint = statusByWbs.get(wbs) === 'wip' || priorAttempts > 0;
            const attempt = priorAttempts + 1;
            const member = roster.find((item) => item.instanceId === decision.instanceId);
            const remote = member?.a2a !== undefined || member?.project !== undefined;
            let remoteVars: Record<string, string> = {};
            if (remote && member !== undefined) {
                const binding = await remoteWriterBinding(normalized, member);
                const base = await readWriterGit(normalized, ['rev-parse', 'HEAD']);
                const reviewer = exactCommitReviewer(roster);
                if (binding === undefined || base === undefined || reviewer === undefined) {
                    holds.push({
                        wbs,
                        reason: 'executor-unavailable',
                        detail: 'GTD writer binding or reviewer changed',
                    });
                    continue;
                }
                remoteVars = { gtdWriterBase: base, gtdWriterBinding: binding, gtdWriterReviewer: reviewer.instanceId };
            }
            // G76 1341: the lane opens BEFORE the claim, which is keyed by its realpath. A
            // lane left by a refused claim has no attempt row, so reconcile prunes it.
            let slotPath: string | undefined;
            if (lanes !== null && !remote) {
                try {
                    slotPath = (await lanes.service.open(wbs, attempt)).path;
                } catch (error) {
                    holds.push({
                        wbs,
                        reason: 'executor-unavailable',
                        detail: `lane open failed: ${error instanceof Error ? error.message : String(error)}`,
                    });
                    continue;
                }
            }
            const claim = await slots.claim(decision, slotPath);
            if (!claim.ok) {
                if (lanes !== null && slotPath !== undefined) {
                    await lanes.service.dispose(wbs, attempt).catch(() => undefined);
                }
                holds.push({ wbs, reason: 'no-idle-instance', detail: claim.refusal });
                continue;
            }
            try {
                await assertTaskDispatchUnclaimed(await this.ctx.openDb(normalized), normalized, wbs);
                const requestKey = `${fleetTaskKeyPrefix(wbs)}${attempt}`;
                // 1583 R1: GTD dispatches a typed `task.run` instead of a prose body. G71 R1: a wip
                // task, or one that already has a keyed attempt, resumes with `--continue`; a lane
                // carries the feature-sync deferral as a declared var.
                const flags = resumeHint ? { continue: true } : undefined;
                const vars = lanes === null ? undefined : { deferFeatureSync: 'true', ...remoteVars };
                const payload =
                    flags === undefined && vars === undefined
                        ? undefined
                        : { ...(flags === undefined ? {} : { flags }), ...(vars === undefined ? {} : { vars }) };
                const op = {
                    schema: SPUR_OP_SCHEMA_ID,
                    type: 'task',
                    id: wbs,
                    action: 'run',
                    ...(payload === undefined ? {} : { payload }),
                } as SpurOp;
                const sent = await dispatch.send(
                    { instanceId: decision.instanceId },
                    {
                        messageId: requestKey,
                        from: opts.orchestratorId,
                        // Rendered from the same row the receiving member executes, so the text
                        // stays readable and byte-identical to the pre-1583 body.
                        body: renderSpurOp(op),
                        op,
                    },
                    { requestKey, taskId: wbs },
                );
                if (sent.task === undefined) {
                    throw new Error(sent.metadata.reason ?? 'request was not recorded');
                }
                const { id: messageId } = sent.task;
                this.ctx.emitPhase?.('enqueue', {
                    phase: 'enqueue',
                    at: new Date().toISOString(),
                    key: `${fleetTaskKeyPrefix(wbs)}${attempt}`,
                    messageId,
                    member: decision.instanceId,
                    taskId: wbs,
                });
                dispatched.push(decision);
                // The slot stays held until the receipt lands: the orchestrator keeps it
                // alive across the gap before the member picks the message up, fenced to
                // the write lease's own holder, epoch, and slot path (read-only dispatches
                // hold no write lease and start no heartbeat).
                if (claim.lease !== undefined) {
                    this.startHeartbeat(
                        normalized,
                        claim.lease.holderId,
                        claim.lease.ownerEpoch,
                        claim.lease.projectPath,
                    );
                }
            } catch (error) {
                // Nothing was enqueued, so the slot must not stay claimed — a dead
                // dispatch channel must not wedge the project for a TTL.
                if (claim.lease !== undefined) {
                    await slots.release(
                        normalized,
                        claim.lease.holderId,
                        claim.lease.ownerEpoch,
                        claim.lease.projectPath,
                    );
                }
                if (lanes !== null && slotPath !== undefined) {
                    await lanes.service.dispose(wbs, attempt).catch(() => undefined);
                }
                holds.push({
                    wbs,
                    reason: 'executor-unavailable',
                    detail: `enqueue failed: ${error instanceof Error ? error.message : String(error)}`,
                });
            }
        }
        return { dispatched, holds };
    }

    /**
     * Settle an in-flight dispatch (G71 R1/R4). Reads the receipt for the member that holds
     * the write slot; when it is definite, validates the result against the holder
     * generation and releases the slot. Retry needs no code here: the next {@link tick}
     * re-reads freshness and re-dispatches under a new attempt key.
     */
    async observe(projectPath: string, opts: { ownerEpoch: number }): Promise<ObserveReport> {
        const normalized = normalizeProjectPath(projectPath);
        const db = await this.ctx.openDb(normalized);
        const claims = new ProjectClaimDao(db);
        const orchestrator = await claims.get(normalized, 'orchestrator');
        // A replaced or expired owner must not settle another owner's dispatch.
        if (
            orchestrator === null ||
            orchestrator.ownerEpoch !== opts.ownerEpoch ||
            orchestrator.expiresAt <= Date.now()
        ) {
            return { released: [] };
        }
        const lanes = await this.laneMode(normalized);
        // One live write holder in-tree, or one per lane in lane mode (G76 1341).
        const holders = await this.liveWriteHolders(normalized, claims, lanes);
        const liveHolderPaths = new Set(holders.map((holder) => holder.projectPath));
        const laneCfg = lanes === null ? null : { maxWriters: lanes.maxWriters, laneRoot: lanes.laneRoot };
        for (const key of [...this.heartbeats.keys()]) {
            if (!liveHolderPaths.has(key) && (key === normalized || isProjectLane(normalized, laneCfg, key))) {
                this.stopHeartbeat(key);
            }
        }
        const laneByPath = new Map<string, { wbs: string; attempt: number }>();
        if (lanes !== null && holders.some((holder) => holder.projectPath !== normalized)) {
            for (const lane of await lanes.service.list()) {
                laneByPath.set(normalizeProjectPath(lane.path), { wbs: lane.wbs, attempt: lane.attempt });
            }
        }
        const released: string[] = [];
        const slots = new WriteSlotService(this.ctx);
        const inbox = new InboxService({ getDb: async () => db });
        for (const holder of holders) {
            const slotPath = holder.projectPath === normalized ? undefined : holder.projectPath;
            // The member picked the message up: its own run loop heartbeats the slot now
            // (1074 R2), so the orchestrator's standby heartbeat is finished.
            if (await new CoordinationRunDao(db).hasRunning(holder.holderId)) {
                this.stopHeartbeat(holder.projectPath);
                continue;
            }
            const requests = await inbox.requests(holder.holderId);
            const laneMeta = slotPath === undefined ? undefined : laneByPath.get(normalizeProjectPath(slotPath));
            const laneKey =
                laneMeta === undefined ? undefined : `${fleetTaskKeyPrefix(laneMeta.wbs)}${laneMeta.attempt}`;
            const pending =
                (laneKey !== undefined ? requests.find((row) => row.requestKey === laneKey) : undefined) ??
                (laneMeta !== undefined ? requests.find((row) => row.taskId === laneMeta.wbs) : undefined) ??
                requests.find((row) => row.taskId !== null);
            if (pending === undefined) continue;
            const receipt = await this.receiptFor(holder.holderId, pending.id);
            if (receipt === null) continue;
            this.stopHeartbeat(holder.projectPath);
            await slots.validateResult(
                normalized,
                holder.holderId,
                holder.ownerEpoch,
                { taskId: pending.taskId ?? undefined },
                slotPath,
            );
            if (await slots.release(normalized, holder.holderId, holder.ownerEpoch, slotPath)) {
                released.push(holder.holderId);
            }
            // A non-landing outcome keeps its lane for inspection (design §4.4 inv. 5);
            // landing and disposal are the merge queue's (1342).
            const attempt = Number(/:(\d+)$/.exec(pending.requestKey ?? '')?.[1]);
            if (lanes !== null && slotPath !== undefined && !completedOutcome(receipt) && attempt > 0) {
                await lanes.service.retain(pending.taskId ?? '', attempt, definiteWord(receipt));
            }
        }
        return { released };
    }

    /** Live write claims for this project: the base path, plus its lanes when lane mode is on. */
    private async liveWriteHolders(
        normalized: string,
        claims: ProjectClaimDao,
        lanes: { maxWriters: number; laneRoot?: string } | null,
    ) {
        const now = Date.now();
        const cfg = lanes === null ? null : { maxWriters: lanes.maxWriters, laneRoot: lanes.laneRoot };
        return (await claims.listBySlot('write')).filter(
            (claim) =>
                claim.expiresAt > now &&
                (claim.projectPath === normalized || isProjectLane(normalized, cfg, claim.projectPath)),
        );
    }

    /**
     * Orchestrator-owned standby heartbeat for the write slot (G71 R1). The member cannot
     * heartbeat a slot it has not claimed yet, so while a dispatch waits to be picked up
     * the orchestrator keeps the lease alive at `WRITE_SLOT_TTL_MS / 3`. One timer per
     * project: repeating ticks reuse it rather than stacking intervals.
     */
    private startHeartbeat(projectPath: string, member: string, ownerEpoch: number, slotPath?: string): void {
        // Keyed by the claim's path: one timer per lane in lane mode (G76 1341), the db stays the base's.
        const key = slotPath ?? projectPath;
        const prev = this.heartbeats.get(key);
        if (prev !== undefined) {
            if (prev.member === member && prev.ownerEpoch === ownerEpoch) return;
            clearInterval(prev.timer);
            this.heartbeats.delete(key);
        }
        const timer = setInterval(() => {
            void this.ctx
                .openDb(projectPath)
                .then((db) => new ProjectClaimDao(db).heartbeat(key, 'write', member, WRITE_SLOT_TTL_MS, ownerEpoch))
                .catch(() => undefined);
        }, WRITE_SLOT_TTL_MS / 3);
        // A standby heartbeat must never hold the host process open by itself.
        (timer as { unref?: () => void }).unref?.();
        this.heartbeats.set(key, { timer, member, ownerEpoch });
    }

    /** Stop the standby heartbeat — the member owns the slot now, or the dispatch settled. */
    stopHeartbeat(projectPath: string): void {
        const entry = this.heartbeats.get(projectPath);
        if (entry === undefined) return;
        clearInterval(entry.timer);
        this.heartbeats.delete(projectPath);
    }

    /** Stop every standby heartbeat (loop shutdown). */
    stop(): void {
        for (const projectPath of [...this.heartbeats.keys()]) this.stopHeartbeat(projectPath);
        this.laneReconciliations.clear();
    }

    /** Standby write-slot heartbeats, one per project path. */
    private readonly heartbeats = new Map<
        string,
        { timer: ReturnType<typeof setInterval>; member: string; ownerEpoch: number }
    >();

    /** Concurrent first calls share startup recovery; later polls must not prune an enqueueing lane. */
    private readonly laneReconciliations = new Map<string, Promise<void>>();

    /**
     * Ask the active strategy for dispatch decisions over the current corpus (the pure half
     * of {@link tick}, also the read-only basis for `recordIdleHold` and inspection).
     * Assembles the {@link StrategyContext} from the gate owners — candidates
     * from `TaskService.list({ status: 'todo' })`, idle instances from the
     * resolved fleet minus the live write-slot holder (an instance holding the
     * run is holding the slot; a crashed holder self-heals at TTL, 0837), the
     * orchestrator claim's epoch for fencing (offline ownership and unresolved
     * deliveries hold GTD selection), the injected dependency gate resolved per
     * candidate up front, and each candidate's latest keyed dispatch attempt
     * (G71 R1) so the strategy itself stays I/O-free.
     */
    async selectNext(projectPath: string, options: SelectNextOptions = {}): Promise<StrategyResult> {
        const normalized = normalizeProjectPath(projectPath);
        const resumed = await this.resume(normalized, options);
        return (await this.selectFrom(normalized, resumed)).result;
    }

    /** Build the strategy snapshot from the gate owners and ask the named strategy. */
    private async selectFrom(
        normalized: string,
        resumed: ResumeReport,
    ): Promise<{ name: StrategyName; result: StrategyResult; statusByWbs: Map<string, string> }> {
        const { strategy: name, version } = resumed;
        const db = await this.ctx.openDb(normalized);
        const claims = new ProjectClaimDao(db);

        const orchestrator = await claims.get(normalized, 'orchestrator');
        const ownerEpoch = orchestrator !== null && orchestrator.expiresAt > Date.now() ? orchestrator.ownerEpoch : 0;

        // G71 R1: candidates are todo UNION wip — an interrupted task is still dispatchable
        // work, and its status is what tells the tick to re-enter with `--continue`.
        const [todoCandidates, wipCandidates] = await Promise.all([
            this.ctx.tasks.list({ status: 'todo' }),
            this.ctx.tasks.list({ status: 'wip' }),
        ]);
        // Dedupe by wbs: the two reads are disjoint in the real service, but a repeated
        // candidate would be dispatched twice in one tick — never worth assuming.
        const candidates = [...new Map([...todoCandidates, ...wipCandidates].map((c) => [c.wbs, c])).values()];
        const statusByWbs = new Map(candidates.map((candidate) => [candidate.wbs, candidate.status]));
        if (name === 'gtd') {
            // A DEFINITE prior receipt — `delivery-failed`, `attempts-exhausted`, `run-exit-only` —
            // is not an ambiguous outcome: the strategy's own attempt cap and the `--continue`
            // resume hint decide the retry (1073 R4). Blocking on those wedged the project
            // permanently after the very first drained dispatch, because a strategy sink can only
            // ever close a run as `run-exit-only`/`errored`, never `verified` (G71 1077 R3; repro
            // in docs/reports/fleet-e2e-receipt.json `residualRisks`). Only an outcome we cannot
            // establish at all still holds new dispatch.
            //
            // G71 R1 (1091): only the FLEET's own keyed dispatches can hold the fleet. An unkeyed
            // operator/conversational message accepted through the persistent stdin path writes no
            // `coordination_runs` row — by the 0831 "acceptance is delivery" contract — so its
            // missing receipt is the designed outcome, not an unknown one. Consulting it here
            // wedged every candidate on the first such message (the harness's own `status?`). Two
            // narrower guards already cover what the gate is for: the per-task attempt state keeps a
            // keyed `outcome-unknown` attempt in flight, and `hasRunning` keeps a busy instance out
            // of the idle set. A keyed row in the crash window between claim and `svc.run` remains
            // invisible to both, so the gate stays — narrowed to `fleet:task:*` rows.
            const ambiguous = resumed.unresolved.filter(
                (delivery) =>
                    delivery.reason === 'outcome-unknown' &&
                    (delivery.requestKey ?? '').startsWith(FLEET_TASK_KEY_PREFIX),
            );
            if (!resumed.reconciled || ambiguous.length > 0) {
                const detail = !resumed.reconciled
                    ? `orchestrator:${resumed.orchestrator.state}; restore its live claim before dispatch`
                    : `unresolved-deliveries; reconcile prior results before dispatch (${ambiguous.length} ambiguous: ${ambiguous
                          .slice(0, MAX_HOLD_DETAIL_IDS)
                          .map((delivery) => delivery.messageId)
                          .join(', ')}${
                          ambiguous.length > MAX_HOLD_DETAIL_IDS
                              ? ` +${ambiguous.length - MAX_HOLD_DETAIL_IDS} more`
                              : ''
                      })`;
                return {
                    name,
                    statusByWbs,
                    result: {
                        decisions: [],
                        holds: candidates.map((candidate) => ({
                            wbs: candidate.wbs,
                            reason: 'no-idle-instance' as const,
                            detail,
                        })),
                    },
                };
            }
        }

        const resolved = await this.ctx.fleet.resolve(normalized);
        const lanes = await this.laneMode(normalized);
        // An instance holding a write claim — in-tree or in any lane (G76 1341) — is not idle.
        const writeHeldLive = new Set(
            (await this.liveWriteHolders(normalized, claims, lanes)).map((claim) => claim.holderId),
        );
        const runs = new CoordinationRunDao(db);
        const idleInstances: ResolvedFleetMember[] = [];
        for (const member of resolved.members) {
            const busy = await runs.hasRunning(member.instanceId);
            if (member.enabled && !writeHeldLive.has(member.instanceId) && !busy) {
                idleInstances.push(member);
            }
        }
        const inbox = new InboxService({ getDb: async () => db });
        // G73 R3 (1080): the members' reported lifecycle rides the same snapshot. A read
        // failure degrades to "no state" (nobody is blocked) rather than failing the tick —
        // the deterministic guards still apply.
        const memberLifecycle = new Map<string, MemberLifecycleState>();
        if (idleInstances.length > 0) {
            try {
                for (const [instanceId, observation] of await readLifecycle(
                    db,
                    idleInstances.map((member) => member.instanceId),
                )) {
                    memberLifecycle.set(instanceId, observation.state);
                }
            } catch {
                // Degrade: unreadable ledger — no member is treated as blocked.
            }
        }
        const dispatchAttempts = new Map<string, DispatchAttemptState>();
        const ready = new Map<string, boolean>();
        const blocked = new Map<string, string | null>();
        const remoteWriters = new Set<string>();
        const remoteWrite = this.ctx.remoteWrite;
        if (lanes !== null && remoteWrite !== undefined) {
            const assignees = new Set(candidates.map((candidate) => candidate.frontmatter.assignee));
            for (const member of idleInstances) {
                if (!assignees.has(member.instanceId) || !(await remoteWriterBinding(normalized, member))) continue;
                if (await remoteWrite.ready(member).catch(() => false)) remoteWriters.add(member.instanceId);
            }
        }
        for (const candidate of candidates) {
            // G71 R1 freshness: the keyed dispatch rows ARE the outstanding-work record
            // (a fleet run carries no task_id until its drain names one), so a restarted
            // orchestrator rebuilds its dispatch state from the database on the first tick.
            const attempts = await this.readAttempts(inbox, candidate.wbs);
            const latest = attempts.latest;
            let state: DispatchAttemptState | undefined;
            if (latest !== null) {
                const receipt = await this.receiptFor(latest.row.toId, latest.row.id);
                state = {
                    attempt: latest.attempt,
                    // Only a DEFINITE receipt leaves the attempt in flight (R2): a
                    // pending/claimed/running row and an `outcome-unknown` wait both
                    // keep it open, because the member may still be working.
                    ...(receipt !== null && !unknownOutcome(receipt) ? { receipt: definiteWord(receipt) } : {}),
                };
                dispatchAttempts.set(candidate.wbs, state);
            }
            // A completed attempt, or one that exhausted MAX_DISPATCH_ATTEMPTS, is no
            // longer a candidate (same as the prior invocation check). An in-flight
            // attempt stays "ready" here so select() reports the precise
            // `dispatch-in-flight` hold rather than a generic not-ready.
            const retryable =
                state === undefined ||
                state.receipt === undefined ||
                (state.receipt !== 'completed' &&
                    state.attempt < MAX_DISPATCH_ATTEMPTS &&
                    parseStoredSpurOp(latest?.row.op ?? null)?.payload?.vars?.gtdWriterBase === undefined);
            try {
                await assertTaskDispatchUnclaimed(db, normalized, candidate.wbs);
                const isReady = this.ctx.ready === undefined ? true : (await this.ctx.ready(candidate)) === true;
                const eligible = retryable && isReady;
                ready.set(candidate.wbs, eligible);
                if (eligible) blocked.set(candidate.wbs, await this.ctx.dependencyBlocked(normalized, candidate.wbs));
            } catch {
                ready.set(candidate.wbs, false);
            }
        }

        const result = (STRATEGIES[name] ?? STRATEGIES[DEFAULT_STRATEGY]).select({
            projectPath: normalized,
            strategyVersion: version,
            ownerEpoch,
            candidates,
            idleInstances,
            members: resolved.members,
            remoteWriters,
            memberLifecycle,
            dependencyBlocked: (wbs) => blocked.get(wbs) ?? null,
            ready: (wbs) => ready.get(wbs) === true,
            dispatchAttempts,
            ...(lanes !== null
                ? { lanes: await this.laneSnapshot(normalized, lanes, candidates, dispatchAttempts) }
                : {}),
        });
        return { name, result, statusByWbs };
    }

    /**
     * Lane admission inputs (G76 1341, 1746): each candidate's usable declared files — all
     * declared paths when at least one exists in the base tree, otherwise an empty (unknown)
     * footprint — and the in-flight attempts (no definite receipt) holding a lane.
     */
    private async laneSnapshot(
        normalized: string,
        lanes: { maxWriters: number; service: WorktreeLaneService },
        candidates: TaskSummary[],
        dispatchAttempts: ReadonlyMap<string, DispatchAttemptState>,
    ): Promise<NonNullable<StrategyContext['lanes']>> {
        const maxWriters = lanes.maxWriters;
        const fs = createNodeFileSystem(normalized);
        // 1746 R3: declared files are compared in full once at least one exists; none existing
        // means the whole footprint is unknown, which admission treats as a clash with any lane.
        const footprint = async (content: string): Promise<string[]> => {
            const declared = declaredTaskFiles(content);
            for (const file of declared) {
                if (await fs.exists(join(normalized, file))) return declared;
            }
            return [];
        };
        const files = new Map<string, string[]>();
        for (const candidate of candidates) {
            let content = '';
            try {
                if (candidate.filePath !== undefined) content = await fs.readFile(candidate.filePath);
            } catch {
                // An unreadable task file is an unknown footprint, held against any in-flight lane.
            }
            files.set(candidate.wbs, await footprint(content));
        }
        const inUseByWbs = new Map<string, string[]>();
        for (const [wbs, state] of dispatchAttempts.entries()) {
            if (state.receipt === undefined) inUseByWbs.set(wbs, files.get(wbs) ?? []);
        }
        // Account for live lanes whose task moved out of todo/wip (e.g. testing/review)
        // while still executing without a definite receipt, so maxWriters and file-overlap
        // admission hold across intermediate task statuses.
        const db = await this.ctx.openDb(normalized);
        const inbox = new InboxService({ getDb: async () => db });
        for (const lane of await lanes.service.list()) {
            if (inUseByWbs.has(lane.wbs)) continue;
            const attempts = await this.readAttempts(inbox, lane.wbs);
            if (attempts.latest === null) continue;
            const receipt = await this.receiptFor(attempts.latest.row.toId, attempts.latest.row.id);
            if (receipt !== null && !unknownOutcome(receipt)) continue;
            let declared = files.get(lane.wbs);
            if (declared === undefined) {
                declared = [];
                try {
                    const all = await this.ctx.tasks.list({});
                    const found = all.find((t) => t.wbs === lane.wbs);
                    if (found?.filePath !== undefined) declared = await footprint(await fs.readFile(found.filePath));
                } catch {
                    // Best-effort footprint for a non-candidate in-flight lane: unreadable means unknown.
                }
            }
            inUseByWbs.set(lane.wbs, declared);
        }
        const inUse = [...inUseByWbs.entries()].map(([wbs, wbsFiles]) => ({ wbs, files: wbsFiles }));
        // G76 1342: landing facts, read from receipts plus `fleet.*` events — never corpus status.
        const landing = await this.integrationState(normalized, lanes, candidates);
        const unlanded = new Set([...landing.unlanded.map((entry) => entry.wbs), ...landing.blockedRemote]);
        const dependenciesOf = new Map(candidates.map((candidate) => [candidate.wbs, candidate.dependencies]));
        return {
            maxWriters,
            inUse,
            filesOf: (wbs) => files.get(wbs) ?? [],
            awaitingIntegration: (wbs) =>
                (dependenciesOf.get(wbs) ?? []).find((dependency) => unlanded.has(dependency)) ?? null,
            conflictOf: (wbs) => landing.conflicts.get(wbs) ?? null,
        };
    }

    /**
     * G76 1342 landing state: successful attempts whose lane has not landed, and the lanes a
     * rebase conflict retained. Both are derived from the base DB's events and the attempt rows, so
     * a crash costs no bookkeeping — and a lane that vanished instead of landing still holds its
     * dependents, because the attempt's receipt (not the worktree) is the admission evidence.
     */
    private async integrationState(
        normalized: string,
        lanes: { service: WorktreeLaneService },
        candidates: TaskSummary[],
    ): Promise<{
        unlanded: IntegrationCandidate[];
        remoteReviewers: Map<string, ResolvedFleetMember>;
        blockedRemote: Set<string>;
        conflicts: Map<string, { path: string; branch: string }>;
    }> {
        const db = await this.ctx.openDb(normalized);
        const events = await new SystemEventDao(db).query({
            names: ['fleet.task.integrated', 'fleet.lane.retained', 'fleet.lane.disposed'],
            limit: 5_000,
        });
        const integrated = new Set<string>();
        const disposed = new Set<string>();
        const conflicts = new Map<string, { path: string; branch: string }>();
        // Events arrive newest-first (occurred_at DESC, id DESC): track the latest
        // attempt state seen per WBS so an older retained conflict never overwrites
        // a newer integration or disposal of that or a later attempt.
        const latestHandledAttempt = new Map<string, number>();
        for (const row of events) {
            let payload: {
                wbs?: unknown;
                attempt?: unknown;
                path?: unknown;
                branch?: unknown;
                reason?: unknown;
            };
            try {
                payload = JSON.parse(row.payload_json ?? '{}') as typeof payload;
            } catch {
                continue;
            }
            const wbs = typeof payload.wbs === 'string' ? payload.wbs : null;
            const attempt = typeof payload.attempt === 'number' ? payload.attempt : null;
            if (wbs === null || attempt === null) continue;
            const key = `${wbs}:${attempt}`;
            const prevHandled = latestHandledAttempt.get(wbs);
            if (row.event_name === 'fleet.task.integrated') {
                integrated.add(key);
                if (prevHandled === undefined || attempt >= prevHandled) {
                    latestHandledAttempt.set(wbs, attempt);
                }
            } else if (row.event_name === 'fleet.lane.disposed') {
                disposed.add(key);
                if (prevHandled === undefined || attempt >= prevHandled) {
                    latestHandledAttempt.set(wbs, attempt);
                }
            } else if (
                row.event_name === 'fleet.lane.retained' &&
                payload.reason === 'integration-conflict' &&
                typeof payload.path === 'string' &&
                typeof payload.branch === 'string' &&
                !conflicts.has(wbs) &&
                !integrated.has(key) &&
                !disposed.has(key) &&
                (prevHandled === undefined || attempt > prevHandled)
            ) {
                conflicts.set(wbs, { path: payload.path, branch: payload.branch });
            }
        }
        const unlanded: IntegrationCandidate[] = [];
        const watched = new Set<string>();
        for (const lane of await lanes.service.list()) watched.add(lane.wbs);
        for (const candidate of candidates) for (const dependency of candidate.dependencies) watched.add(dependency);
        const inbox = new InboxService({ getDb: async () => db });
        const remoteReviewers = new Map<string, ResolvedFleetMember>();
        const blockedRemote = new Set<string>();
        const roster = (await this.ctx.fleet.resolve(normalized)).members;
        const peers = roster.filter((member) => member.a2a !== undefined || member.project !== undefined);
        for (const peer of peers) {
            for (const request of await inbox.requests(peer.instanceId)) {
                if (request.taskId !== null && request.requestKey?.startsWith(fleetTaskKeyPrefix(request.taskId))) {
                    watched.add(request.taskId);
                }
            }
        }
        const runs = new CoordinationRunDao(db);
        for (const wbs of watched) {
            const attempts = await inbox.attempts(wbs);
            if (attempts.latest === null) continue;
            const key = `${wbs}:${attempts.count}`;
            if (integrated.has(key) || disposed.has(key)) continue;
            const settled = await this.receiptFor(attempts.latest.toId, attempts.latest.id);
            if (settled === null || !completedOutcome(settled)) continue;
            const request = attempts.latest;
            const vars = parseStoredSpurOp(request.op)?.payload?.vars;
            if (vars?.gtdWriterBase === undefined) {
                if (peers.some((peer) => peer.instanceId === request.toId)) blockedRemote.add(wbs);
                else unlanded.push({ wbs, attempt: attempts.count });
                continue;
            }
            const peer = peers.find((member) => member.instanceId === request.toId && member.enabled);
            const run = (await runs.listByMessageId(request.id)).find(
                (row) => row.spec_id === request.toId && row.status === 'exited' && row.remote_task_id !== null,
            );
            const receipt = run === undefined ? undefined : remoteWriterReceiptOf(run.artifact_refs_json);
            const reviewer = exactCommitReviewer(
                roster.filter((member) => member.instanceId === vars.gtdWriterReviewer),
                receipt?.executor,
            );
            const binding = peer === undefined ? undefined : await remoteWriterBinding(normalized, peer);
            if (
                peer?.gtdGitRemote === undefined ||
                binding === undefined ||
                binding !== vars.gtdWriterBinding ||
                receipt?.base !== vars.gtdWriterBase ||
                reviewer === undefined
            ) {
                blockedRemote.add(wbs);
                continue;
            }
            remoteReviewers.set(key, reviewer);
            unlanded.push({
                wbs,
                attempt: attempts.count,
                remoteBranch: `${peer.gtdGitRemote}/${receipt.branch}`,
                pinned: { base: receipt.base, commit: receipt.commit },
            });
        }
        return { unlanded, conflicts, remoteReviewers, blockedRemote };
    }

    /**
     * One member's task read, or null while it is still in flight. `null` is an absence of
     * evidence, never a failure (R2): only a terminal state or an uncertainty marker resolves it.
     */
    private async receiptFor(memberId: string, messageId: string): Promise<A2aTaskOutcome | null> {
        const dispatch = this.ctx.dispatch;
        if (dispatch === undefined) return null;
        const outcome = await dispatch.get({ instanceId: memberId }, messageId);
        if (outcome === null) return null;
        if (outcome.metadata.outcome !== undefined) return outcome;
        return isTerminalTaskState(outcome.state) ? outcome : null;
    }

    /**
     * Land one finished lane (G76 1342). Failures never fail the tick: a lane that cannot land
     * stays retained and the next tick retries, so a landing defect cannot stop dispatch.
     */
    private async integrateOnce(normalized: string, opts: { ownerEpoch: number }): Promise<void> {
        try {
            const lanes = await this.laneMode(normalized);
            if (lanes === null) return;
            // Dispatchable candidates are the tasks whose dependencies can be waiting to land.
            const dispatchable = [
                ...(await this.ctx.tasks.list({ status: 'todo' })),
                ...(await this.ctx.tasks.list({ status: 'wip' })),
            ];
            const landing = await this.integrationState(normalized, lanes, dispatchable);
            // 1555 R4 (F4): an empty queue still gets a tick. Feature completion is a separate durable
            // step from the landing, so skipping the queue whenever nothing is left to land meant a
            // crash between them never healed — the tick now always runs and the queue's own recovery
            // pass finishes what the landing owed.
            const tasks = new Map((await this.ctx.tasks.list()).map((task) => [task.wbs, task]));
            const hasLiveSiblingLane = async (featureId: string, landedWbs?: string): Promise<boolean> => {
                const freshTasks = await this.ctx.tasks.list();
                const linked = new Set(
                    freshTasks.filter((task) => task.feature_id === featureId).map((task) => task.wbs),
                );
                return (await lanes.service.list()).some((lane) => lane.wbs !== landedWbs && linked.has(lane.wbs));
            };
            const queue = new FleetIntegrationQueue({
                baseBranch: await this.currentBranch(normalized),
                lanes: lanes.service,
                getDb: () => this.ctx.openDb(normalized),
                candidates: async () => landing.unlanded,
                runGate: this.ctx.integrationGate ?? ((wbs, cwd) => this.defaultGate(wbs, cwd)),
                reviewRemote: async (candidate, cwd) => {
                    const reviewer = landing.remoteReviewers.get(`${candidate.wbs}:${candidate.attempt}`);
                    if (reviewer === undefined || candidate.pinned === undefined || this.ctx.remoteWrite === undefined)
                        return 'FAIL';
                    return await this.ctx.remoteWrite.review(
                        reviewer,
                        candidate.wbs,
                        cwd,
                        candidate.pinned.commit,
                        candidate.pinned.base,
                    );
                },
                featureOf: async (wbs) => tasks.get(wbs)?.feature_id ?? null,
                taskFileOf: async (wbs) => tasks.get(wbs)?.filePath ?? null,
                syncFeature: async (featureId, landedWbs) => {
                    // A completion recovery must not let FeatureService advance a feature while a
                    // sibling still owns a live/conflicted lane. The lane being landed is explicitly
                    // excluded; queue disposal follows the sync/marker step for crash recovery.
                    if (await hasLiveSiblingLane(featureId, landedWbs)) return;
                    await this.ctx.syncFeature?.(featureId);
                },
                completeFeature: async (featureId, landedWbs) => {
                    if (this.ctx.completeFeature === undefined) return false;
                    if (await hasLiveSiblingLane(featureId, landedWbs)) return false;
                    // Fresh state, read now: the snapshot above predates this landing, so the task
                    // that just landed would still read `testing` from it. Completion is claimed only
                    // when every task of the feature is terminal — the guarded FeatureService path
                    // still has the final word, and an early claim simply writes no marker and retries.
                    const fresh = await this.ctx.tasks.list();
                    const featureTasks = fresh.filter((task) => task.feature_id === featureId);
                    const allTerminal =
                        featureTasks.length > 0 &&
                        featureTasks.every(
                            (task) =>
                                task.status === 'done' || task.status === 'cancelled' || task.status === 'deprecated',
                        );
                    if (!allTerminal) return false;
                    return await this.ctx.completeFeature(featureId);
                },
                featureGenerationOf: this.ctx.featureGeneration,
            });
            await queue.drainOne(normalized, opts);
        } catch (error) {
            this.ctx.logger?.warn('strategy tick: integration queue failed', {
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    /** The base tree's checked-out branch — the ref a landing fast-forwards. */
    private async currentBranch(normalized: string): Promise<string> {
        const res = await new NodeProcessExecutor().run({
            command: 'git',
            args: ['rev-parse', '--abbrev-ref', 'HEAD'],
            cwd: normalized,
            rejectOnError: false,
        });
        return (res.stdout ?? '').trim();
    }

    /** Default pre-landing gate: the pipeline's own command, run in the lane (`recheck`). */
    private async defaultGate(wbs: string, cwd: string): Promise<'PASS' | 'FAIL'> {
        const configured = getEnvVar('qualityGateCmd');
        const command = configured?.trim() ? configured : 'spur self exec check';
        const res = await new NodeProcessExecutor().run({
            command: 'spur',
            args: ['task', 'gate', wbs, 'recheck', '--cmd', command],
            cwd,
            rejectOnError: false,
        });
        return res.exitCode === 0 ? 'PASS' : 'FAIL';
    }

    /**
     * Every dispatch attempt recorded for `wbs`, read from the `task_id` column (G11 R9)
     * rather than parsed out of a request key: the total count (the next attempt number is
     * `count + 1`) and the newest attempt row.
     */
    private async readAttempts(
        inbox: InboxService,
        wbs: string,
    ): Promise<{
        count: number;
        latest: { row: InboxMessage; attempt: number } | null;
    }> {
        const attempts = await inbox.attempts(wbs);
        return {
            count: attempts.count,
            latest: attempts.latest === null ? null : { row: attempts.latest, attempt: attempts.count },
        };
    }
}
