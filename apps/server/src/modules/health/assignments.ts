/**
 * G95 1755 — operator assignment view projection (GET /api/project/fleet/assignments).
 *
 * Reads the SAME ledger the scoped bot tools read (`inbox_messages` request rows, pull claims,
 * artifact metadata, managed policies and capacity observations) and projects authorized rows only.
 * Visibility is applied BEFORE filtering, counts and pagination: a member whose trusted policy does
 * not grant the caller (or has no readable policy) is hidden — no row, no count, no failure detail.
 * A direct-link filter that names a hidden/unknown member or parent is refused (403), and a project
 * filter naming another project is refused. Response bodies carry no credentials, hidden ids or
 * storage paths.
 */

import { authorizeManagedAccess, FleetService, normalizeProjectPath } from '@gobing-ai/spur-app';
import type { ManagedFleetPolicy } from '@gobing-ai/spur-config';
import { BotArtifactDao, WorkerPullClaimDao } from '@gobing-ai/spur-domain';
import type { ServerContext } from '../../context';

/** One authorized assignment row (wire shape shared with packages/contracts fleet DTO). */
export interface FleetAssignmentRow {
    id: string;
    threadId: string;
    contextId: string;
    deployment: string | null;
    member: string;
    parentAssignmentId: string | null;
    wbs: string | null;
    state:
        | 'queued'
        | 'working'
        | 'waiting-input'
        | 'waiting-approval'
        | 'completed'
        | 'failed'
        | 'cancelled'
        | 'outcome-unknown';
    approval: 'required' | 'granted' | null;
    cancellation: 'pending' | 'confirmed' | null;
    usage: {
        status: 'fresh' | 'unknown';
        availableSlots: number | null;
        unknownReason: string | null;
        observedAt: number | null;
        ageMs: number | null;
    };
    observationAgeMs: number | null;
    failureReason: string | null;
    evidence: Array<{ reference: string; mediaType: string; size: number; digest: string }>;
    attempts: Array<{ attempt: number; state: string; outcome: string | null }>;
    createdAt: number;
}

/** Result envelope for the assignments route. */
export type FleetAssignmentsRouteResult =
    | { status: 200; body: Record<string, unknown> }
    | { status: 403; body: { error: 'forbidden'; reason: string } };

const PAGE_SIZE = 50;

