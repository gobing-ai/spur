import type { AgentFleet } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { A2aMemberTransport, A2aTurnOutcome } from '../services/a2a-member-transport';
import { a2aMemberOf, a2aMutationReason } from '../services/a2a-member-transport';
import { type A2aTaskOutcome, firstTextPart } from '../services/a2a-task-mapping';
import type { A2aTaskService } from '../services/a2a-task-service';
import {
    capabilityDiagnostic,
    evaluateCapabilities,
    type RequiresCapabilities,
} from '../services/capability-attestation';
import type { FleetService, ResolvedFleet, ResolvedFleetMember } from '../services/fleet-service';
import { resolveMemberAddress } from '../services/member-dispatch';
import { acceptsRow, findSpurOpRow, type SpurOp, type SpurOpRow } from '../services/spur-op';
import {
    type FleetDeliveryIdentity,
    fleetDeliveryRoutingState,
    fleetDeliveryToken,
    fleetPromptPath,
    fleetRoutingPath,
    readFleetDeliveryRouting,
    writeFleetDeliveryRouting,
} from './fleet-work-item';

/**
 * One `agent.run` stage dispatched to a declared fleet member (task 0942, ADR-126).
 * The surface is opt-in: it is taken only when the run var selects it, never by default.
 *
 * G71 R5 / G82 1545: this is a thin adapter over {@link A2aTaskService}, the one dispatch
 * plane. Role resolution, the durable prompt artifact and the optional `expectFile`
 * post-condition stay here; the send and the completion wait belong to the service, so the
 * workflow, the strategy and the CLI share one path.
 */
export interface FleetDispatchInput {
    /** Revalidate an opted-in stage against the final recipient immediately before a new send. */
    beforeSend?: (member: ResolvedFleetMember) => Promise<string | undefined>;
    /** Declared Layer-1 role the member must match (R1). Pre-validated by the action. */
    role: string;
    /**
     * A declared member the step addressed BY NAME (1333 R5, ADR-148 §3.1): the member id
     * (`coder`, or the full `<slug>-coder` instance id) wins over the role match. Naming a
     * member is explicit intent, so it is addressable even when `agent.fleet.enabled` is
     * off — the switch gates autostart, not addressing.
     */
    member?: string;
    /** Step prompt — persisted to a durable artifact (ADR-057); the message body names it. */
    prompt: string;
    /** Project the fleet resolves against; also where relative `expectFile` paths land. */
    projectPath: string;
    /** Optional completion ARTIFACT — a post-condition checked after a `completed` receipt, never the wait itself. */
    expectFile?: string;
    /** D65 work-item declarations, refused for an A2A member before anything is sent (1334 R7). */
    expectFiles?: string[];
    requireDiff?: boolean;
    requiresCapabilities?: RequiresCapabilities;
    ownedSections?: string[];
    /** Wait budget for the receipt; absent = wait unbounded, mirroring subprocess timeout semantics. */
    timeoutMs?: number;
    runId: string;
    state: string;
    /** Native action identity for same-state retries; logical run/state remain unchanged. */
    actionId?: string;
    /** Native attempt ordinal, used when an action id is unavailable. */
    attempt?: number;
    /** Answer to relay into a paused A2A conversation before this stage waits (R4 resume). */
    resume?: {
        taskId: string;
        contextId: string;
        answer: string;
        memberId?: string;
        round?: number;
        /** Coordination row id; never substitute it for workflowRunId. */
        runId?: string;
        workflowRunId?: string;
        /** Preserve the original accepted delivery identity across a workflow restart. */
        actionId?: string;
        attempt?: number;
    };
    /**
     * 1583 R2: the stage work item the dispatcher also wrote to its sidecar, carried in the
     * `stage.run` op so a receiver needs no local file to run the stage.
     */
    workItem?: Record<string, unknown>;
}

/** Deps for {@link dispatchToFleet} — injected so tests and hosts can substitute. */
export interface FleetDispatchDeps {
    fleet: FleetService;
    /**
     * The one dispatch plane (G82 1545). Send and the outcome wait are separate seams ON
     * PURPOSE: a failed send may fall back to the subprocess, while a failed WAIT after a
     * successful send must not (the member holds the work).
     */
    tasks: Pick<A2aTaskService, 'send' | 'awaitOutcome'>;
    /** A2A turn driver; absence is a pre-enqueue refusal for an A2A member, never a local fallback. */
    a2a?: A2aMemberTransport;
    /**
     * A member's card-advertised skills (G82 1547 R3). Additive to the declared role: a member whose
     * card advertises the requested skill is a candidate even when its declared role differs.
     * Absent means role matching only.
     */
    skills?: (member: ResolvedFleetMember) => Promise<string[]>;
    /** Optional liveness check for local members; when false, `runEphemeral` drives the turn. */
    live?: (instanceId: string) => Promise<boolean>;
    /** Ephemeral one-task loop runner for local members when no live loop is running. */
    runEphemeral?: (member: ResolvedFleetMember, messageId: string, opts: { timeoutMs?: number }) => Promise<void>;
    now(): number;
}

