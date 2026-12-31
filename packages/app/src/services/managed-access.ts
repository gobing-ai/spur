/**
 * G95 1750 — managed sender, destination and delegation policy (ADR-167).
 *
 * One pure decision function every protocol entry (A2A send/continue/cancel, the MCP worker lane)
 * calls BEFORE any write. Unmanaged members cannot publish. A managed member
 * denies by default: missing policy/principal, spoofed sender, unauthorized destination or intent,
 * typed work outside the operation allowlist, an unapproved write-fenced operation, a missing or
 * cyclic parent chain, or a delegation chain deeper than `maxDepth`. Denial messages name a stable
 * reason code and never disclose hidden members or credentials.
 *
 * Plain text and publication need their exact name in `operations`; a wildcard never grants them.
 * Publication also always needs an approval, for unmanaged members too.
 */

import type { ManagedFleetIntent, ManagedFleetPolicy } from '@gobing-ai/spur-config';
import { findOperation } from './operation-catalog';

/** The grant a plain-text `request` needs: prose names no operation, so the policy must opt in. */
export const TEXT_REQUEST_OPERATION = 'text.request';

/** True when the policy names the operation itself, not through a wildcard. */
export function namesOperation(policy: ManagedFleetPolicy | null | undefined, operation: string): boolean {
    return policy?.operations.includes(operation) === true;
}

/** True for an operation whose effect leaves Spur's control, such as a publication. */
export function isExternalOperation(operation: string | undefined): boolean {
    return operation !== undefined && findOperation(operation)?.effect === 'external';
}

/** Stable denial reason codes callers branch on and audits record. */
export type ManagedAccessDenyReason =
    | 'missing-policy'
    | 'missing-principal'
    | 'spoofed-sender'
    | 'destination-denied'
    | 'intent-denied'
    | 'operation-denied'
    | 'approval-required'
    | 'artifact-denied'
    | 'delegation-link-missing'
    | 'delegation-not-granted'
    | 'delegation-cycle'
    | 'delegation-depth';

/** One persisted delegation hop (nearest ancestor first). */
export interface ManagedParentHop {
    assignmentId?: string | null;
    member?: string | null;
    requester?: string | null;
}

/** Facts the guard authorizes over — derived from authentication, never the request body. */
export interface ManagedAccessInput {
    /** Verified caller id (principal) from the authenticated transport; absent = unauthenticated. */
    principal?: string;
    /** Sender the request claims; must equal the verified principal. */
    claimedSender: string;
    /** Resolved destination member instance id. */
    destination: string;
    intent: ManagedFleetIntent;
    /** Typed operation `<type>.<action>`, or `text.request`; absent when no work is requested. */
    operation?: string;
    /** Explicit approval / live write fence for write-shaped operations. */
    approved?: boolean;
    /** Artifact right requested (`read`/`write`) when the call touches an artifact. */
    artifact?: 'read' | 'write';
    /** Persisted parent chain, nearest ancestor first. */
    parents?: readonly ManagedParentHop[];
    /** The decorated member's `managed.policyRef`; absent/null = unmanaged member. */
    policyRef?: string | null;
    /** The resolved trusted project policy for `policyRef`; null/undefined = missing policy. */
    policy?: ManagedFleetPolicy | null;
}

/** Decision. Allowed carries nothing; a denial carries the stable reason code. */
export type ManagedAccessDecision =
    | { allowed: true }
    | { allowed: false; reason: ManagedAccessDenyReason; message: string };

/** Audit row recorded on every denial: actor, reason and correlation — never credentials. */
export interface ManagedAccessAudit {
    actor: string;
    destination: string;
    intent: string;
    reason: ManagedAccessDenyReason;
    correlationId?: string;
}

function deny(reason: ManagedAccessDenyReason, message: string): ManagedAccessDecision {
    return { allowed: false, reason, message: `access denied: ${reason} (${message})` };
}

/** `<type>.<action>` glob: `*` matches every remaining character. */
function matchesGlob(pattern: string, value: string): boolean {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`).test(value);
}

function listed(list: readonly string[], value: string): boolean {
    return list.includes('*') || list.includes(value);
}

/** Authorize one managed call. Pure; the caller records the audit and converts denial to a refusal. */
export function authorizeManagedAccess(input: ManagedAccessInput): ManagedAccessDecision {
    const external = isExternalOperation(input.operation);
    // Unmanaged members keep their existing path (G92/G84 contracts preserved), publication aside.
    if (input.policyRef === undefined || input.policyRef === null) {
        if (!external) return { allowed: true };
        return input.approved === true
            ? deny('operation-denied', `operation "${input.operation}" requires an exact policy grant`)
            : deny('approval-required', `operation "${input.operation}" requires an approved decision`);
    }
    const policy = input.policy ?? null;
    if (policy === null) {
        return deny('missing-policy', `policy "${input.policyRef}" is not defined in this project`);
    }
    if (input.principal === undefined || input.principal.trim() === '') {
        return deny('missing-principal', 'an authenticated principal is required');
    }
    if (input.claimedSender !== input.principal) {
        return deny('spoofed-sender', 'the claimed sender is not the authenticated caller');
    }
    if (!listed(policy.callers, input.principal)) {
        return deny('missing-principal', 'the authenticated caller is not granted by this policy');
    }
    if (!listed(policy.destinations, input.destination)) {
        // Disclosure-safe: never names hidden members or explains what does exist.
        return deny('destination-denied', 'the destination is not permitted');
    }
    if (!policy.intents.includes(input.intent)) {
        return deny('intent-denied', `intent "${input.intent}" is not permitted`);
    }
    if (input.operation !== undefined) {
        const allowedOperation =
            external || input.operation === TEXT_REQUEST_OPERATION
                ? namesOperation(policy, input.operation)
                : policy.operations.some((pattern) => matchesGlob(pattern, input.operation as string));
        if (!allowedOperation) {
            return deny('operation-denied', `operation "${input.operation}" is not permitted`);
        }
        const needsApproval =
            external || policy.approvedOperations.some((pattern) => matchesGlob(pattern, input.operation as string));
        if (needsApproval && input.approved !== true) {
            return deny('approval-required', `operation "${input.operation}" requires an approved write fence`);
        }
    }
    if (input.artifact !== undefined && !policy.artifacts.includes(input.artifact)) {
        return deny('artifact-denied', `artifact ${input.artifact} right is not granted`);
    }
    const parents = input.parents ?? [];
    const seen = new Set<string>();
    for (const [index, hop] of parents.entries()) {
        if (
            hop.assignmentId === undefined ||
            hop.assignmentId === null ||
            hop.member === undefined ||
            hop.member === null ||
            hop.member.trim() === ''
        ) {
            return deny('delegation-link-missing', 'a persisted parent link is missing');
        }
        if (seen.has(hop.member)) {
            return deny('delegation-cycle', 'the delegation chain repeats a member');
        }
        seen.add(hop.member);
        const requester = hop.requester ?? '';
        if (requester !== input.principal && !listed(policy.callers, requester)) {
            return deny('delegation-not-granted', 'a delegation ancestor is not granted by this policy');
        }
        if (index + 1 > policy.maxDepth) {
            return deny('delegation-depth', `delegation depth exceeds the policy limit "${policy.maxDepth}"`);
        }
    }
    return { allowed: true };
}
