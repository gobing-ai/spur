/**
 * G95 1748 — source-owned ("managed") fleet roster reconciliation.
 *
 * One authorized source owner proposes a desired set of fleet members with stable explicit ids.
 * Planning returns a per-member decision (create / update / unchanged / conflict / drain) and
 * rejects duplicate ids, ownership conflicts, invalid transports and any change that would move
 * another member's allocated id. Applying re-reads and re-plans inside the shared config
 * transaction (`transactConfigDocument`), rejects a stale revision, preserves comments, order and
 * unmanaged entries, and skips the write when nothing changed. Omitted owned members are marked
 * `managed.draining` (no new claims) rather than deleted; only {@link retireManagedFleetMember}
 * removes a declaration.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Document, isAlias, isMap, isScalar, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml';
import { ExecutorUpdateError, transactConfigDocument } from './executor-update';
import { type FleetMember, FleetMemberEntrySchema, memberLocalId } from './index';

/** Project config path every fleet transaction edits. */
export function managedFleetConfigPath(projectPath: string): string {
    return join(projectPath, '.spur', 'config.yaml');
}

/** Stable revision = sha256 of the raw project config bytes. */
export function configRevision(raw: string | Uint8Array): string {
    return createHash('sha256').update(raw).digest('hex');
}

/** Stable rejection codes callers branch on. */
export type ManagedFleetErrorCode =
    | 'STALE_REVISION'
    | 'DUPLICATE_ID'
    | 'OWNERSHIP_CONFLICT'
    | 'INVALID_TRANSPORT'
    | 'ALLOCATED_ID_CHANGE'
    | 'NOT_MANAGED'
    | 'NOT_DRAINED'
    | 'MEMBER_ACTIVE'
    | 'CONFIG_MISSING';

/** Typed managed-fleet rejection. */
export class ManagedFleetError extends Error {
    override name = 'ManagedFleetError';
    constructor(
        readonly code: ManagedFleetErrorCode,
        message: string,
    ) {
        super(message);
    }
}

/** One desired managed member: every fleet member field plus explicit id and source metadata. */
export type ManagedFleetMemberDesired = Omit<FleetMember, 'managed' | 'id'> & {
    id: string;
    logicalBotId: string;
    capabilities?: string[];
    policyRef?: string;
};

/** Per-member decision vocabulary. */
export type ManagedFleetDecisionKind = 'create' | 'update' | 'unchanged' | 'conflict' | 'drain';

/** One member's planned decision. */
export interface ManagedFleetPlanEntry {
    id: string;
    decision: ManagedFleetDecisionKind;
    reason?: string;
}

/** A reconcile plan for one project + source owner. */
export interface ManagedFleetPlan {
    projectPath: string;
    sourceOwner: string;
    /** Current config revision the plan was computed against. */
    revision: string;
    entries: ManagedFleetPlanEntry[];
    hasChanges: boolean;
}

/** Input for planning or applying a reconcile. */
export interface ManagedFleetRequest {
    projectPath: string;
    sourceOwner: string;
    /** Revision the caller planned against; a mismatch rejects the apply. */
    expectedRevision?: string;
    desired: readonly ManagedFleetMemberDesired[];
}

/** Result of a committed (or skipped) reconcile, plus the resulting revision. */
export interface ManagedFleetApplyResult {
    plan: ManagedFleetPlan;
    written: boolean;
    /** Revision after the apply (the written bytes' hash, or the current one when unchanged). */
    revision: string;
}

type PlainMember = Record<string, unknown>;

/** Canonical value key: object keys sorted, undefined dropped, arrays order-preserved. */
function canonical(value: unknown): string {
    const sort = (input: unknown): unknown => {
        if (Array.isArray(input)) return input.map(sort);
        if (input !== null && typeof input === 'object') {
            const out: Record<string, unknown> = {};
            for (const key of Object.keys(input as Record<string, unknown>).sort()) {
                const v = (input as Record<string, unknown>)[key];
                if (v === undefined) continue;
                out[key] = sort(v);
            }
            return out;
        }
        return input;
    };
    return JSON.stringify(sort(value));
}

function toPlain(node: unknown, doc: Document): unknown {
    if (isAlias(node)) return toPlain(node.resolve(doc), doc);
    if (isMap(node)) {
        const out: PlainMember = {};
        for (const pair of node.items) {
            if (!isScalar(pair.key)) continue;
            out[String(pair.key.value)] = toPlain(pair.value, doc);
        }
        return out;
    }
    if (isSeq(node)) return node.items.map((item) => toPlain(item, doc));
    if (isScalar(node)) return node.value;
    return undefined;
}