/**
 * Outcome of one fleet dispatch (R2/R3). A value, never an exception: every
 * infrastructure failure reads as `unavailable`, so the caller decides between
 * a declared fallback and an explicit fail — a silent downgrade is impossible.
 *
 * `outcome-unknown` is the honest result of a wait that stopped without a
 * definite receipt (G71 R2): never `failed`, never `not-started`, and never
 * re-dispatched until a definite receipt exists.
 */
export type FleetDispatchResult =
    | {
          status: 'completed';
          memberId: string;
          messageId: string;
          durationMs: number;
          promptPath: string;
          runId?: string;
          actionId?: string;
          attempt?: number;
          /** Present when the completed remote task advertised its working branch. */
          remoteBranch?: string;
          /** Present when the turn was A2A-driven; local work-item post-processing is then skipped. */
          member?: ResolvedFleetMember;
      }
    | {
          status: 'failed';
          memberId: string;
          messageId: string;
          reason: string;
          runId?: string;
          actionId?: string;
          attempt?: number;
          member?: ResolvedFleetMember;
      }
    /**
     * The member never claimed the request, so no work happened — the one definite
     * receipt the cold subprocess may take by default (1333 R3). `member` is what
     * carries the member's EXECUTOR to that subprocess (the CLI path rewrites
     * `--agent` to it; the workflow must do the same, 1333 review P2-2).
     */
    | { status: 'not-started'; memberId: string; messageId: string; member: ResolvedFleetMember }
    /**
     * The member asked for input (G82 1547 R4). Not a failure and never cancelled: the caller relays
     * the operator's answer into the same `contextId` and keeps waiting on the same task.
     */
    | {
          status: 'input-required';
          memberId: string;
          messageId: string;
          prompt: string;
          remoteTaskId: string;
          contextId: string;
          member: ResolvedFleetMember;
          durationMs: number;
          promptPath: string;
          runId?: string;
          workflowRunId?: string;
          round?: number;
          actionId?: string;
          attempt?: number;
      }
    | { status: 'outcome-unknown'; memberId: string; messageId: string }
    /**
     * Nothing was dispatched. `member` is present whenever a member RESOLVED (the failure
     * was after resolution) — that is what makes it a `localMember` for the cold-fallback
     * default (1333 R3).
     */
    | { status: 'unavailable'; reason: string; member?: ResolvedFleetMember };

/**
 * Roles that must land on a fresh member session per dispatch (ADR-121): a
 * reviewer judging work must not share the session that produced it. Verify
 * stages declare `role: reviewer`, so this one name covers both.
 */
export const FRESH_SESSION_ROLES: readonly string[] = ['reviewer'];

/**
 * Project one A2A outcome onto this adapter's result words (ADR-126 A4). A settled-failed
 * delivery with no run row never reached an invoke, so it stays the one definite
 * "no work happened" signal the cold fallback may take (1333 R3) — never a `failed` that
 * would forbid the fallback while the subprocess could still do the work.
 */
function receiptWord(outcome: A2aTaskOutcome): 'completed' | 'failed' | 'not-started' | 'outcome-unknown' {
    if (outcome.metadata.outcome === 'not-started') return 'not-started';
    if (outcome.metadata.outcome === 'outcome-unknown') return 'outcome-unknown';
    if (outcome.state === 'TASK_STATE_COMPLETED') return 'completed';
    if (outcome.state === 'TASK_STATE_FAILED' || outcome.state === 'TASK_STATE_CANCELED') {
        return outcome.metadata.runId === undefined ? 'not-started' : 'failed';
    }
    if (outcome.state === 'TASK_STATE_REJECTED') return 'not-started';
    return 'outcome-unknown';
}

