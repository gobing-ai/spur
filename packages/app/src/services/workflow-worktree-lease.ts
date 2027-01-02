import { join, resolve } from 'node:path';
import { CLAIM_TTL_MS, type DbAdapter, ProjectClaimDao, RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { activeLocalMemberRuns } from './a2a-task-service';

/**
 * Resume-only lifecycle hook. When supplied, the lease is prepared before the
 * callback runs but is not claimed until `activate` is called. The resume
 * persistence boundary uses this to put worktree claim/heartbeat writes after
 * the engine's native ownership CAS.
 */
export interface WorktreeRunLeaseOptions {
    readonly deferUntilClaim?: (activate: () => Promise<void>) => void;
}

interface ActiveWorktreeLease {
    readonly abort: AbortController;
    readonly finish: (status?: string) => Promise<void>;
}

/** Release a task run's worktree claim without disturbing another owner or its generation. */
export async function releaseWorktreeRunLease(db: DbAdapter, cwd: string, runId: string): Promise<void> {
    const claims = new ProjectClaimDao(db);
    const fs = createNodeFileSystem(cwd);
    const project = (await fs.exists(cwd)) ? (fs.realPath?.(cwd) ?? resolve(cwd)) : resolve(cwd);
    const claim = await claims.get(project, 'worktree');
    if (claim?.holderId === runId) {
        await claims.release(project, 'worktree', runId, claim.ownerEpoch);
        return;
    }
    // Cancellation can run from another cwd, after the pinned worktree was deleted, or through a
    // symlink whose real path is no longer resolvable. The existing run id is the global holder
    // identity; use the DAO's slot index and retain its epoch fence rather than adding metadata.
    const pinned = (await claims.listBySlot('worktree')).find((entry) => entry.holderId === runId);
    if (pinned !== undefined) await claims.release(pinned.projectPath, 'worktree', runId, pinned.ownerEpoch);
}

/** Keep the existing per-task worktree exclusive across engine execution and host pauses. */
export async function withWorktreeRunLease<T extends { status: string }>(
    db: DbAdapter,
    cwd: string,
    workflowName: string,
    runId: string,
    execute: (signal?: AbortSignal) => Promise<T>,
    options?: WorktreeRunLeaseOptions,
): Promise<T> {
    const fs = createNodeFileSystem(cwd);
    const needsLease = workflowName === 'task-pipeline' && (await fs.stat(join(cwd, '.git')))?.isFile();
    if (!needsLease) {
        // Keep the callback contract uniform for a resume in a non-git tree: the
        // native CAS still remains the only admission fence, but there is no
        // project claim to activate after it.
        options?.deferUntilClaim?.(async () => {});
        return execute();
    }
    const project = fs.realPath?.(cwd) ?? resolve(cwd);
    const claims = new ProjectClaimDao(db);
    const abort = new AbortController();
    const leaseState: { current: ActiveWorktreeLease | null } = { current: null };
    let activation: Promise<void> | null = null;
    const activate = async (): Promise<void> => {
        if (leaseState.current !== null) return;
        if (activation === null) {
            activation = acquireWorktreeLease(db, claims, project, runId, abort).then((active) => {
                leaseState.current = active;
            });
        }
        await activation;
    };
    options?.deferUntilClaim?.(activate);
    if (options?.deferUntilClaim === undefined) await activate();
    let result!: T;
    try {
        result = await execute(abort.signal);
    } finally {
        const activeLease = leaseState.current;
        if (activeLease !== null) await activeLease.finish(result?.status);
    }
    return result;
}

/** Claim a worktree and start its heartbeat. This is intentionally separate from
 * the wrapper so resume can invoke it from the post-CAS persistence hook. */
async function acquireWorktreeLease(
    db: DbAdapter,
    claims: ProjectClaimDao,
    project: string,
    runId: string,
    abort: AbortController,
): Promise<ActiveWorktreeLease> {
    let claim = await claims.get(project, 'worktree');
    if (claim !== null && claim.holderId !== runId) {
        const owner = await new RunDao(db).traceRowById(claim.holderId);
        if (owner !== undefined && ['done', 'failed', 'cancelled'].includes(owner.status)) {
            if (owner.terminal_reason === 'cancelled') {
                const [active] = await activeLocalMemberRuns(db, claim.holderId);
                if (active) throw new Error(`Worktree ${project} still has a running Fleet turn ${active.run_id}`);
            }
            await claims.release(project, 'worktree', claim.holderId, claim.ownerEpoch);
        } else if (claim.expiresAt > Date.now() || owner !== undefined) {
            throw new Error(
                `Worktree ${project} is leased by run ${claim.holderId}; continue or cancel that run first`,
            );
        }
    }
    if (claim?.holderId === runId && claim.expiresAt > Date.now()) {
        if (!(await claims.heartbeat(project, 'worktree', runId, CLAIM_TTL_MS, claim.ownerEpoch))) claim = null;
    } else {
        claim = await claims.claim(project, 'worktree', runId, CLAIM_TTL_MS);
    }
    if (claim === null) {
        const owner = await claims.get(project, 'worktree');
        throw new Error(`Worktree ${project} is leased by run ${owner?.holderId ?? 'another claimant'}`);
    }
    const epoch = claim.ownerEpoch;
    let heartbeat = Promise.resolve();
    const timer = setInterval(() => {
        heartbeat = heartbeat
            .then(async () => {
                if (!(await claims.heartbeat(project, 'worktree', runId, CLAIM_TTL_MS, epoch))) {
                    abort.abort(new Error(`Run ${runId} lost its worktree lease`));
                }
            })
            .catch((error: unknown) => {
                abort.abort(error);
            });
    }, CLAIM_TTL_MS / 3);
    timer.unref();
    let finished = false;
    return {
        abort,
        finish: async (status?: string): Promise<void> => {
            if (finished) return;
            finished = true;
            clearInterval(timer);
            await heartbeat;
            let lostPausedLease = false;
            const currentStatus = status ?? (await new RunDao(db).traceRowById(runId))?.status;
            if (currentStatus === 'paused' || currentStatus === 'interrupted') {
                // A host pause outlives its CLI process; only that run's continue/cancel may release it.
                lostPausedLease = !(await claims.heartbeat(
                    project,
                    'worktree',
                    runId,
                    Number.MAX_SAFE_INTEGER - Date.now(),
                    epoch,
                ));
            } else if (currentStatus !== 'running' && currentStatus !== 'pending') {
                await claims.release(project, 'worktree', runId, epoch);
            }
            if (lostPausedLease) throw new Error(`Run ${runId} lost its worktree lease before pausing`);
        },
    };
}