/** Desired member → the config entry object (declared fields + `managed` metadata). */
function toEntry(sourceOwner: string, desired: ManagedFleetMemberDesired): PlainMember {
    const { logicalBotId, capabilities, policyRef, ...fields } = desired;
    return {
        ...fields,
        managed: {
            sourceOwner,
            logicalBotId,
            ...(capabilities === undefined ? {} : { capabilities }),
            ...(policyRef === undefined ? {} : { policyRef }),
        },
    };
}

function readMembers(doc: Document): PlainMember[] {
    const node = doc.getIn(['agent', 'fleet', 'members']);
    if (!isSeq(node)) return [];
    return node.items.map((item) => (toPlain(item, doc) ?? {}) as PlainMember);
}

function assertDesiredValid(desired: readonly ManagedFleetMemberDesired[]): void {
    const seen = new Set<string>();
    for (const member of desired) {
        if (member.id.trim() === '') {
            throw new ManagedFleetError('INVALID_TRANSPORT', 'a managed fleet member requires a non-empty explicit id');
        }
        if (seen.has(member.id)) {
            throw new ManagedFleetError('DUPLICATE_ID', `duplicate managed fleet member id "${member.id}"`);
        }
        seen.add(member.id);
        const parsed = FleetMemberEntrySchema.safeParse(toEntry('validation', member));
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new ManagedFleetError(
                'INVALID_TRANSPORT',
                `managed fleet member "${member.id}": ${issue?.message ?? 'invalid declaration'}`,
            );
        }
    }
}

interface ComputedPlan {
    plan: ManagedFleetPlan;
    /** Desired entries by id (for create/update mutations). */
    desiredById: Map<string, PlainMember>;
    /** Owned existing ids omitted from desired → drain. */
    drains: string[];
    conflicts: ManagedFleetPlanEntry[];
}

function planFromMembers(args: {
    projectPath: string;
    sourceOwner: string;
    revision: string;
    desired: readonly ManagedFleetMemberDesired[];
    existing: PlainMember[];
}): ComputedPlan {
    const { projectPath, sourceOwner, revision, desired, existing } = args;
    assertDesiredValid(desired);

    const desiredById = new Map<string, PlainMember>();
    for (const member of desired) desiredById.set(member.id, toEntry(sourceOwner, member));

    const beforeIds = existing.map((member, index) => memberLocalId(member as never, existing as never, index));
    const ownedById = new Map<string, PlainMember>();
    existing.forEach((member) => {
        const managed = member.managed as Record<string, unknown> | undefined;
        const id = typeof member.id === 'string' ? member.id : undefined;
        if (managed?.sourceOwner === sourceOwner && id !== undefined) ownedById.set(id, member);
    });

    const entries: ManagedFleetPlanEntry[] = [];
    const conflicts: ManagedFleetPlanEntry[] = [];
    const drains: string[] = [];
    const created: PlainMember[] = [];

    for (const member of desired) {
        const desiredEntry = desiredById.get(member.id) as PlainMember;
        const owned = ownedById.get(member.id);
        if (owned !== undefined) {
            const currentOwned = { ...owned };
            const sameManaged = canonical(currentOwned) === canonical(desiredEntry);
            entries.push({ id: member.id, decision: sameManaged ? 'unchanged' : 'update' });
            continue;
        }
        const collides = beforeIds.includes(member.id);
        if (collides) {
            const reason = `ownership conflict: id "${member.id}" is already allocated to a member not owned by "${sourceOwner}"`;
            const conflict: ManagedFleetPlanEntry = { id: member.id, decision: 'conflict', reason };
            entries.push(conflict);
            conflicts.push(conflict);
            continue;
        }
        entries.push({ id: member.id, decision: 'create' });
        created.push(desiredEntry);
    }

    for (const ownedId of ownedById.keys()) {
        if (desiredById.has(ownedId)) continue;
        const owned = ownedById.get(ownedId) as PlainMember;
        const managed = owned.managed as Record<string, unknown>;
        if (managed.draining === true) {
            entries.push({ id: ownedId, decision: 'unchanged' });
        } else {
            entries.push({ id: ownedId, decision: 'drain' });
            drains.push(ownedId);
        }
    }

    // Allocated-id stability: every non-owned existing member keeps its local id after the
    // reconciliation (created entries are appended, owned ones keep their explicit id).
    const after: PlainMember[] = existing.map((member) => {
        const id = typeof member.id === 'string' ? member.id : undefined;
        if (id === undefined) return member;
        if (desiredById.has(id) && ownedById.has(id)) return desiredById.get(id) as PlainMember;
        if (drains.includes(id)) {
            const managed = { ...((member.managed as Record<string, unknown>) ?? {}), draining: true };
            return { ...member, managed };
        }
        return member;
    });
    for (const entry of created) after.push(entry);
    existing.forEach((member, index) => {
        const id = typeof member.id === 'string' ? member.id : undefined;
        if (id !== undefined && ownedById.has(id)) return;
        const afterId = memberLocalId(after[index] as never, after as never, index);
        if (afterId !== beforeIds[index]) {
            throw new ManagedFleetError(
                'ALLOCATED_ID_CHANGE',
                `change would move unrelated member id at index ${index}: ${beforeIds[index]} → ${afterId}`,
            );
        }
    });

    const hasChanges = entries.some(
        (entry) => entry.decision === 'create' || entry.decision === 'update' || entry.decision === 'drain',
    );
    return {
        plan: { projectPath, sourceOwner, revision, entries, hasChanges },
        desiredById,
        drains,
        conflicts,
    };
}

