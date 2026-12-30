/**
 * G95 1750: server-side wiring for the managed-access guard. Resolves a member's trusted project
 * policy through the FleetService declaration seam and records denial audits (actor, reason and
 * correlation only — never credentials). Unmanaged members (no `managed.policyRef`) are untouched.
 */
import {
    authorizeManagedAccess,
    FleetService,
    type ManagedAccessAudit,
    type ManagedAccessDecision,
} from '@gobing-ai/spur-app';
import type { ManagedFleetPolicy } from '@gobing-ai/spur-config';
import type { ServerContext } from '../context';

function fleetFor(ctx: ServerContext): FleetService {
    const reload = typeof ctx.reloadAgentConfig === 'function' ? ctx.reloadAgentConfig.bind(ctx) : undefined;
    return new FleetService({
        fs: ctx.fs,
        ...(reload === undefined ? {} : { reloadAgentConfig: reload }),
    });
}

/** Resolve a `policyRef` from the project's declaration; null = missing policy. */
export function managedPolicyResolver(ctx: ServerContext): (policyRef: string) => Promise<ManagedFleetPolicy | null> {
    const fleet = fleetFor(ctx);
    return (policyRef) => fleet.managedPolicy(policyRef);
}

/** Audit a refusal: actor, reason, destination and intent only. */
export function managedAudit(ctx: ServerContext): (event: ManagedAccessAudit) => void {
    return (event) => {
        ctx.logger?.info?.(
            `managed access denied: reason=${event.reason} actor=${event.actor} destination=${event.destination} intent=${event.intent}`,
        );
    };
}

/**
 * Worker-lane authorization (claim/settle): resolve the bound member's policyRef from the fleet
 * declaration and apply the same policy. Only an unmanaged member follows the legacy path.
 */
export function managedWorkerAuthorize(
    ctx: ServerContext,
): (input: {
    memberId: string;
    callerId: string;
    intent: 'claim' | 'settle';
}) => Promise<ManagedAccessDecision | null> {
    const fleet = fleetFor(ctx);
    return async (input) => {
        const members = await fleet.memberAddresses(ctx.cwd);
        const policyRef = members.find((member) => member.instanceId === input.memberId)?.policyRef;
        if (policyRef === undefined) return null;
        const policy = await fleet.managedPolicy(policyRef);
        const decision = authorizeManagedAccess({
            principal: input.callerId,
            claimedSender: input.callerId,
            destination: input.memberId,
            intent: input.intent,
            policyRef,
            policy,
        });
        if (!decision.allowed) {
            managedAudit(ctx)({
                actor: input.callerId,
                destination: input.memberId,
                intent: input.intent,
                reason: decision.reason,
            });
        }
        return decision;
    };
}

/** Apply the destination's request policy before exposing roster entries or assignments. */
export async function managedMemberVisible(
    member: { instanceId: string; policyRef?: string },
    actor: string,
    resolve: (ref: string) => Promise<ManagedFleetPolicy | null>,
): Promise<boolean> {
    if (member.policyRef === undefined) return true;
    return authorizeManagedAccess({
        principal: actor,
        claimedSender: actor,
        destination: member.instanceId,
        intent: 'request',
        policyRef: member.policyRef,
        policy: await resolve(member.policyRef),
    }).allowed;
}