/** Map one A2A turn onto this adapter's result (G82 1547: the resume hop reuses it verbatim). */
function turnResult(
    turn: A2aTurnOutcome | undefined,
    member: ResolvedFleetMember,
    messageId: string,
    durationMs: number,
    promptPath: string,
    identity?: FleetDeliveryIdentity,
): FleetDispatchResult {
    if (turn === undefined) return { status: 'outcome-unknown', memberId: member.instanceId, messageId };
    if (turn.inputRequired !== undefined) {
        return {
            status: 'input-required',
            memberId: member.instanceId,
            messageId,
            prompt: turn.inputRequired.prompt,
            remoteTaskId: turn.inputRequired.taskId,
            contextId: turn.inputRequired.contextId,
            member,
            durationMs,
            promptPath,
            ...(turn.inputRequired.runId === '' ? {} : { runId: turn.inputRequired.runId }),
            ...(turn.inputRequired.workflowRunId === undefined
                ? {}
                : { workflowRunId: turn.inputRequired.workflowRunId }),
            ...(turn.inputRequired.round === undefined ? {} : { round: turn.inputRequired.round }),
            ...(identity?.actionId === undefined ? {} : { actionId: identity.actionId }),
            ...(identity?.attempt === undefined ? {} : { attempt: identity.attempt }),
        };
    }
    const status = receiptWord(turn);
    if (status === 'completed') {
        return {
            status: 'completed',
            memberId: member.instanceId,
            messageId,
            durationMs,
            promptPath,
            member,
            ...(turn.metadata.runId !== undefined ? { runId: turn.metadata.runId } : {}),
            ...(identity?.actionId === undefined ? {} : { actionId: identity.actionId }),
            ...(identity?.attempt === undefined ? {} : { attempt: identity.attempt }),
            ...(turn.metadata.remoteBranch !== undefined ? { remoteBranch: turn.metadata.remoteBranch } : {}),
        };
    }
    if (status === 'failed') {
        return {
            status: 'failed',
            memberId: member.instanceId,
            messageId,
            reason: turn.metadata.reason ?? 'a2a-failed',
            member,
            ...(turn.metadata.runId !== undefined ? { runId: turn.metadata.runId } : {}),
        };
    }
    if (status === 'not-started') {
        return { status: 'not-started', memberId: member.instanceId, messageId, member };
    }
    return { status: 'outcome-unknown', memberId: member.instanceId, messageId };
}

function hasReusableSession(member: ResolvedFleetMember): boolean {
    return member.session !== undefined && member.session.mode !== 'one-shot';
}

/** The members whose session carries no earlier dispatch — the ADR-121 freshness filter. */
function freshMembers<T extends ResolvedFleetMember>(members: readonly T[]): T[] {
    return members.filter((member) => !hasReusableSession(member));
}

/**
 * Whether a fresh, distinct-profile reviewer exists for one coder's work (task 1586 R1).
 *
 * ADR-121 needs a reviewer that shares no session with the work it judges; the pilot additionally
 * needs a DIFFERENT executor profile, so a reviewer cannot reason with the same configuration that
 * produced the change. One predicate, so GTD admission and stage dispatch agree.
 */
export function freshReviewerAvailable(
    members: readonly ResolvedFleetMember[],
    coder: { executor: string } | undefined,
): { ok: true } | { ok: false; reason: string } {
    const reviewers = members.filter((member) => member.enabled && member.role === 'reviewer');
    if (reviewers.length === 0) return { ok: false, reason: 'no enabled member with role `reviewer`' };
    const failures: string[] = [];
    for (const reviewer of freshMembers(reviewers)) {
        if (coder !== undefined && reviewer.executor === coder.executor) {
            failures.push(
                `${reviewer.instanceId}: same executor profile as the coder (${reviewer.executor === '' ? 'unresolved' : reviewer.executor})`,
            );
            continue;
        }
        return { ok: true };
    }
    for (const reviewer of reviewers.filter((member) => hasReusableSession(member))) {
        failures.push(`${reviewer.instanceId}: reused session (${reviewer.session?.mode ?? 'unknown'})`);
    }
    return { ok: false, reason: failures.join('; ') };
}

/**
 * Map an `unavailable` dispatch to the action outcome (R3). Fallback to the
 * traditional subprocess surface happens ONLY when the run declares it
 * (`executorFallback: traditional`); otherwise the action fails explicitly
 * with the 0937 terminal reason `failed-agent` — never a silent downgrade.
 */
export function fleetUnavailableOutcome(
    reason: string,
    executorFallback: unknown,
    localMember = false,
): { mode: 'fallback'; fallbackReason: string } | { mode: 'fail'; error: string } {
    if (executorFallback === 'traditional') return { mode: 'fallback', fallbackReason: reason };
    // ADR-148 §3.2 / ADR-126 amendment: for a LOCAL member the cold subprocess rung is the
    // DEFAULT, not opt-in. An explicitly declared `executorFallback` of any other value keeps
    // today's semantics (fail), and a dispatch that never resolved a member is unchanged.
    if (executorFallback === undefined && localMember) return { mode: 'fallback', fallbackReason: reason };
    return { mode: 'fail', error: `agent.run: fleet executor unavailable — ${reason} (terminal reason: failed-agent)` };
}

/**
 * Resolve the member for a role or an advertised skill (R1, G82 1547 R3), or the reason no usable
 * member exists. A declared role match wins on its own; skill matches are the additive set, so a
 * project that declares no card skills behaves exactly as before.
 */