async function readProjectConfig(projectPath: string): Promise<{ raw: string; doc: Document }> {
    const path = managedFleetConfigPath(projectPath);
    let raw: string;
    try {
        raw = await readFile(path, 'utf8');
    } catch {
        throw new ManagedFleetError('CONFIG_MISSING', `project config does not exist: ${path}`);
    }
    const doc = parseDocument(raw);
    if (doc.errors.length > 0) {
        throw new ManagedFleetError('CONFIG_MISSING', `project config is not valid YAML: ${path}`);
    }
    return { raw, doc };
}

/** Read-only preview of a reconcile; a stale `expectedRevision` rejects instead of previewing. */
export async function planManagedFleet(request: ManagedFleetRequest): Promise<ManagedFleetPlan> {
    const { raw, doc } = await readProjectConfig(request.projectPath);
    const revision = configRevision(raw);
    if (request.expectedRevision !== undefined && request.expectedRevision !== revision) {
        throw new ManagedFleetError(
            'STALE_REVISION',
            `project config revision changed: expected ${request.expectedRevision}, current ${revision}`,
        );
    }
    const computed = planFromMembers({
        projectPath: request.projectPath,
        sourceOwner: request.sourceOwner,
        revision,
        desired: request.desired,
        existing: readMembers(doc),
    });
    return computed.plan;
}

function findMemberNode(members: YAMLSeq, id: string): YAMLMap | undefined {
    for (const item of members.items) {
        if (!isMap(item)) continue;
        const idNode = item.get('id', true);
        if (isScalar(idNode) && idNode.value === id) return item;
    }
    return undefined;
}

function setEntryFields(node: YAMLMap, entry: PlainMember): void {
    const keep = new Set(Object.keys(entry));
    for (const pair of [...node.items]) {
        if (!isScalar(pair.key) || !keep.has(String(pair.key.value))) node.delete(pair.key as never);
    }
    for (const [key, value] of Object.entries(entry)) {
        if (value === undefined) continue;
        node.set(key, value);
    }
}

function mutateDocument(
    doc: Document,
    sourceOwner: string,
    desired: readonly ManagedFleetMemberDesired[],
    computed: ComputedPlan,
): void {
    if (computed.conflicts.length > 0) {
        const conflict = computed.conflicts[0] as ManagedFleetPlanEntry;
        throw new ManagedFleetError('OWNERSHIP_CONFLICT', conflict.reason ?? `ownership conflict on "${conflict.id}"`);
    }
    if (!computed.plan.hasChanges) return;
    let members = doc.getIn(['agent', 'fleet', 'members']);
    if (!isSeq(members)) {
        doc.setIn(['agent', 'fleet', 'members'], doc.createNode([]));
        members = doc.getIn(['agent', 'fleet', 'members']) as YAMLSeq;
    }
    const seq = members as YAMLSeq;
    for (const member of desired) {
        const entry = computed.desiredById.get(member.id) as PlainMember;
        const decision = computed.plan.entries.find((candidate) => candidate.id === member.id)?.decision;
        if (decision === 'update') {
            const node = findMemberNode(seq, member.id);
            if (node !== undefined) setEntryFields(node, entry);
        } else if (decision === 'create') {
            seq.items.push(doc.createNode(entry));
        }
    }
    for (const id of computed.drains) {
        const node = findMemberNode(seq, id);
        if (node === undefined) continue;
        const managedNode = node.get('managed', true);
        if (isMap(managedNode)) {
            managedNode.set('draining', true);
        } else {
            const owned = readMembers(doc).find((member) => member.id === id) as PlainMember;
            node.set('managed', { ...(owned.managed as Record<string, unknown>), draining: true });
        }
    }
    void sourceOwner;
}

