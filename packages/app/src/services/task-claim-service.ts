import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import { type DbAdapter, TaskClaimDao, type TaskClaimRow, tryAcquireFileLockSync } from '@gobing-ai/spur-domain';
import type { TaskService } from './task-service';

/**
 * Owner-bound corpus task claim (task 1656 R4).
 *
 * The claim is a durable lease journal in the project-local runtime database
 * (`task_claims`, migration 0069) guarded by a cross-process per-WBS lock. Markdown stays the
 * status authority: a fresh claim writes a `pending` reservation, runs the guarded `todo → wip`
 * transition, and only then activates the claim; recovery reconciles a pending row against the
 * task file (committed wip adopts, still-todo drops). An expired/released managed wip task is
 * re-claimable with a new attempt token and its evidence intact — no reverse status transition.
 *
 * `attemptToken` is the opaque fencing id every claimed mutation (transition, section write,
 * record, heartbeat, release) must present. A stale token or a foreign mutation is refused with a
 * typed error before any write.
 */

export type TaskClaimErrorCode = 'already-claimed' | 'stale-claim' | 'not-claimable' | 'unknown-claim' | 'claim-locked';

/** Typed claim refusal; `message` is actionable, never contains another owner's token. */
export class TaskClaimError extends Error {
    override name = 'TaskClaimError';
    constructor(
        readonly code: TaskClaimErrorCode,
        message: string,
    ) {
        super(message);
    }
}

/**
 * One shared transport mapping for a claim refusal (G85 1686): `already-claimed` is CONFLICT,
 * every other claim code is GUARD_DENIED — CLI exit, HTTP 409 and MCP error all read this.
 */
export function claimErrorApiCode(error: TaskClaimError): 'CONFLICT' | 'GUARD_DENIED' {
    return error.code === 'already-claimed' ? 'CONFLICT' : 'GUARD_DENIED';
}

/** The claimed lease handed to the winning caller. */
export interface TaskClaimLease {
    wbs: string;
    attemptToken: string;
    generation: number;
    expiresAt: number;
    ownerCallerId: string;
    priorStatus: string | null;
}

/** Everything {@link TaskClaimService} needs: DB, project path, task authority, lock/TTL policy. */
export interface TaskClaimServiceDeps {
    /** Project-local runtime database (lazy: only opened when a claim operation runs). */
    getDb: () => Promise<DbAdapter>;
    /** Canonical project path — the DAO key, stable across worktrees of the same project. */
    projectPath: string;
    /** Task status authority (show + guarded transition). */
    tasks: Pick<TaskService, 'show' | 'updateStatus'>;
    /** Optional guarded transition callback (`transitionTaskGuarded` with its check gate). */
    transition?: (wbs: string, toStatus: string, actor: string) => Promise<void>;
    /** Lock directory; default `<projectPath>/.spur/run/task-claim-locks`. */
    lockDir?: string;
    /** Lease TTL (ms); default `SPUR_TASK_CLAIM_TTL_MS` or 120s. */
    ttlMs?: number;
    now?: () => number;
}

const DEFAULT_TTL_MS = 120_000;
const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 30_000;

function defaultTtl(): number {
    const raw = getEnvVar('SPUR_TASK_CLAIM_TTL_MS');
    const parsed = raw === undefined ? NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TTL_MS;
}