async function resolveMembers(
    declaration: AgentFleet,
    resolved: ResolvedFleet,
    role: string,
    skills?: (member: ResolvedFleetMember) => Promise<string[]>,
    row?: SpurOpRow,
): Promise<{ members: ResolvedFleetMember[] } | { unavailable: string }> {
    const byRole = resolved.members.filter((member) => member.enabled && member.role === role);
    let candidates = byRole;
    if (skills !== undefined) {
        const bySkill: ResolvedFleetMember[] = [];
        for (const member of resolved.members) {
            if (!member.enabled || byRole.includes(member)) continue;
            if ((await skills(member)).includes(role)) bySkill.push(member);
        }
        candidates = [...byRole, ...bySkill];
    }
    if (row !== undefined) {
        // 1581 R3: a member whose allowlist excludes this row is not a candidate. The diagnostic
        // names every skipped member and the row, so an operator sees which declaration to fix.
        const accepting = candidates.filter((member) => acceptsRow(member.accepts, row));
        if (accepting.length === 0 && candidates.length > 0) {
            const skipped = candidates.map((member) => member.instanceId).join(', ');
            return {
                unavailable: `no candidate accepts ${row.type}.${row.action} (skipped: ${skipped}) — extend their agent.fleet members[].accepts declaration`,
            };
        }
        candidates = accepting;
    }
    if (candidates.length === 0) {
        const memberIds = resolved.members.map((m) => m.instanceId).join(', ') || 'none';
        const missing = resolved.missing.join(', ') || 'none';
        return {
            unavailable: `no enabled fleet member for role '${role}' (members: ${memberIds}; missing: ${missing})`,
        };
    }
    let pool = candidates;
    if (FRESH_SESSION_ROLES.includes(role)) {
        const fresh = freshMembers(candidates);
        if (fresh.length === 0) {
            const carrying = candidates.map((m) => `${m.instanceId}:${m.session?.mode ?? 'unknown'}`).join(', ');
            return {
                unavailable: `ADR-121: role '${role}' requires a fresh member session per dispatch and every candidate carries a reused session (${carrying}) — reset the member session or declare an idle member`,
            };
        }
        pool = fresh;
    }
    // R1 tie-breaking follows the declared strategy: `rest` keeps declaration
    // order; `gtd` prefers a member with no reusable session in flight (never
    // ran, or one-shot) and falls back to declaration order (stable sort).
    // G82 1549 R3: the SAME ordered pool feeds failover, so a retriable failure steps to the next
    // eligible member instead of failing the stage.
    const ordered =
        declaration.strategy === 'gtd'
            ? [...pool].sort((a, b) => Number(hasReusableSession(a)) - Number(hasReusableSession(b)))
            : pool;
    if (ordered.length === 0) {
        return { unavailable: `no enabled fleet member for role '${role}'` };
    }
    return { members: ordered };
}

/** Failure classes a different member may retry in the same lane (G82 1549 R3). */
const RETRIABLE_FAILOVER = /quota|rate.?limit|too many requests|executor.?unavailable|capacity|overloaded/i;

/**
 * Dispatch one `agent.run` stage to a fleet member over the G4 control plane
 * (task 0942, ADR-126; G71 R1/R2/R5). Resolves a member by role (R1), persists
 * the prompt as a durable artifact, sends one keyed request through the shared
 * {@link A2aTaskService}, and resolves on that task's terminal outcome — never on a
 * terminal, never on a filesystem poll.
 * Never launches or drains members itself (ADR-116). Never throws.
 */
