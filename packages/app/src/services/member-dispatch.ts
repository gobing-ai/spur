import { randomUUID } from 'node:crypto';
import type { A2aTurnOutcome, A2aWorkShape } from './a2a-member-transport';
import { type A2aTaskOutcome, notStarted, taskOutcome } from './a2a-task-mapping';
import type { A2aTaskService } from './a2a-task-service';
import type { FleetDispatcher } from './fleet-dispatcher';
import type { ResolvedFleetMember } from './fleet-service';
import { OPERATOR_INBOX_ID } from './inbox-service';

/**
 * One named-member dispatch (G81 1511, ADR-148 §3.2): card-based routing with an
 * ephemeral one-task member loop when no live loop is running.
 *
 * | card | route |
 * | --- | --- |
 * | local (`executor` declared, no `a2a`/`project`) | `A2aTaskService.send` + live loop or ephemeral `messageId` loop |
 * | remote (`a2a` or `project` declared) | `A2aMemberTransport` (or live member loop) |
 * | disabled / no executor | `unavailable` with the fix named |
 */
export type MemberDispatchResult =
    | {
          route: 'local' | 'remote';
          member: ResolvedFleetMember;
          outcome: A2aTaskOutcome;
          messageId: string;
          reason: string;
          output?: string;
      }
    /**
     * Nothing can be dispatched. `addressMatched` separates the two cases a caller must
     * treat differently: `false` = the value is not a member at all, so the other
     * `--agent` rungs keep their meaning; `true` = a member (or an ambiguous address)
     * MATCHED and refuses — never a silent re-target (1333 review P2-1).
     */
    | { route: 'unavailable'; reason: string; addressMatched: boolean };

/**
 * Default bound on the warm receipt wait: the CLI's own wait budget
 * (`DEFAULT_TRACE_FOLLOW_TIMEOUT_MS`, 10 min), so a stuck member ends as
 * `outcome-unknown` instead of blocking the command forever (ADR-126 A4: a wait
 * that stops without a receipt is never re-run on another delivery).
 */
export const DEFAULT_MEMBER_WAIT_MS = 600_000;

/** Injected seams: the declared roster, the liveness probe, local task service, and remote transport. */
export interface MemberDispatchDeps {
    /** Declared + resolved fleet members (config only — no liveness). */
    members(): Promise<ResolvedFleetMember[]>;
    /** Is this instance live under `spur self serve` right now? */
    live(instanceId: string): Promise<boolean>;
    /** 1510 shared task service for local member routing. */
    tasks?: Pick<A2aTaskService, 'send' | 'get' | 'awaitOutcome'>;
    /** Ephemeral one-task loop runner when a local member is not live. */
    runEphemeral?: (
        member: ResolvedFleetMember,
        messageId: string,
        opts: { timeoutMs?: number; signal?: AbortSignal; work?: A2aWorkShape },
    ) => Promise<void>;
    /** Fleet dispatcher for live remote turns and A2A enqueue. */
    dispatcher?: Pick<FleetDispatcher, 'dispatch'> & Partial<Pick<FleetDispatcher, 'enqueue'>>;
    /** In-process A2A turn driver (no serve); the live path still uses the keyed request. */
    a2a?: (
        member: ResolvedFleetMember,
        prompt: string,
        opts: {
            dispatcher: Pick<FleetDispatcher, 'enqueue'>;
            fromId: string;
            timeoutMs?: number;
            work?: A2aWorkShape;
        },
    ) => Promise<A2aTurnOutcome>;
    /** Artifact text for a completed remote A2A run. */
    a2aOutput?: (runId: string) => Promise<string | undefined>;
}

/**
 * Match an `--agent <address>` value against the declared roster: the full
 * instance id wins, then the member's local id (`coder` for `proj-coder`).
 * Both comparisons are EXACT — a fragment of an id is never a fuzzy pick, and
 * two local-id candidates are a declaration ambiguity, never a silent pick.
 *
 * Only ENABLED members resolve: `--agent` naming a disabled member is the same
 * refusal the role path already makes (`resolveMember` in `fleet-dispatch.ts`),
 * so the CLI and a workflow step share one resolution (1333 R5).
 */
export function resolveMemberAddress(
    members: readonly ResolvedFleetMember[],
    address: string,
): { member: ResolvedFleetMember } | { unavailable: string; addressMatched: boolean } {
    const enabled = members.filter((member) => member.enabled);
    const exact = enabled.find((member) => member.instanceId === address);
    if (exact !== undefined) return { member: exact };
    const local = enabled.filter((member) => member.localId === address);
    if (local.length === 1 && local[0] !== undefined) return { member: local[0] };
    const declared = members.map((member) => member.instanceId).join(', ') || 'none';
    if (local.length > 1) {
        return {
            unavailable: `"${address}" matches ${local.length} declared fleet members (${local
                .map((member) => member.instanceId)
                .join(', ')}) — address one by its full instance id`,
            addressMatched: true,
        };
    }
    const disabled = members.find(
        (member) => !member.enabled && (member.instanceId === address || member.localId === address),
    );
    if (disabled !== undefined) {
        return {
            unavailable: `member "${disabled.instanceId}" — ${memberDelivery(disabled, false).reason}`,
            addressMatched: true,
        };
    }
    return { unavailable: `no declared fleet member "${address}" (declared: ${declared})`, addressMatched: false };
}

/**
 * Which route a member takes now. Pure: liveness arrives from the caller's
 * probe, so the same function answers `spur agent doctor` and the dispatch path.
 */