/** Apply a reconcile inside the shared config transaction (re-read, re-plan, reject stale). */
export async function applyManagedFleetTransaction(request: ManagedFleetRequest): Promise<ManagedFleetApplyResult> {
    if (request.expectedRevision === undefined) {
        throw new ManagedFleetError('STALE_REVISION', 'applyManagedFleet requires the expected config revision');
    }
    const expectedRevision = request.expectedRevision;
    const path = managedFleetConfigPath(request.projectPath);
    try {
        return await transactConfigDocument<ManagedFleetApplyResult>(path, ({ raw, doc }) => {
            const revision = configRevision(raw);
            if (expectedRevision !== revision) {
                throw new ManagedFleetError(
                    'STALE_REVISION',
                    `project config revision changed: expected ${expectedRevision}, current ${revision}`,
                );
            }
            const computed = planFromMembers({
                projectPath: request.projectPath,
                sourceOwner: request.sourceOwner,
                revision,
                desired: request.desired,
                existing: readMembers(doc),
            });
            mutateDocument(doc, request.sourceOwner, request.desired, computed);
            if (!computed.plan.hasChanges) {
                return { commit: false, result: { plan: computed.plan, written: false, revision } };
            }
            const serialized = String(doc);
            return {
                commit: true,
                result: { plan: computed.plan, written: true, revision: configRevision(serialized) },
            };
        });
    } catch (error) {
        if (error instanceof ExecutorUpdateError && /does not exist/.test(error.message)) {
            throw new ManagedFleetError('CONFIG_MISSING', error.message);
        }
        throw error;
    }
}

/**
 * Explicit retirement: remove a drained owned declaration. A member that is still active
 * (not draining) is refused (`NOT_DRAINED`) — omission drains first, retirement removes after
 * settlement.
 */
export async function retireManagedFleetMember(input: {
    projectPath: string;
    sourceOwner: string;
    expectedRevision: string;
    id: string;
}): Promise<{ plan: ManagedFleetPlan; written: boolean; revision: string }> {
    const path = managedFleetConfigPath(input.projectPath);
    try {
        return await transactConfigDocument(path, ({ raw, doc }) => {
            const revision = configRevision(raw);
            if (input.expectedRevision !== revision) {
                throw new ManagedFleetError(
                    'STALE_REVISION',
                    `project config revision changed: expected ${input.expectedRevision}, current ${revision}`,
                );
            }
            const members = readMembers(doc);
            const existing = members.find((member) => member.id === input.id);
            const managed = existing?.managed as Record<string, unknown> | undefined;
            if (existing === undefined || managed?.sourceOwner !== input.sourceOwner) {
                throw new ManagedFleetError(
                    'NOT_MANAGED',
                    `fleet member "${input.id}" is not owned by "${input.sourceOwner}"`,
                );
            }
            if (managed.draining !== true) {
                throw new ManagedFleetError(
                    'NOT_DRAINED',
                    `fleet member "${input.id}" is not draining — omit it from a reconcile first`,
                );
            }
            const seq = doc.getIn(['agent', 'fleet', 'members']);
            if (!isSeq(seq)) throw new ManagedFleetError('NOT_MANAGED', `fleet members are not declared`);
            seq.items = seq.items.filter((item) => {
                if (!isMap(item)) return true;
                const idNode = item.get('id', true);
                return !(isScalar(idNode) && idNode.value === input.id);
            });
            const serialized = String(doc);
            return {
                commit: true,
                result: {
                    plan: {
                        projectPath: input.projectPath,
                        sourceOwner: input.sourceOwner,
                        revision,
                        entries: [{ id: input.id, decision: 'update' }],
                        hasChanges: true,
                    },
                    written: true,
                    revision: configRevision(serialized),
                },
            };
        });
    } catch (error) {
        if (error instanceof ExecutorUpdateError && /does not exist/.test(error.message)) {
            throw new ManagedFleetError('CONFIG_MISSING', error.message);
        }
        throw error;
    }
}