export async function dispatchToFleet(
    input: FleetDispatchInput,
    deps: FleetDispatchDeps,
): Promise<FleetDispatchResult> {
    let declaration: AgentFleet | null;
    let resolved: ResolvedFleet;
    try {
        declaration = await deps.fleet.load(input.projectPath);
        resolved = await deps.fleet.resolve(input.projectPath);
    } catch (error) {
        return { status: 'unavailable', reason: `fleet resolution failed: ${(error as Error).message}` };
    }
    if (declaration === null) {
        return {
            status: 'unavailable',
            reason: `no agent.fleet declaration at ${input.projectPath} (agent.fleet.enabled is false by default)`,
        };
    }
    // A persisted input-required handle is an explicit member address just like
    // `agent: <member>`. It remains addressable when the fleet autostart switch
    // is off, but it must still pass the enabled-member admission below.
    if (!declaration.enabled && input.member === undefined && input.resume?.memberId === undefined) {
        return { status: 'unavailable', reason: 'fleet is disabled (agent.fleet.enabled: false)' };
    }
    const pinnedResumeId = input.resume?.memberId;
    let candidates: ResolvedFleetMember[];
    if (pinnedResumeId !== undefined) {
        // Resume identity is stronger than the current role pool. A role may have
        // been reordered, changed, or otherwise resolved to a different member
        // since the question was recorded; answering that question must stay on
        // the member that owns its task/context.
        const pinned = resolveMemberAddress(resolved.members, pinnedResumeId);
        if ('unavailable' in pinned) return { status: 'unavailable', reason: pinned.unavailable };
        if (input.member !== undefined) {
            const addressed = resolveMemberAddress(resolved.members, input.member);
            if ('unavailable' in addressed || addressed.member.instanceId !== pinned.member.instanceId) {
                return {
                    status: 'unavailable',
                    reason: `resumed fleet handle member '${pinned.member.instanceId}' conflicts with requested member '${input.member}'`,
                };
            }
        }
        candidates = [pinned.member];
    } else {
        const resolution =
            input.member !== undefined
                ? resolveMemberAddress(resolved.members, input.member)
                : await resolveMembers(declaration, resolved, input.role, deps.skills, findSpurOpRow('stage', 'run'));
        if ('unavailable' in resolution) {
            return { status: 'unavailable', reason: resolution.unavailable };
        }
        candidates = 'member' in resolution ? [resolution.member] : resolution.members;
    }
    // G82 1549 R3: a retriable executor failure (quota, rate limit, executor unavailable) steps to
    // the NEXT eligible member in the same lane. `outcome-unknown` and `contract-violation` are
    // terminal for this attempt — the work may have run, so it is never replayed (ADR-126 A4).
    // 1555 R15 (F18): each candidate sends under its OWN stable request key. Reusing the stage key
    // for a second member collided with the first member's recorded request, so failover failed with
    // a keyed conflict instead of executing anywhere. The logical stage identity stays
    // `${runId}/${state}` (message id and parentRunId unchanged), and the first candidate keeps the
    // original key so existing recorded requests stay addressable.
    const identity = deliveryIdentity(input);
    const routePath = fleetRoutingPath(input.projectPath, input.runId, input.state, identity);
    const persisted = await readFleetDeliveryRouting(input.projectPath, input.runId, input.state, identity);
    if (
        routePath !== null &&
        (await fleetDeliveryRoutingState(input.projectPath, input.runId, input.state, identity)) === 'malformed'
    ) {
        return {
            status: 'unavailable',
            reason: `fleet stage routing evidence is malformed at ${routePath}; refusing to guess a member or replay work`,
        };
    }
    if (pinnedResumeId !== undefined && persisted !== null) {
        const pinnedMember = candidates[0];
        if (pinnedMember === undefined || persisted.memberId !== pinnedMember.instanceId) {
            return {
                status: 'unavailable',
                reason: `resumed fleet handle member '${pinnedMember?.instanceId ?? pinnedResumeId}' conflicts with persisted route member '${persisted.memberId}'; refusing to reroute`,
            };
        }
    }
    const selected =
        persisted === null ? undefined : candidates.find((member) => member.instanceId === persisted.memberId);
    if (persisted !== null && selected === undefined) {
        return {
            status: 'unavailable',
            reason: `fleet stage was durably selected for member '${persisted.memberId}', which is not in the current roster; refusing replay`,
        };
    }
    const attempts =
        persisted === null || selected === undefined
            ? candidates.map((member, index) => ({ member, requestKey: requestKeyFor(input, member, index) }))
            : [
                  { member: selected, requestKey: persisted.requestKey },
                  ...candidates
                      // Once a selection is restored, every fallback candidate gets a member-scoped
                      // key. Recomputing index zero after roster reorder would reuse the selected
                      // member's historical stage key and create a cross-recipient conflict.
                      .map((member) => ({ member, requestKey: memberScopedRequestKey(input, member) }))
                      .filter(({ member }) => member.instanceId !== selected.instanceId),
              ];
    let last: FleetDispatchResult | undefined;
    for (const { member, requestKey } of attempts) {
        // Screen new local deliveries. Remote admission uses the Agent Card.
        if (
            input.requiresCapabilities &&
            !input.resume &&
            member.a2a === undefined &&
            member.project === undefined &&
            persisted?.memberId !== member.instanceId
        ) {
            const gate = evaluateCapabilities(input.requiresCapabilities, member);
            if (!gate.ok) {
                last = { status: 'unavailable', reason: capabilityDiagnostic(member.executor, gate) };
                continue;
            }
        }
        const result = await dispatchToMember(input, deps, resolved, member, requestKey, async () => {
            await writeFleetDeliveryRouting(input.projectPath, {
                schema: 'spur.fleet-routing/v1',
                runId: input.runId,
                state: input.state,
                memberId: member.instanceId,
                requestKey,
                ...(identity?.actionId === undefined ? {} : { actionId: identity.actionId }),
                ...(identity?.attempt === undefined ? {} : { attempt: identity.attempt }),
            });
        });
        // An input-required handle is a live conversation, not a new role
        // dispatch. Even a definite not-started/unavailable/quota result must
        // surface to the caller; trying another member would answer the wrong
        // task/context and could execute a duplicate turn.
        if (input.resume !== undefined) return result;
        // `unavailable` from a member attempt means nothing was recorded for THIS member (no request
        // row, admission refusal, unwired transport) — definite not-started, so the next candidate may
        // take the work. `outcome-unknown` and `contract-violation` still stop the ladder.
        if (result.status === 'not-started' || result.status === 'unavailable') {
            last = result;
            continue;
        }
        if (result.status === 'failed' && RETRIABLE_FAILOVER.test(result.reason)) {
            last = result;
            continue;
        }
        // A persisted selection is an identity pin. Once that member has been read and its request
        // is not a definite retriable/not-started outcome, never fall through to a different member.
        return result;
    }
    return (
        last ?? {
            status: 'unavailable',
            reason: `no eligible fleet member for role '${input.role}' could take the work`,
        }
    );
}