export function memberDelivery(
    member: ResolvedFleetMember,
    live: boolean,
): { route: 'local' | 'remote'; reason: string } | { route: 'unavailable'; reason: string } {
    if (!member.enabled) {
        return {
            route: 'unavailable',
            reason: 'member is disabled (agent.fleet.members[].enabled: false) — enable it or address another member',
        };
    }
    if (member.a2a !== undefined || member.project !== undefined) {
        return {
            route: 'remote',
            reason: live
                ? 'remote card — live member loop drives the remote turn'
                : 'remote card — A2A transport drives the remote turn',
        };
    }
    if (member.executor === '') {
        return {
            route: 'unavailable',
            reason: 'member has no resolved executor — declare an executor or a resolvable role for it',
        };
    }
    return {
        route: 'local',
        reason: live
            ? 'local card — live member loop'
            : `local card — ephemeral member loop on executor '${member.executor}'`,
    };
}

/**
 * Dispatch one prompt to a named member. Returns the route and shared `A2aTaskOutcome` —
 * a value, never a throw — so the caller (CLI or workflow) only maps it to an exit status.
 */
export async function dispatchToNamedMember(
    address: string,
    prompt: string,
    deps: MemberDispatchDeps,
    opts: { timeoutMs?: number; signal?: AbortSignal; work?: A2aWorkShape; messageId?: string } = {},
): Promise<MemberDispatchResult> {
    const resolution = resolveMemberAddress(await deps.members(), address);
    if ('unavailable' in resolution) {
        return { route: 'unavailable', reason: resolution.unavailable, addressMatched: resolution.addressMatched };
    }
    const member = resolution.member;
    const dispatcher = deps.dispatcher;
    const live = await deps.live(member.instanceId);
    const chosen = memberDelivery(member, live);
    if (chosen.route === 'unavailable') {
        return {
            route: 'unavailable',
            reason: `member "${member.instanceId}" — ${chosen.reason}`,
            addressMatched: true,
        };
    }
    if (chosen.route === 'remote') {
        if (!live) {
            if (deps.a2a === undefined || dispatcher?.enqueue === undefined) {
                return {
                    route: 'unavailable',
                    reason: `member "${member.instanceId}" declares a2a but no A2A turn service is wired`,
                    addressMatched: true,
                };
            }
            const turn = await deps.a2a(member, prompt, {
                dispatcher: { enqueue: dispatcher.enqueue.bind(dispatcher) },
                fromId: OPERATOR_INBOX_ID,
                ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
                ...(opts.work !== undefined ? { work: opts.work } : {}),
            });
            return {
                route: 'remote',
                member,
                outcome: taskOutcome(turn.state, turn.metadata),
                messageId: turn.messageId,
                reason: turn.metadata.reason ?? chosen.reason,
                ...(turn.output !== undefined ? { output: turn.output } : {}),
            };
        }
        if (dispatcher === undefined) {
            return {
                route: 'unavailable',
                reason: `member "${member.instanceId}" has no wired fleet dispatcher`,
                addressMatched: true,
            };
        }
        const receipt = await dispatcher.dispatch(
            { member: member.instanceId, fromId: OPERATOR_INBOX_ID, body: prompt },
            {
                timeoutMs: opts.timeoutMs ?? DEFAULT_MEMBER_WAIT_MS,
                ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
            },
        );
        const output =
            receipt.status === 'completed' && receipt.runId !== undefined
                ? await deps.a2aOutput?.(receipt.runId)
                : undefined;
        const outcome: A2aTaskOutcome =
            receipt.status === 'completed'
                ? taskOutcome('TASK_STATE_COMPLETED', {
                      ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                  })
                : receipt.status === 'failed'
                  ? taskOutcome('TASK_STATE_FAILED', {
                        ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                        reason: 'failed',
                    })
                  : receipt.status === 'not-started'
                    ? notStarted('member did not claim request')
                    : taskOutcome('TASK_STATE_WORKING', {
                          outcome: 'outcome-unknown',
                          ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
                      });
        return {
            route: 'remote',
            member,
            outcome,
            messageId: receipt.messageId,
            reason: chosen.reason,
            ...(output !== undefined ? { output } : {}),
        };
    }

    // Local card: route through 1510's A2aTaskService and either a live loop or one ephemeral messageId-bound loop.
    if (deps.tasks === undefined) {
        return {
            route: 'unavailable',
            reason: `member "${member.instanceId}" has no wired local task service`,
            addressMatched: true,
        };
    }
    const clientMessageId = opts.messageId ?? randomUUID();
    const sent = await deps.tasks.send(
        member,
        { messageId: clientMessageId, from: OPERATOR_INBOX_ID, body: prompt },
        { ...(opts.work !== undefined ? { work: opts.work } : {}) },
    );
    if (sent.metadata.outcome === 'not-started' || sent.task === undefined) {
        return {
            route: 'local',
            member,
            outcome: sent,
            messageId: clientMessageId,
            reason: sent.metadata.reason ?? chosen.reason,
        };
    }
    const taskId = sent.task.id;
    if (!live) {
        if (deps.runEphemeral === undefined) {
            return {
                route: 'unavailable',
                reason: `member "${member.instanceId}" is not live and no ephemeral loop runner is wired`,
                addressMatched: true,
            };
        }
        await deps.runEphemeral(member, taskId, {
            timeoutMs: opts.timeoutMs ?? DEFAULT_MEMBER_WAIT_MS,
            ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
            ...(opts.work !== undefined ? { work: opts.work } : {}),
        });
    }
    const outcome = await deps.tasks.awaitOutcome(member, taskId, {
        timeoutMs: live ? (opts.timeoutMs ?? DEFAULT_MEMBER_WAIT_MS) : 0,
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
    });
    const output = outcome.task?.artifacts?.[0]?.parts[0]?.text;
    return {
        route: 'local',
        member,
        outcome,
        messageId: taskId,
        reason: outcome.metadata.reason ?? chosen.reason,
        ...(output !== undefined ? { output } : {}),
    };
}