function sameToken(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

/** Short SHA-256 prefix used only to name per-WBS lock files (never a secret). */
function lockKey(wbs: string): string {
    return createHash('sha256').update(wbs).digest('hex').slice(0, 16);
}

/** Owner-bound task claim service (task 1656 R4). */
export class TaskClaimService {
    private readonly now: () => number;
    private readonly ttlMs: number;
    private readonly lockDir: string;
    private daoPromise: Promise<TaskClaimDao> | undefined;

    constructor(private readonly deps: TaskClaimServiceDeps) {
        this.now = deps.now ?? (() => Date.now());
        this.ttlMs = deps.ttlMs ?? defaultTtl();
        this.lockDir = deps.lockDir ?? join(deps.projectPath, '.spur', 'run', 'task-claim-locks');
    }

    private async dao(): Promise<TaskClaimDao> {
        this.daoPromise ??= this.deps.getDb().then((db) => new TaskClaimDao(db));
        return this.daoPromise;
    }

    /** Serialize per-WBS mutations across processes with an O_EXCL lock file. */
    private async withLock<T>(wbs: string, fn: () => Promise<T>): Promise<T> {
        const lock = join(this.lockDir, `task-${lockKey(wbs)}.lock`);
        const deadline = Date.now() + LOCK_WAIT_MS;
        let handle = tryAcquireFileLockSync(lock, LOCK_STALE_MS);
        while (handle === null) {
            if (Date.now() > deadline) {
                throw new TaskClaimError(
                    'claim-locked',
                    `task ${wbs} claim lock is held by another process (${lock}); retry`,
                );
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

    private newClaimFields(
        wbs: string,
        ownerCallerId: string,
        priorStatus: string | null,
        generation: number,
        state: TaskClaimRow['state'],
    ): TaskClaimRow {
        const now = this.now();
        return {
            projectPath: this.deps.projectPath,
            wbs,
            ownerCallerId,
            attemptToken: randomBytes(16).toString('hex'),
            generation,
            state,
            priorStatus,
            expiresAt: now + this.ttlMs,
            createdAt: now,
            updatedAt: now,
        };
    }

    /**
     * Recovery reconciliation under the lock (called before every claim and heartbeat):
     * pending rows match the file status (committed wip adopts, still-todo drops), active rows
     * past expiry turn `expired` (wip and evidence preserved, claimable again).
     */
    private async reconcile(wbs: string, row: TaskClaimRow | undefined): Promise<TaskClaimRow | undefined> {
        if (row === undefined) return undefined;
        const now = this.now();
        if (row.state === 'pending') {
            const task = await this.deps.tasks.show(wbs);
            const status = String(task.frontmatter.status);
            if (status === 'wip') {
                const adopted: TaskClaimRow = { ...row, state: 'active', updatedAt: now };
                await (await this.dao()).put(adopted);
                return adopted;
            }
            // The guarded transition never committed: drop the reservation so todo is claimable.
            await (await this.dao()).delete(this.deps.projectPath, wbs);
            return undefined;
        }
        if (row.state === 'active' && row.expiresAt <= now) {
            const expired: TaskClaimRow = { ...row, state: 'expired', updatedAt: now };
            await (await this.dao()).put(expired);
            return expired;
        }
        return row;
    }

    private liveActive(row: TaskClaimRow | undefined, now: number): boolean {
        return row !== undefined && row.state === 'active' && row.expiresAt > now;
    }

    /** Claim one eligible task for `ownerCallerId`; exactly one concurrent claim wins. */
    async claim(wbs: string, ownerCallerId: string): Promise<TaskClaimLease> {
        return this.withLock(wbs, async () => {
            const dao = await this.dao();
            const now = this.now();
            const row = await this.reconcile(wbs, await dao.get(this.deps.projectPath, wbs));
            if (this.liveActive(row, now)) {
                throw new TaskClaimError(
                    'already-claimed',
                    `task ${wbs} is already claimed by ${row?.ownerCallerId ?? 'another owner'} until ${new Date(row?.expiresAt ?? 0).toISOString()}`,
                );
            }
            const task = await this.deps.tasks.show(wbs);
            const status = String(task.frontmatter.status);
            const generation = (row?.generation ?? 0) + 1;

            if (status === 'todo') {
                // Journal the reservation BEFORE the Markdown status write; activate only after it commits.
                const pending = this.newClaimFields(wbs, ownerCallerId, 'todo', generation, 'pending');
                await dao.put(pending);
                try {
                    if (this.deps.transition !== undefined) {
                        await this.deps.transition(wbs, 'wip', ownerCallerId);
                    } else {
                        await this.deps.tasks.updateStatus(wbs, 'wip', ownerCallerId);
                    }
                } catch (error) {
                    await dao.delete(this.deps.projectPath, wbs);
                    throw error;
                }
                const active: TaskClaimRow = { ...pending, state: 'active', updatedAt: this.now() };
                await dao.put(active);
                return this.toLease(active);
            }

            if (status === 'wip') {
                // Only an expired/released managed claim is claimable again; an unmanaged wip is never adopted.
                const managed = row !== undefined && (row.state === 'expired' || row.state === 'released');
                if (!managed) {
                    throw new TaskClaimError(
                        'not-claimable',
                        `task ${wbs} is wip without an expired or released managed claim — an unmanaged wip task cannot be claimed`,
                    );
                }
                const fresh = this.newClaimFields(wbs, ownerCallerId, 'wip', generation, 'active');
                await dao.put(fresh);
                return this.toLease(fresh);
            }

            throw new TaskClaimError(
                'not-claimable',
                `task ${wbs} is ${status}: only a todo task or an expired/released managed wip task is claimable`,
            );
        });
    }

    private toLease(row: TaskClaimRow): TaskClaimLease {
        return {
            wbs: row.wbs,
            attemptToken: row.attemptToken,
            generation: row.generation,
            expiresAt: row.expiresAt,
            ownerCallerId: row.ownerCallerId,
            priorStatus: row.priorStatus,
        };
    }

    /** Renew the exact current owner + attempt while unexpired. */
    async heartbeat(wbs: string, attemptToken: string, ownerCallerId?: string): Promise<{ expiresAt: number }> {
        return this.withLock(wbs, async () => {
            const dao = await this.dao();
            const now = this.now();
            const row = await this.reconcile(wbs, await dao.get(this.deps.projectPath, wbs));
            if (row === undefined) throw new TaskClaimError('unknown-claim', `task ${wbs} has no claim to heartbeat`);
            if (row.state !== 'active') {
                throw new TaskClaimError('stale-claim', `task ${wbs} claim is ${row.state} — heartbeat refused`);
            }
            if (row.expiresAt <= now) {
                throw new TaskClaimError('stale-claim', `task ${wbs} claim has expired — heartbeat refused`);
            }
            if (!sameToken(row.attemptToken, attemptToken)) {
                throw new TaskClaimError('stale-claim', `task ${wbs} claim attempt token is stale — heartbeat refused`);
            }
            if (ownerCallerId !== undefined && row.ownerCallerId !== ownerCallerId) {
                throw new TaskClaimError(
                    'stale-claim',
                    `task ${wbs} claim belongs to another owner — heartbeat refused`,
                );
            }
            const expiresAt = now + this.ttlMs;
            await dao.put({ ...row, expiresAt, updatedAt: now });
            return { expiresAt };
        });
    }

    /** Release the claim without demoting the task; a released wip task is claimable again. */
    async release(wbs: string, attemptToken: string, ownerCallerId?: string): Promise<void> {
        await this.withLock(wbs, async () => {
            const dao = await this.dao();
            const row = await dao.get(this.deps.projectPath, wbs);
            if (row === undefined) throw new TaskClaimError('unknown-claim', `task ${wbs} has no claim to release`);
            // A released/expired/completed claim is stale: releasing it again is refused.
            if (
                row.state !== 'active' ||
                row.expiresAt <= this.now() ||
                (ownerCallerId !== undefined && ownerCallerId !== row.ownerCallerId)
            ) {
                throw new TaskClaimError(
                    'stale-claim',
                    `task ${wbs} claim is inactive or belongs to another owner — release refused`,
                );
            }
            if (!sameToken(row.attemptToken, attemptToken)) {
                throw new TaskClaimError('stale-claim', `task ${wbs} claim attempt token is stale — release refused`);
            }
            await dao.put({ ...row, state: 'released', updatedAt: this.now() });
        });
    }

    /** Close the claim when the task reaches a terminal status (done/cancelled). */
    async closeClaim(wbs: string): Promise<void> {
        await this.withLock(wbs, async () => {
            await (await this.dao()).delete(this.deps.projectPath, wbs);
        });
    }

    /** Reconcile every claim row of this project (recovery sweep). */
    async recoverAll(): Promise<void> {
        const dao = await this.dao();
        const rows = await dao.listByProject(this.deps.projectPath);
        for (const row of rows) {
            await this.withLock(row.wbs, async () => {
                await this.reconcile(row.wbs, await dao.get(this.deps.projectPath, row.wbs));
            });
        }
    }

    /**
     * Guard one task mutation. A live active claim blocks any caller that does not present its
     * attempt token; a scored caller must also match the owner when one is supplied. Expired and
     * released claims do not block (the task is claimable again).
     */
    async assertWritable(wbs: string, attemptToken?: string, requester?: string): Promise<void> {
        return this.withLock(wbs, async () => {
            const row = await this.reconcile(wbs, await (await this.dao()).get(this.deps.projectPath, wbs));
            if (!this.liveActive(row, this.now())) {
                if (attemptToken !== undefined)
                    throw new TaskClaimError('stale-claim', `task ${wbs} has no live claim for this attempt`);
                return;
            }
            const active = row as TaskClaimRow;
            if (attemptToken === undefined || attemptToken === '') {
                throw new TaskClaimError(
                    'already-claimed',
                    `task ${wbs} is claimed by ${active.ownerCallerId} until ${new Date(active.expiresAt).toISOString()} — claimed writes must present the attempt token`,
                );
            }
            if (!sameToken(attemptToken, active.attemptToken)) {
                throw new TaskClaimError('stale-claim', `task ${wbs} claim attempt token is stale — mutation refused`);
            }
            if (requester !== undefined && requester !== active.ownerCallerId) {
                throw new TaskClaimError(
                    'stale-claim',
                    `task ${wbs} claim belongs to ${active.ownerCallerId}, not ${requester} — mutation refused`,
                );
            }
        });
    }
}

/** Dispatch admission must not start an ordinary task runner over a reserved corpus task. */
export async function assertTaskDispatchUnclaimed(db: DbAdapter, projectPath: string, wbs: string): Promise<void> {
    const row = await new TaskClaimDao(db).get(projectPath, wbs);
    if (row !== undefined && (row.state === 'pending' || row.state === 'active') && row.expiresAt > Date.now()) {
        throw new TaskClaimError(
            'already-claimed',
            `task ${wbs} is claimed by ${row.ownerCallerId} — dispatch refused`,
        );
    }
}

/** Stateless writability guard for call sites that rebuild the service per request. */
export type TaskClaimGuard = (wbs: string, attemptToken?: string, requester?: string) => Promise<void>;

/** Build the claim service for a project root (CLI and server share this wiring). */
export function createTaskClaimService(args: {
    getDb: () => Promise<DbAdapter>;
    projectPath: string;
    tasks: Pick<TaskService, 'show' | 'updateStatus'>;
    transition?: TaskClaimServiceDeps['transition'];
    ttlMs?: number;
    now?: () => number;
    lockDir?: string;
}): TaskClaimService {
    return new TaskClaimService(args);
}