/**
 * The durable request key one candidate sends under (1555 R15).
 *
 * The first candidate keeps the historical stage key `${runId}/${state}` — a request recorded before
 * this change stays addressable, and a replay re-attaches to it instead of sending again. Every later
 * candidate is member-scoped, so failover cannot collide with the first member's row and a replay of
 * the same stage re-attaches to the member that actually accepted the work.
 */
function requestKeyFor(input: FleetDispatchInput, member: ResolvedFleetMember, index: number): string {
    const identity = deliveryIdentity(input);
    const token = fleetDeliveryToken(identity);
    const stage = `${input.runId}/${input.state}${token === undefined ? '' : `/attempt/${token}`}`;
    return index === 0 ? stage : `${stage}/failover/${member.instanceId}`;
}

/** Stable fallback identity when a prior selected member is restored after roster reorder. */
function memberScopedRequestKey(input: FleetDispatchInput, member: ResolvedFleetMember): string {
    const identity = deliveryIdentity(input);
    const token = fleetDeliveryToken(identity);
    return `${input.runId}/${input.state}${token === undefined ? '' : `/attempt/${token}`}/failover/${member.instanceId}`;
}

/** The original accepted delivery identity wins over the current retry action identity. */
function deliveryIdentity(input: FleetDispatchInput): FleetDeliveryIdentity | undefined {
    const actionId = input.resume?.actionId ?? input.actionId;
    const attempt = input.resume?.attempt ?? input.attempt;
    return actionId === undefined && attempt === undefined ? undefined : { actionId, attempt };
}

