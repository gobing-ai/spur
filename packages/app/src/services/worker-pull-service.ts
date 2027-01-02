import { randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import {
    type DbAdapter,
    type InboxClaim,
    tryAcquireFileLockSync,
    WorkerPullClaimDao,
    type WorkerPullClaimRow,
} from '@gobing-ai/spur-domain';
import type { InboxService } from './inbox-service';
import type { ManagedAccessDecision } from './managed-access';

/**
 * Pull-lane worker service (task 1656 R3).
 *
 * A `remote: 'pull'` member has no executor and no push transport: its bound remote worker polls
 * the hub with `claim → heartbeat/work → complete`. One active claim per member; a keyed inbox
 * request is claimed once and a running worker claim journal records owner, attempt token and
 * expiry. Expiry finalizes `outcome-unknown` (the inbox row fails; no automatic resend). A
 * duplicate completion with the same payload is idempotent, a conflicting payload is refused, and
 * a stale/expired token can never complete.
 */

export type WorkerPullErrorCode =
    | 'stale-claim'
    | 'already-completed'
    | 'unknown-claim'
    | 'claim-locked'
    | 'binding-mismatch'
    | 'access-denied';

/** Typed pull-lane refusal; the message never carries token material. */
export class WorkerPullError extends Error {
    override name = 'WorkerPullError';
    constructor(
        readonly code: WorkerPullErrorCode,
        message: string,
    ) {
        super(message);
    }
}

/** The lease handed to the winning worker. */
export interface WorkerPullLease {
    taskId: string;
    runId: string;
    attemptToken: string;
    expiresAt: number;
    message: { id: string; fromId: string; body: string; kind: string; attempts: number };
}

/** Everything {@link WorkerPullService} needs: DB, project path, inbox ledger, lock/TTL policy. */
export interface WorkerPullServiceDeps {
    getDb: () => Promise<DbAdapter>;
    projectPath: string;
    /** The existing inbox ledger — claim/settle own the message rows. */
    inbox: Pick<InboxService, 'claim' | 'settle'>;
    ttlMs?: number;
    now?: () => number;
    lockDir?: string;
    /** G95 1748: fresh dispatch eligibility (drain fence), rechecked under the member lock before a claim. */
    claimEligible?: (instanceId: string) => Promise<boolean>;
    /** G95 1752: true when the member is source-owned (managed); managed cancellation needs provider confirmation. */
    isManaged?: (instanceId: string) => Promise<boolean>;
    /** G95 1750: managed worker-lane authorization; null/absent = unmanaged (allowed). */
    authorize?: (input: {
        memberId: string;
        callerId: string;
        intent: 'claim' | 'settle';
    }) => Promise<ManagedAccessDecision | null>;
}

const DEFAULT_TTL_MS = 120_000;
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 5_000;

function isString(value: unknown): value is string {
    return typeof value === 'string';
}

function isFollowUp(value: unknown): value is { externalId: string; followUpOf: string } {
    if (value === null || typeof value !== 'object') return false;
    const entry = value as { externalId?: unknown; followUpOf?: unknown };
    return typeof entry.externalId === 'string' && typeof entry.followUpOf === 'string';
}

function sameToken(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

/** Pull-lane worker claim service (claim, heartbeat, complete, sweep) over the existing inbox. */
export class WorkerPullService {
    private readonly now: () => number;
    private readonly ttlMs: number;
    private readonly lockDir: string;
    private daoPromise: Promise<WorkerPullClaimDao> | undefined;

    constructor(private readonly deps: WorkerPullServiceDeps) {
        this.now = deps.now ?? (() => Date.now());
        const envTtl = Number(getEnvVar('SPUR_WORKER_CLAIM_TTL_MS'));
        this.ttlMs = deps.ttlMs ?? (Number.isFinite(envTtl) && envTtl > 0 ? envTtl : DEFAULT_TTL_MS);
        this.lockDir = deps.lockDir ?? join(deps.projectPath, '.spur', 'run', 'worker-pull-locks');
    }

    private async dao(): Promise<WorkerPullClaimDao> {
        this.daoPromise ??= this.deps.getDb().then((db) => new WorkerPullClaimDao(db));
        return this.daoPromise;
    }

    private async withMemberLock<T>(memberId: string, fn: () => Promise<T>): Promise<T> {
        const lock = join(this.lockDir, `member-${memberId.replace(/[^A-Za-z0-9._-]/g, '_')}.lock`);
        const deadline = Date.now() + LOCK_WAIT_MS;
        let handle = tryAcquireFileLockSync(lock, LOCK_STALE_MS);
        while (handle === null) {
            if (Date.now() > deadline) {
                throw new WorkerPullError('claim-locked', `member ${memberId} claim lock is busy; retry`);
            }
            await Bun.sleep(25);
            handle = tryAcquireFileLockSync(lock, LOCK_STALE_MS);
        }
        try {
            return await fn();
        } finally {
            handle.release();
        }
    }

    private claimDeadline(row: WorkerPullClaimRow): number {
        const wait = this.parseJsonObject(row.waitingJson);
        return wait.consumed !== true && typeof wait.deadline === 'number' ? wait.deadline : row.expiresAt;
    }

    /** Expire one claim: finalize outcome-unknown in the inbox (no requeue, no resend). */
    private async expire(row: WorkerPullClaimRow): Promise<WorkerPullClaimRow> {
        if (this.claimDeadline(row) > this.now()) return row;
        const now = this.now();
        await this.deps.inbox.settle(
            [{ id: row.taskId, attempts: row.attempts }],
            'not-started',
            'worker claim expired: outcome unknown — never resent',
            { projectPath: this.deps.projectPath, state: 'expired', outcome: 'outcome-unknown', artifactsJson: null },
        );
        return { ...row, state: 'expired', outcome: 'outcome-unknown', updatedAt: now };
    }

    private async reconcileMember(dao: WorkerPullClaimDao, memberId: string): Promise<WorkerPullClaimRow[]> {
        const active = await dao.listActiveByMember(this.deps.projectPath, memberId);
        const now = this.now();
        const live: WorkerPullClaimRow[] = [];
        for (const row of active) {
            if (this.claimDeadline(row) <= now) await this.expire(row);
            else live.push(row);
        }
        return live;
    }

    /**
     * Claim the head keyed inbox request for `memberId`; null when nothing is eligible.
     * G95 1751: an optional `requestHint` (an assignment/request id) constrains the ATOMIC selection
     * itself, so a mismatched hint returns null and never claims an unrelated request.
     */
    async claim(memberId: string, ownerCallerId: string, requestHint?: string): Promise<WorkerPullLease | null> {
        return this.withMemberLock(memberId, async () => {
            // G95 1748: a draining member accepts no new claim; heartbeat and completion stay open.
            if (this.deps.claimEligible !== undefined && !(await this.deps.claimEligible(memberId))) return null;
            // G95 1750: a managed worker claim is authorized against the member's policy before dispatch.
            const access =
                this.deps.authorize === undefined
                    ? null
                    : await this.deps.authorize({ memberId, callerId: ownerCallerId, intent: 'claim' });
            if (access !== null && !access.allowed) return null;
            const dao = await this.dao();
            const live = await this.reconcileMember(dao, memberId);
            if (live.length > 0) return null;
            const now = this.now();
            const attemptToken = randomBytes(16).toString('hex');
            const expiresAt = now + this.ttlMs;
            const [message] = await this.deps.inbox.claim(
                memberId,
                1,
                {
                    projectPath: this.deps.projectPath,
                    callerId: ownerCallerId,
                    attemptToken,
                    expiresAt,
                },
                requestHint,
            );
            if (message === undefined) return null;
            return {
                taskId: message.id,
                runId: `pull-${message.id}`,
                attemptToken,
                expiresAt,
                message: {
                    id: message.id,
                    fromId: message.fromId,
                    body: message.body,
                    kind: message.kind,
                    attempts: message.attempts,
                },
            };
        });
    }

    /**
     * G95 1751: report progress on a live attempt WITHOUT renewing the lease. Returns the accepted
     * revision (the row's updatedAt) and any pending cancellation signal; a stale/expired token,
     * wrong owner or wrong member is refused.
     */
    async progress(
        taskId: string,
        attemptToken: string,
        ownerCallerId?: string,
        memberId?: string,
    ): Promise<{ revision: number; cancelRequested: boolean }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, taskId);
        if (row === undefined) throw new WorkerPullError('unknown-claim', `worker claim ${taskId} does not exist`);
        return this.withMemberLock(row.memberId, async () => {
            const fresh = await dao.getByTask(this.deps.projectPath, taskId);
            if (fresh === undefined)
                throw new WorkerPullError('unknown-claim', `worker claim ${taskId} does not exist`);
            this.assertBinding(fresh, ownerCallerId, memberId);
            const now = this.now();
            if (fresh.state !== 'active' || fresh.expiresAt <= now) {
                if (fresh.state === 'active') await this.expire(fresh);
                throw new WorkerPullError('stale-claim', `worker claim ${taskId} is expired — progress refused`);
            }
            if (!sameToken(fresh.attemptToken, attemptToken)) {
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${taskId} attempt token is stale — progress refused`,
                );
            }
            return { revision: fresh.updatedAt, cancelRequested: fresh.outcome === 'cancel-requested' };
        });
    }

    /** Renew the exact current owner+attempt while unexpired. */
    async heartbeat(
        taskId: string,
        attemptToken: string,
        ownerCallerId?: string,
        memberId?: string,
    ): Promise<{ expiresAt: number; cancelRequested?: true }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, taskId);
        if (row === undefined) throw new WorkerPullError('unknown-claim', `worker claim ${taskId} does not exist`);
        return this.withMemberLock(row.memberId, async () => {
            const fresh = await dao.getByTask(this.deps.projectPath, taskId);
            if (fresh === undefined)
                throw new WorkerPullError('unknown-claim', `worker claim ${taskId} does not exist`);
            this.assertBinding(fresh, ownerCallerId, memberId);
            const now = this.now();
            if (fresh.state !== 'active' || fresh.expiresAt <= now) {
                if (fresh.state === 'active') await this.expire(fresh);
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${taskId} is ${fresh.state === 'active' ? 'expired' : fresh.state} — heartbeat refused`,
                );
            }
            if (!sameToken(fresh.attemptToken, attemptToken)) {
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${taskId} attempt token is stale — heartbeat refused`,
                );
            }
            const expiresAt = now + this.ttlMs;
            await dao.put({ ...fresh, expiresAt, updatedAt: now });
            return { expiresAt, ...(fresh.outcome === 'cancel-requested' ? { cancelRequested: true as const } : {}) };
        });
    }

    /** Complete one claimed task: settle the inbox receipt, keep the artifacts, idempotent on replay. */
    async complete(input: {
        taskId: string;
        attemptToken: string;
        outcome: 'completed' | 'failed';
        artifacts?: readonly string[];
        ownerCallerId?: string;
        memberId?: string;
    }): Promise<{ taskId: string; outcome: string; duplicate: boolean }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, input.taskId);
        if (row === undefined)
            throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
        return this.withMemberLock(row.memberId, async () => {
            const fresh = await dao.getByTask(this.deps.projectPath, input.taskId);
            if (fresh === undefined)
                throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
            this.assertBinding(fresh, input.ownerCallerId, input.memberId);
            const access =
                this.deps.authorize === undefined
                    ? null
                    : await this.deps.authorize({
                          memberId: row.memberId,
                          callerId: input.ownerCallerId ?? '',
                          intent: 'settle',
                      });
            if (access !== null && !access.allowed) throw new WorkerPullError('access-denied', access.message);
            const artifactsJson = JSON.stringify(input.artifacts ?? []);
            const terminal = fresh.state === 'completed' || fresh.state === 'failed';
            if (terminal) {
                // Exact duplicate completion is idempotent; a conflicting payload is refused.
                const same =
                    sameToken(fresh.attemptToken, input.attemptToken) &&
                    fresh.state === input.outcome &&
                    (fresh.artifactsJson ?? '[]') === artifactsJson;
                if (!same) {
                    throw new WorkerPullError(
                        'already-completed',
                        `worker claim ${input.taskId} already settled as ${fresh.state} — conflicting completion refused`,
                    );
                }
                return { taskId: fresh.taskId, outcome: fresh.state, duplicate: true };
            }
            const now = this.now();
            if (fresh.state !== 'active' || fresh.expiresAt <= now) {
                if (fresh.state === 'active') await this.expire(fresh);
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${input.taskId} is expired — completion refused`,
                );
            }
            if (!sameToken(fresh.attemptToken, input.attemptToken)) {
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${input.taskId} attempt token is stale — completion refused`,
                );
            }
            if (fresh.outcome === 'cancel-requested' && input.outcome === 'completed') {
                throw new WorkerPullError('stale-claim', 'worker cancellation requested — acknowledge stopped work');
            }
            const claim: InboxClaim = { id: fresh.taskId, attempts: fresh.attempts };
            // G95 1752: a generic failure must not CONFIRM a managed cancellation — only an explicit
            // provider confirmation does (confirmCancel). Legacy unmanaged settlements keep their path.
            const managed = this.deps.isManaged === undefined ? false : await this.deps.isManaged(fresh.memberId);
            const canceled = fresh.outcome === 'cancel-requested';
            const confirmsCancel = canceled && !managed;
            const pendingCancel = canceled && managed;
            await this.deps.inbox.settle(
                [claim],
                input.outcome === 'completed' ? 'accepted' : 'not-started',
                input.outcome === 'completed'
                    ? undefined
                    : confirmsCancel
                      ? 'worker canceled'
                      : pendingCancel
                        ? 'worker reported failed; cancellation pending provider confirmation'
                        : 'worker reported failed',
                {
                    projectPath: this.deps.projectPath,
                    state: input.outcome,
                    outcome: confirmsCancel ? 'canceled' : input.outcome,
                    artifactsJson,
                },
            );
            if (pendingCancel) {
                // Keep the pending cancellation visible on the terminal row until provider evidence.
                await dao.put({ ...fresh, state: input.outcome, outcome: 'cancel-requested', updatedAt: now });
            }
            return { taskId: fresh.taskId, outcome: input.outcome, duplicate: false };
        });
    }

    // ── G95 1752: durable recovery evidence and suspended remote attempts ─────────────

    private parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

    /** Load one claim row and assert owner/member/token binding; throws typed refusals. */
    private async boundRow(input: {
        taskId: string;
        attemptToken: string;
        ownerCallerId?: string;
        memberId?: string;
    }): Promise<WorkerPullClaimRow> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, input.taskId);
        if (row === undefined)
            throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
        this.assertBinding(row, input.ownerCallerId, input.memberId);
        if (!sameToken(row.attemptToken, input.attemptToken)) {
            throw new WorkerPullError('stale-claim', `worker claim ${input.taskId} attempt token is stale`);
        }
        return row;
    }

    /**
     * Commit the dispatch INTENT before any external call. Idempotent for the same caller/attempt;
     * once a provider binding exists the intent is fixed and later calls return the stored row.
     */
    async recordIntent(input: {
        taskId: string;
        attemptToken: string;
        intent: Record<string, unknown>;
        ownerCallerId?: string;
        memberId?: string;
    }): Promise<{ intent: Record<string, unknown>; alreadyBound: boolean }> {
        const row = await this.boundRow(input);
        return this.withMemberLock(row.memberId, async () => {
            const dao = await this.dao();
            const fresh = await this.boundRow(input);
            const existing = this.parseJsonObject(fresh.dispatchIntentJson);
            if (fresh.dispatchIntentJson != null) {
                return { intent: existing, alreadyBound: fresh.providerBindingJson != null };
            }
            const now = this.now();
            const intent = { ...input.intent, recordedAt: now };
            await dao.put({ ...fresh, dispatchIntentJson: JSON.stringify(intent), updatedAt: now });
            return { intent, alreadyBound: false };
        });
    }

    /**
     * Append a provider binding (provider id, external id, deadline, observation) before the
     * response is acknowledged. Follow-up ids are appended to the same attempt's id list.
     */
    async bindProvider(input: {
        taskId: string;
        attemptToken: string;
        providerId?: string;
        externalId: string;
        deadline?: number;
        observedAt?: number;
        followUpOf?: string;
        ownerCallerId?: string;
        memberId?: string;
    }): Promise<{ externalIds: string[]; followUps: Array<{ externalId: string; followUpOf: string }> }> {
        const row = await this.boundRow(input);
        return this.withMemberLock(row.memberId, async () => {
            const dao = await this.dao();
            const fresh = await this.boundRow(input);
            const binding = this.parseJsonObject(fresh.providerBindingJson);
            const ids = Array.isArray(binding.externalIds) ? (binding.externalIds as unknown[]).filter(isString) : [];
            const followUps = Array.isArray(binding.followUps)
                ? (binding.followUps as unknown[]).filter(isFollowUp)
                : [];
            if (!ids.includes(input.externalId)) ids.push(input.externalId);
            if (input.followUpOf !== undefined) {
                followUps.push({ externalId: input.externalId, followUpOf: input.followUpOf });
            }
            const now = this.now();
            const next = {
                ...binding,
                ...(input.providerId === undefined ? {} : { providerId: input.providerId }),
                externalIds: ids,
                followUps,
                ...(input.deadline === undefined ? {} : { deadline: input.deadline }),
                observedAt: input.observedAt ?? now,
            };
            await dao.put({ ...fresh, providerBindingJson: JSON.stringify(next), updatedAt: now });
            return { externalIds: ids, followUps };
        });
    }

    /**
     * Persist the suspended provider WAIT (reason, question, authorized responder, deadline, resume
     * reference) BEFORE suspending provider execution. A waiting claim is never lease-expired.
     */
    async waitForInput(input: {
        taskId: string;
        attemptToken: string;
        question: string;
        responder: string;
        deadline: number;
        resumeRef: string;
        ownerCallerId?: string;
        memberId?: string;
    }): Promise<{ waiting: Record<string, unknown> }> {
        const row = await this.boundRow(input);
        return this.withMemberLock(row.memberId, async () => {
            const dao = await this.dao();
            const fresh = await this.boundRow(input);
            if (fresh.state !== 'active') {
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${input.taskId} is ${fresh.state} — cannot wait`,
                );
            }
            const now = this.now();
            const waiting = {
                question: input.question,
                responder: input.responder,
                deadline: input.deadline,
                resumeRef: input.resumeRef,
                requestedAt: now,
                consumed: false,
            };
            await dao.put({ ...fresh, waitingJson: JSON.stringify(waiting), updatedAt: now });
            return { waiting };
        });
    }

    /**
     * Resume a suspended attempt with an authorized answer: validates the responder, active lease
     * and deadline, consumes the continuation ONCE and appends the follow-up external id to the
     * same attempt (both ids correlated).
     */
    async resumeWithAnswer(input: {
        taskId: string;
        responder: string;
        answer: string;
        newExternalId: string;
        deadline?: number;
    }): Promise<{
        taskId: string;
        previousExternalId: string | null;
        newExternalId: string;
        externalIds: string[];
    }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, input.taskId);
        if (row === undefined)
            throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
        return this.withMemberLock(row.memberId, async () => {
            const fresh = await dao.getByTask(this.deps.projectPath, input.taskId);
            if (fresh === undefined)
                throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
            if (fresh.state !== 'active') {
                throw new WorkerPullError(
                    'stale-claim',
                    `worker claim ${input.taskId} is ${fresh.state} — cannot resume`,
                );
            }
            const waiting = this.parseJsonObject(fresh.waitingJson);
            if (fresh.waitingJson == null || waiting.consumed === true) {
                throw new WorkerPullError('stale-claim', 'the suspended wait was already consumed or never recorded');
            }
            if (waiting.responder !== input.responder) {
                throw new WorkerPullError('binding-mismatch', 'responder is not authorized for this wait');
            }
            const now = this.now();
            const deadline = typeof waiting.deadline === 'number' ? waiting.deadline : 0;
            if (now >= deadline || fresh.outcome === 'cancel-requested') {
                throw new WorkerPullError('stale-claim', 'the suspended wait has expired or was cancelled');
            }
            const binding = this.parseJsonObject(fresh.providerBindingJson);
            const ids = Array.isArray(binding.externalIds) ? (binding.externalIds as unknown[]).filter(isString) : [];
            const previousExternalId = ids.at(-1) ?? null;
            const followUps = Array.isArray(binding.followUps)
                ? (binding.followUps as unknown[]).filter(isFollowUp)
                : [];
            if (!ids.includes(input.newExternalId)) ids.push(input.newExternalId);
            followUps.push({
                externalId: input.newExternalId,
                followUpOf: previousExternalId ?? '',
            });
            const resumed = { ...waiting, consumed: true, consumedAt: now, resumedExternalId: input.newExternalId };
            await dao.put({
                ...fresh,
                waitingJson: JSON.stringify(resumed),
                providerBindingJson: JSON.stringify({
                    ...binding,
                    externalIds: ids,
                    followUps,
                    observedAt: now,
                    ...(input.deadline === undefined ? {} : { deadline: input.deadline }),
                }),
                expiresAt: input.deadline ?? now + this.ttlMs,
                updatedAt: now,
            });
            return { taskId: fresh.taskId, previousExternalId, newExternalId: input.newExternalId, externalIds: ids };
        });
    }

    /**
     * Quarantine late evidence for an attempt that already expired (outcome unknown): store it, do
     * NOT settle and never resend.
     */
    async quarantineLateResult(input: {
        taskId: string;
        evidence: Record<string, unknown>;
    }): Promise<{ quarantined: boolean; taskId: string }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, input.taskId);
        if (row === undefined)
            throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
        if (row.state === 'active' && row.outcome !== 'outcome-unknown') {
            throw new WorkerPullError('binding-mismatch', 'a live attempt is not quarantined');
        }
        const now = this.now();
        const existing = this.parseJsonObject(row.quarantineJson);
        await dao.put({
            ...row,
            quarantineJson: JSON.stringify({ ...existing, evidence: input.evidence, quarantinedAt: now }),
            updatedAt: now,
        });
        return { quarantined: true, taskId: row.taskId };
    }

    /**
     * Confirm a pending cancellation with explicit provider evidence (`confirmCancel` is the only
     * path that turns `cancel-requested` into `canceled` for a managed member).
     */
    async confirmCancel(input: {
        taskId: string;
        evidence: string;
    }): Promise<{ taskId: string; outcome: 'canceled'; evidence: string; externalIds: string[] }> {
        const dao = await this.dao();
        const row = await dao.getByTask(this.deps.projectPath, input.taskId);
        if (row === undefined)
            throw new WorkerPullError('unknown-claim', `worker claim ${input.taskId} does not exist`);
        if (row.outcome !== 'cancel-requested' && row.outcome !== 'canceled') {
            throw new WorkerPullError('stale-claim', `worker claim ${input.taskId} has no pending cancellation`);
        }
        if (input.evidence.trim() === '')
            throw new WorkerPullError('binding-mismatch', 'provider evidence is required');
        const now = this.now();
        const binding = this.parseJsonObject(row.providerBindingJson);
        const ids = Array.isArray(binding.externalIds) ? (binding.externalIds as unknown[]).filter(isString) : [];
        await dao.put({
            ...row,
            outcome: 'canceled',
            providerBindingJson: JSON.stringify({
                ...binding,
                cancellation: { confirmedAt: now, evidence: input.evidence },
                observedAt: now,
            }),
            updatedAt: now,
        });
        return { taskId: row.taskId, outcome: 'canceled', evidence: input.evidence, externalIds: ids };
    }

    /** Resume only the authenticated worker's own claim. Serialize transitions with lease and settlement. */
    async providerCheckpoint(input: {
        memberId: string;
        ownerCallerId: string;
        taskId: string;
        attemptToken?: string;
        action: string;
        fields: Record<string, unknown>;
    }) {
        const { memberId, ownerCallerId, taskId, action, fields } = input;
        return this.withMemberLock(memberId, async () => {
            const access = await this.deps.authorize?.({
                memberId,
                callerId: ownerCallerId,
                intent: action === 'read' || action === 'intent' ? 'claim' : 'settle',
            });
            if (access && !access.allowed) throw new WorkerPullError('access-denied', access.message);
            const dao = await this.dao();
            const row = await dao.getByTask(this.deps.projectPath, taskId);
            if (!row) {
                if (action === 'read') return null;
                throw new WorkerPullError('unknown-claim', 'no such assignment');
            }
            this.assertBinding(row, ownerCallerId, memberId);
            const now = this.now();
            const intent = this.parseJsonObject(row.dispatchIntentJson);
            const binding = this.parseJsonObject(row.providerBindingJson);
            const wait = this.parseJsonObject(row.waitingJson);
            const ids = Array.isArray(binding.externalIds) ? binding.externalIds.filter(isString) : [];
            const consumed = Array.isArray(binding.consumed) ? binding.consumed.filter(isString) : [];
            const refuse = (reason: string): never => {
                throw new WorkerPullError('stale-claim', reason);
            };
            const field = (name: string) => {
                const value = fields[name];
                return typeof value === 'string' && value.trim() && value.length <= 2048
                    ? value
                    : refuse(`invalid ${name}`);
            };
            if (action !== 'read') {
                if (!input.attemptToken || !sameToken(row.attemptToken, input.attemptToken))
                    refuse('stale worker attempt');
                if (action === 'quarantine') {
                    row.quarantineJson = JSON.stringify({
                        attemptId: field('staleAttemptId'),
                        reason: field('reason'),
                        receivedAt: new Date(now).toISOString(),
                    });
                } else {
                    if (
                        row.state !== 'active' ||
                        this.claimDeadline(row) <= now ||
                        row.outcome === 'cancel-requested' ||
                        row.outcome === 'canceled'
                    )
                        refuse('inactive worker attempt');
                    if (action === 'intent') {
                        // An intent replay is a recovery request, never permission for another POST.
                        if (row.dispatchIntentJson != null) refuse('intent already recorded');
                        const deadline = Date.parse(field('deadlineAt'));
                        if (!Number.isFinite(deadline) || deadline <= now) refuse('invalid dispatch deadline');
                        Object.assign(intent, {
                            runId: field('runId'),
                            mutationId: field('mutationId'),
                            deadlineAt: new Date(deadline).toISOString(),
                            recordedAt: now,
                        });
                        row.dispatchIntentJson = JSON.stringify(intent);
                    } else {
                        if (typeof intent.deadlineAt !== 'string' || !(Date.parse(intent.deadlineAt) > now))
                            refuse('no current dispatch intent');
                        switch (action) {
                            case 'bind':
                                if (ids.length) refuse('provider already bound');
                                ids.push(field('externalId'));
                                binding.uncertain = false;
                                break;
                            case 'uncertain':
                                if (!ids.length && fields.externalId !== undefined) ids.push(field('externalId'));
                                binding.uncertain = true;
                                break;
                            case 'wait': {
                                const deadline = Date.parse(field('waitDeadline'));
                                const resumeRef = field('continuationId');
                                if (
                                    !ids.length ||
                                    !(deadline > now) ||
                                    deadline > Date.parse(String(intent.deadlineAt)) ||
                                    consumed.includes(resumeRef) ||
                                    wait.consumed === false
                                )
                                    refuse('invalid provider wait');
                                Object.assign(wait, {
                                    resumeRef,
                                    deadline,
                                    responder: field('responder'),
                                    question: field('question'),
                                    reason: field('reason'),
                                    consumed: false,
                                    requestedAt: now,
                                });
                                row.waitingJson = JSON.stringify(wait);
                                break;
                            }
                            case 'resume':
                                if (
                                    wait.consumed !== false ||
                                    wait.resumeRef !== field('continuationId') ||
                                    wait.responder !== field('responder') ||
                                    row.expiresAt <= now
                                )
                                    refuse('invalid continuation');
                                consumed.push(field('continuationId'));
                                wait.consumed = true;
                                row.waitingJson = JSON.stringify(wait);
                                binding.pendingFollowUp = true;
                                break;
                            case 'followUp':
                                if (binding.pendingFollowUp !== true || ids.includes(field('externalId')))
                                    refuse('no pending follow-up');
                                ids.push(field('externalId'));
                                binding.pendingFollowUp = false;
                                binding.uncertain = false;
                                break;
                            default:
                                refuse('unknown checkpoint action');
                        }
                        Object.assign(binding, { externalIds: ids, consumed, observedAt: now });
                        row.providerBindingJson = JSON.stringify(binding);
                    }
                }
                await dao.put({ ...row, updatedAt: now });
            }
            const state =
                row.outcome === 'canceled'
                    ? 'cancelled'
                    : row.outcome === 'cancel-requested'
                      ? 'cancel-pending'
                      : row.state !== 'active'
                        ? row.state
                        : this.claimDeadline(row) <= now
                          ? 'expired'
                          : wait.consumed === false
                            ? 'waiting'
                            : binding.uncertain || binding.pendingFollowUp
                              ? 'uncertain'
                              : ids.length
                                ? 'bound'
                                : row.dispatchIntentJson
                                  ? 'intent-persisted'
                                  : 'claimed';
            return {
                taskId,
                memberInstanceId: memberId,
                attemptToken: row.attemptToken,
                state,
                runId: intent.runId,
                deadlineAt: intent.deadlineAt,
                mutationId: intent.mutationId,
                leaseExpiresAt: new Date(row.expiresAt).toISOString(),
                externalId: ids[0],
                followUpIds: ids.slice(1),
                consumedContinuations: consumed,
                ...(typeof wait.deadline === 'number'
                    ? {
                          wait: {
                              reason: wait.reason,
                              question: wait.question,
                              responder: wait.responder,
                              deadlineAt: new Date(wait.deadline).toISOString(),
                              continuationId: wait.resumeRef,
                              consumed: wait.consumed,
                          },
                      }
                    : {}),
                quarantinedResults: row.quarantineJson ? [this.parseJsonObject(row.quarantineJson)] : [],
            };
        });
    }

    private assertBinding(row: WorkerPullClaimRow, ownerCallerId?: string, memberId?: string): void {
        if (
            (ownerCallerId !== undefined && row.ownerCallerId !== ownerCallerId) ||
            (memberId !== undefined && row.memberId !== memberId)
        ) {
            throw new WorkerPullError('binding-mismatch', 'worker claim belongs to another member or caller');
        }
    }

    /** Signal a running worker; only acknowledged cancellation or expiry settles it. */
    async requestCancel(memberId: string, taskId: string): Promise<boolean> {
        return this.withMemberLock(memberId, async () => {
            const dao = await this.dao();
            const row = await dao.getByTask(this.deps.projectPath, taskId);
            if (row === undefined || row.memberId !== memberId || row.state !== 'active') return false;
            if (this.claimDeadline(row) <= this.now()) {
                await this.expire(row);
                return false;
            }
            await dao.put({ ...row, outcome: 'cancel-requested', updatedAt: this.now() });
            return true;
        });
    }

    /** Expire every overdue active claim of this project (recovery sweep); returns the count. */
    async sweep(): Promise<number> {
        const dao = await this.dao();
        const active = await dao.listActive(this.deps.projectPath);
        const now = this.now();
        let expired = 0;
        for (const row of active) {
            if (this.claimDeadline(row) > now) continue;
            await this.withMemberLock(row.memberId, async () => {
                const fresh = await dao.getByTask(this.deps.projectPath, row.taskId);
                if (fresh !== undefined && fresh.state === 'active' && this.claimDeadline(fresh) <= now) {
                    await this.expire(fresh);
                    expired++;
                }
            });
        }
        return expired;
    }
}

/** Build the pull-lane service for one project (MCP tools and A2A extension share it). */
export function createWorkerPullService(args: WorkerPullServiceDeps): WorkerPullService {
    return new WorkerPullService(args);
}