function parseJson(raw: string | null | undefined): Record<string, unknown> {
    if (raw === null || raw === undefined) return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

function usageFor(
    member: string,
    observations: readonly { member: string; observedAt: number; validUntil: number; availableSlots?: number | null }[],
    now: number,
): FleetAssignmentRow['usage'] {
    const observation = observations.find((entry) => entry.member === member);
    if (observation === undefined) {
        return { status: 'unknown', availableSlots: null, unknownReason: 'missing', observedAt: null, ageMs: null };
    }
    const { observedAt, validUntil, availableSlots } = observation;
    if (!Number.isFinite(observedAt) || !Number.isFinite(validUntil)) {
        return { status: 'unknown', availableSlots: null, unknownReason: 'invalid', observedAt: null, ageMs: null };
    }
    if (observedAt > now) {
        return { status: 'unknown', availableSlots: null, unknownReason: 'future', observedAt, ageMs: null };
    }
    if (now >= validUntil) {
        return {
            status: 'unknown',
            availableSlots: null,
            unknownReason: 'stale',
            observedAt,
            ageMs: now - observedAt,
        };
    }
    if (
        availableSlots === undefined ||
        availableSlots === null ||
        !Number.isFinite(availableSlots) ||
        availableSlots < 0 ||
        !Number.isInteger(availableSlots)
    ) {
        return {
            status: 'unknown',
            availableSlots: null,
            unknownReason: 'invalid',
            observedAt,
            ageMs: now - observedAt,
        };
    }
    return { status: 'fresh', availableSlots, unknownReason: null, observedAt, ageMs: now - observedAt };
}

/** Project the authorized assignment view for one caller. */
export async function projectFleetAssignments(input: {
    ctx: ServerContext;
    actor: string;
    boundMember?: string;
    query: Record<string, string | undefined>;
}): Promise<FleetAssignmentsRouteResult> {
    const { ctx, actor, query } = input;
    const now = Date.now();
    const project = normalizeProjectPath(ctx.cwd);
    if (query.project !== undefined && normalizeProjectPath(query.project) !== project) {
        return { status: 403, body: { error: 'forbidden', reason: 'project-out-of-scope' } };
    }
    const fleet = new FleetService({
        fs: ctx.fs,
        ...(typeof ctx.reloadAgentConfig === 'function' ? { reloadAgentConfig: ctx.reloadAgentConfig.bind(ctx) } : {}),
        openDb: ctx.getDb.bind(ctx),
    });
    const members = await fleet.memberAddresses(project);
    const memberById = new Map(members.map((member) => [member.instanceId, member]));
    const policyByMember = new Map<string, ManagedFleetPolicy | null>();
    for (const member of members) {
        if (member.policyRef === undefined) continue;
        policyByMember.set(member.instanceId, await fleet.managedPolicy(member.policyRef));
    }
    /** Operator/caller visibility of one member: unmanaged members are visible; a managed member
     * is visible only when its trusted policy grants this caller (missing policy = hidden). */
    const memberVisible = (instanceId: string): boolean => {
        const member = memberById.get(instanceId);
        if (member === undefined) return false;
        const policyRef = member.policyRef;
        if (policyRef === undefined) return true;
        const policy = policyByMember.get(instanceId);
        if (policy === null || policy === undefined) return false;
        const decision = authorizeManagedAccess({
            principal: actor,
            claimedSender: actor,
            destination: instanceId,
            intent: 'request',
            policyRef,
            policy,
        });
        return decision.allowed;
    };

    const db = await ctx.getDb();
    const claims = new WorkerPullClaimDao(db);
    const artifacts = new BotArtifactDao(db);
    const observations = (await ctx.capacityObservations?.()) ?? [];
    const { messages } = await ctx.inbox().timeline({});
    const visibleArtifactRows = async (taskId: string) => {
        const rows = await artifacts.listByTask(project, taskId);
        const out: FleetAssignmentRow['evidence'] = [];
        for (const row of rows) {
            if (row.revokedAt !== null || row.expiresAt <= now) continue;
            const allowed =
                row.creator === actor ||
                row.recipient === actor ||
                (input.boundMember !== undefined && row.recipient === input.boundMember);
            if (!allowed) continue;
            out.push({ reference: row.reference, mediaType: row.mediaType, size: row.size, digest: row.digest });
        }
        return out;
    };

    // Visibility FIRST: a hidden member contributes no row, count or failure detail.
    const authorized: FleetAssignmentRow[] = [];
    for (const message of messages) {
        if (message.kind !== 'request') continue;
        if (!memberVisible(message.toId)) continue;
        const claim = await claims.getByTask(project, message.id);
        const waiting = parseJson(claim?.waitingJson);
        const outcome = claim?.outcome ?? null;
        const waitingActive = claim?.waitingJson != null && waiting.consumed !== true;
        let state: FleetAssignmentRow['state'];
        if (claim === undefined) state = 'queued';
        else if (outcome === 'outcome-unknown' || claim.state === 'expired') state = 'outcome-unknown';
        else if (outcome === 'canceled') state = 'cancelled';
        else if (claim.state === 'completed') state = 'completed';
        else if (claim.state === 'failed') state = 'failed';
        else if (waitingActive) state = waiting.responder === undefined ? 'waiting-input' : 'waiting-approval';
        else state = 'working';
        const cancellation: FleetAssignmentRow['cancellation'] =
            outcome === 'canceled' ? 'confirmed' : outcome === 'cancel-requested' ? 'pending' : null;
        const approval: FleetAssignmentRow['approval'] =
            claim?.waitingJson == null ? null : waiting.consumed === true ? 'granted' : 'required';
        const member = memberById.get(message.toId);
        const usage = usageFor(message.toId, observations, now);
        authorized.push({
            id: message.id,
            threadId: message.threadId,
            contextId: message.contextId ?? message.threadId ?? message.id,
            deployment: member?.logicalBotId ?? null,
            member: message.toId,
            parentAssignmentId: message.parentAssignmentId ?? null,
            wbs: message.wbs ?? null,
            state,
            approval,
            cancellation,
            usage,
            observationAgeMs: usage.ageMs,
            failureReason: message.error ?? null,
            evidence: await visibleArtifactRows(message.id),
            attempts:
                claim === undefined ? [] : [{ attempt: claim.attempts, state: claim.state, outcome: claim.outcome }],
            createdAt: message.createdAt,
        });
    }

    // Direct-link filters must name an authorized entity; otherwise the link is refused.
    if (query.member !== undefined && !memberVisible(query.member)) {
        return { status: 403, body: { error: 'forbidden', reason: 'member-not-visible' } };
    }
    if (query.parent !== undefined && !authorized.some((row) => row.id === query.parent)) {
        return { status: 403, body: { error: 'forbidden', reason: 'parent-not-visible' } };
    }
    if (query.type !== undefined && query.type !== 'request') {
        authorized.length = 0;
    }
    const filtered = authorized.filter(
        (row) =>
            (query.member === undefined || row.member === query.member) &&
            (query.parent === undefined || row.parentAssignmentId === query.parent) &&
            (query.provider === undefined || row.deployment === query.provider) &&
            (query.state === undefined || row.state === query.state),
    );

    // Counts and pagination over the authorized, filtered set.
    const counts: Record<string, number> = {};
    for (const row of filtered) counts[row.state] = (counts[row.state] ?? 0) + 1;
    const start = query.cursor === undefined ? 0 : Number.parseInt(query.cursor, 10) || 0;
    const page = filtered.slice(start, start + PAGE_SIZE);
    const nextCursor = start + PAGE_SIZE < filtered.length ? String(start + PAGE_SIZE) : null;
    return {
        status: 200,
        body: { project, items: page, nextCursor, counts },
    };
}