/** One member's dispatch attempt; the failover loop above owns candidate selection (R3). */
async function dispatchToMember(
    input: FleetDispatchInput,
    deps: FleetDispatchDeps,
    resolved: ResolvedFleet,
    member: ResolvedFleetMember,
    requestKey: string,
    onAccepted?: () => Promise<void>,
): Promise<FleetDispatchResult> {
    void resolved;
    // Both A2A shapes go through the same admission: a project-addressed member (1395) advertises its
    // fencing through the card it resolves to, so it must be asked rather than assumed.
    if (member.a2a !== undefined || member.project !== undefined) {
        let writeFenced = false;
        try {
            writeFenced = deps.a2a !== undefined && (await deps.a2a.supportsWriteFencing(member));
        } catch (error) {
            return {
                status: 'unavailable',
                reason: `member "${member.instanceId}" A2A card: ${error instanceof Error ? error.message : String(error)}`,
                member,
            };
        }
        const mutation = a2aMutationReason(input, writeFenced);
        if (mutation !== null) return { status: 'unavailable', reason: mutation, member };
        if (deps.a2a === undefined) {
            return { status: 'unavailable', reason: 'A2A turn service is not wired', member };
        }
    }
    const fs = createNodeFileSystem(input.projectPath);
    const identity = deliveryIdentity(input);
    const promptPath =
        fleetPromptPath(input.projectPath, input.runId, input.state, identity) ??
        fs.resolve('.spur', 'run', input.runId, 'prompts', `${input.state}.md`);
    // G82 1547 R4 resume: answer the paused conversation instead of dispatching a new prompt.
    if (input.resume !== undefined) {
        const startedResume = deps.now();
        let resumed: A2aTurnOutcome | undefined;
        if (deps.a2a !== undefined && (member.a2a !== undefined || member.project !== undefined)) {
            try {
                resumed = await deps.a2a.resumeInput(
                    member,
                    {
                        taskId: input.resume.taskId,
                        contextId: input.resume.contextId,
                        ...(input.resume.round === undefined ? {} : { round: input.resume.round }),
                        ...(input.resume.runId === undefined ? {} : { runId: input.resume.runId }),
                    },
                    input.resume.answer,
                    { ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}) },
                );
            } catch (error) {
                return {
                    status: 'unavailable',
                    reason: `message answer to member '${member.instanceId}' failed: ${(error as Error).message}`,
                    member,
                };
            }
        } else {
            const answerRound = input.resume.round ?? 1;
            let answer: A2aTaskOutcome;
            try {
                answer = await deps.tasks.send(
                    a2aMemberOf(member),
                    {
                        messageId: `${input.resume.taskId}:answer:${answerRound}`,
                        from: 'spur',
                        body: input.resume.answer,
                        taskId: input.resume.taskId,
                        contextId: input.resume.contextId,
                    },
                    {
                        requestKey: `a2a:${member.instanceId}:${input.resume.taskId}:answer:${answerRound}`,
                        parentRunId: input.runId,
                    },
                );
            } catch (error) {
                return {
                    status: 'unavailable',
                    reason: `message answer to member '${member.instanceId}' failed: ${(error as Error).message}`,
                    member,
                };
            }
            resumed = {
                ...answer,
                messageId: input.resume.taskId,
                ...(answer.state === 'TASK_STATE_INPUT_REQUIRED'
                    ? {
                          inputRequired: {
                              prompt:
                                  answer.metadata.inputRequired?.prompt ??
                                  firstTextPart(answer.task?.status.message?.parts) ??
                                  answer.metadata.reason ??
                                  'the member needs input',
                              contextId:
                                  answer.metadata.inputRequired?.contextId ??
                                  answer.task?.contextId ??
                                  input.resume.contextId,
                              taskId: answer.metadata.inputRequired?.taskId ?? answer.task?.id ?? input.resume.taskId,
                              runId: answer.metadata.runId ?? input.resume.runId ?? '',
                              ...(answer.metadata.inputRequired?.workflowRunId === undefined
                                  ? input.resume.workflowRunId === undefined
                                      ? {}
                                      : { workflowRunId: input.resume.workflowRunId }
                                  : { workflowRunId: answer.metadata.inputRequired.workflowRunId }),
                              round: answer.metadata.inputRequired?.round ?? answerRound + 1,
                          },
                      }
                    : {}),
            };
        }
        return turnResult(resumed, member, input.resume.taskId, deps.now() - startedResume, promptPath, identity);
    }
    const expectFileAbs = input.expectFile !== undefined ? fs.resolve(input.expectFile) : undefined;
    const startedAt = deps.now();
    // ADR-057 durable artifact: the step prompt itself is persisted under the run;
    // the message body only NAMES it (plus the expectFile contract) so the member
    // reads the task from the project, not from the mailbox body.
    try {
        await fs.writeFile(promptPath, input.prompt);
    } catch (error) {
        return {
            status: 'unavailable',
            reason: `prompt artifact write failed at ${promptPath}: ${(error as Error).message}`,
            member,
        };
    }
    // An A2A member runs in ANOTHER install and cannot read this filesystem, so the pointer body
    // (ADR-057) would deliver nothing but a path it cannot open. It gets the prompt text itself; the
    // artifact above is still written here for the local audit trail.
    const remote = member.a2a !== undefined || member.project !== undefined;
    const body = remote
        ? [
              '[spur fleet dispatch — agent.run]',
              `run: ${input.runId}`,
              `state: ${input.state}`,
              `role: ${input.role}`,
              '',
              input.prompt,
              '',
          ].join('\n')
        : [
              '[spur fleet dispatch — agent.run]',
              `run: ${input.runId}`,
              `state: ${input.state}`,
              `role: ${input.role}`,
              `prompt artifact: ${promptPath}`,
              `expectFile: ${expectFileAbs ?? '(none declared)'}`,
              '',
              'Read your task prompt from the prompt artifact above.',
              ...(expectFileAbs !== undefined
                  ? [`On completion, write your result artifact to the expectFile path above.`]
                  : []),
              '',
          ].join('\n');
    let messageId: string;
    try {
        // The request identity is the stage's candidate-scoped key (1555 R15), so a resumed stage
        // replays instead of re-dispatching (0832). `fromId` is `spur` — the system address: a
        // workflow has no member identity, and `validateAgentId` rejects a colon, so the run id
        // rides `parentRunId` rather than faking an address (G11 R7).
        const refusal = await input.beforeSend?.(member);
        if (refusal !== undefined) return { status: 'unavailable', reason: refusal, member };
        const sent = await deps.tasks.send(
            a2aMemberOf(member),
            {
                messageId: requestKey,
                from: 'spur',
                body,
                // 1583 R2: the work item rides the message, so a receiver reads it from the op
                // instead of a sidecar file that a peer on another machine could never open.
                ...(input.workItem === undefined
                    ? {}
                    : {
                          op: {
                              schema: 'spur.op/v1',
                              type: 'stage',
                              id: input.state,
                              action: 'run',
                              payload: { workItem: input.workItem },
                          } as SpurOp,
                      }),
            },
            { requestKey, parentRunId: input.runId },
        );
        if (sent.task === undefined) {
            // Nothing was recorded, so a declared `executorFallback: traditional` may safely
            // re-run the stage on the subprocess surface.
            return {
                status: 'unavailable',
                reason: `message send to member '${member.instanceId}' failed: ${sent.metadata.reason ?? 'request was not recorded'}`,
                member,
            };
        }
        messageId = sent.task.id;
        try {
            // Persist the selected member BEFORE waiting on the remote/local outcome. A process
            // crash after acceptance must reattach by member + key, never restart at roster index 0.
            await onAccepted?.();
        } catch (_error) {
            return {
                status: 'outcome-unknown',
                memberId: member.instanceId,
                messageId,
            };
        }
    } catch (error) {
        return {
            status: 'unavailable',
            reason: `message send to member '${member.instanceId}' failed: ${(error as Error).message}`,
            member,
        };
    }
    if (member.a2a !== undefined || (member.project !== undefined && typeof deps.a2a?.runMessage === 'function')) {
        // With no serve this completes the claimed request in-process; a live member uses the
        // same transport in its loop. A stored remote task id makes a replay re-attach, not resend.
        try {
            const turn = await deps.a2a?.runMessage(member, messageId, {
                parentRunId: input.runId,
                ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
                work: input,
            });
            return turnResult(turn, member, messageId, deps.now() - startedAt, promptPath, identity);
        } catch {
            return {
                status: 'outcome-unknown',
                memberId: member.instanceId,
                messageId,
            };
        }
    }
    if (deps.runEphemeral !== undefined && !(await deps.live?.(member.instanceId))) {
        try {
            await deps.runEphemeral(member, messageId, {
                ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
            });
        } catch {
            return {
                status: 'outcome-unknown',
                memberId: member.instanceId,
                messageId,
            };
        }
    }
    let receipt: {
        status: ReturnType<typeof receiptWord>;
        messageId: string;
        runId?: string;
        reason?: string;
        remoteBranch?: string;
    };
    try {
        const outcome = await deps.tasks.awaitOutcome(a2aMemberOf(member), messageId, {
            timeoutMs: input.timeoutMs ?? Number.POSITIVE_INFINITY,
        });
        // A local member can pause for input too (G82 1547 R4): the task stays alive and the
        // question surfaces instead of being read as an unknown wait.
        if (outcome.state === 'TASK_STATE_INPUT_REQUIRED') {
            const handle = outcome.metadata.inputRequired;
            return {
                status: 'input-required',
                memberId: member.instanceId,
                messageId,
                prompt:
                    handle?.prompt ??
                    firstTextPart(outcome.task?.status.message?.parts) ??
                    outcome.metadata.reason ??
                    'the member needs input',
                remoteTaskId: handle?.taskId ?? outcome.task?.id ?? messageId,
                contextId: handle?.contextId ?? outcome.task?.contextId ?? messageId,
                member,
                durationMs: deps.now() - startedAt,
                promptPath,
                ...(outcome.metadata.runId === undefined ? {} : { runId: outcome.metadata.runId }),
                ...(handle?.workflowRunId === undefined ? {} : { workflowRunId: handle.workflowRunId }),
                round: handle?.round ?? 1,
                ...(identity?.actionId === undefined ? {} : { actionId: identity.actionId }),
                ...(identity?.attempt === undefined ? {} : { attempt: identity.attempt }),
            };
        }
        receipt = {
            status: receiptWord(outcome),
            messageId,
            ...(outcome.metadata.runId !== undefined ? { runId: outcome.metadata.runId } : {}),
            ...(outcome.metadata.remoteBranch !== undefined ? { remoteBranch: outcome.metadata.remoteBranch } : {}),
            // 1555 R15: the executor's own failure text is what the failover classifier reads. A
            // local member used to report a bare `errored`, so a quota exhaustion could never step
            // to the next candidate — the classification saw a word that carries no cause.
            ...(outcome.metadata.reason !== undefined ? { reason: outcome.metadata.reason } : {}),
        };
    } catch (error) {
        // The message IS queued: the member may already be working. This is
        // outcome-unknown, NEVER `unavailable` — an unavailable result authorizes a
        // declared fallback, and re-running the stage on the subprocess while the
        // member holds the same request executes it twice.
        void error;
        return { status: 'outcome-unknown', memberId: member.instanceId, messageId };
    }
    switch (receipt.status) {
        case 'completed': {
            if (expectFileAbs !== undefined && !(await fs.exists(expectFileAbs))) {
                return {
                    status: 'failed',
                    memberId: member.instanceId,
                    messageId: receipt.messageId,
                    reason: 'missing-artifact',
                    ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                };
            }
            return {
                status: 'completed',
                memberId: member.instanceId,
                messageId: receipt.messageId,
                durationMs: deps.now() - startedAt,
                promptPath,
                ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                ...(remote ? { member } : {}),
                ...(receipt.remoteBranch !== undefined ? { remoteBranch: receipt.remoteBranch } : {}),
            };
        }
        case 'failed':
            return {
                status: 'failed',
                memberId: member.instanceId,
                messageId: receipt.messageId,
                reason: receipt.reason ?? 'errored',
                ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                ...(remote ? { member } : {}),
            };
        case 'not-started':
            return { status: 'not-started', memberId: member.instanceId, messageId: receipt.messageId, member };
        default:
            return { status: 'outcome-unknown', memberId: member.instanceId, messageId: receipt.messageId };
    }
}
