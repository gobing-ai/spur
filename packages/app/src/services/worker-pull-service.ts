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

    /** Expire one claim: finalize outcome-unknown in the inbox (no requeue, no resend). */
    private async expire(row: WorkerPullClaimRow): Promise<WorkerPullClaimRow> {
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
            if (row.expiresAt <= now) await this.expire(row);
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
            const canceled = fresh.outcome === 'cancel-requested';
            await this.deps.inbox.settle(
                [claim],
                input.outcome === 'completed' ? 'accepted' : 'not-started',
                input.outcome === 'completed' ? undefined : canceled ? 'worker canceled' : 'worker reported failed',
                {
                    projectPath: this.deps.projectPath,
                    state: input.outcome,
                    outcome: canceled ? 'canceled' : input.outcome,
                    artifactsJson,
                },
            );
            return { taskId: fresh.taskId, outcome: input.outcome, duplicate: false };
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
            if (row.expiresAt <= this.now()) {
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
            if (row.expiresAt > now) continue;
            await this.withMemberLock(row.memberId, async () => {
                const fresh = await dao.getByTask(this.deps.projectPath, row.taskId);
                if (fresh !== undefined && fresh.state === 'active' && fresh.expiresAt <= now) {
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
