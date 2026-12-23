import type { ExternalJobRecord, JobStatusResult } from '@gobing-ai/spur-contracts';
import { jobStatusResultSchema } from '@gobing-ai/spur-contracts';
import type { DbAdapter, ResourceLeaseDao } from '@gobing-ai/spur-domain';
import { createJobQueue, RunDao, TransitionRunDao } from '@gobing-ai/spur-domain';
import { type ActionDef, DbWorkflowPersistenceAdapter, type WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import { redactAndBound } from '../observability/agent-execution';
import { childProcessEnv } from './actions/child-env';
import { EXTERNAL_JOBS_KEY, ExternalJobStore, externalJobKey, readExternalJobs } from './external-job-store';

/** Queue kind for one daemon poll of one external job (ADR-155 §6.1). */
export const EXTERNAL_JOB_POLL_JOB = 'workflow.external-job.poll';

/** Payload of a poll job: which run, which record, and which poll index (used for backoff). */
export interface ExternalJobPollPayload {
    runId: string;
    key: string;
    pollIndex: number;
}

/** Enqueue one poll of a daemon-wait job, delayed by `delayMs`. */
export type ExternalJobPollEnqueuer = (
    db: DbAdapter,
    payload: ExternalJobPollPayload,
    delayMs: number,
) => Promise<void>;

/** Default enqueuer: a delayed, self-re-arming queue job on the project database. */
export const enqueueExternalJobPoll: ExternalJobPollEnqueuer = async (db, payload, delayMs) => {
    const queue = await createJobQueue<ExternalJobPollPayload>(db);
    // Default retries: a poll lost to a crash or lease expiry must run again or the run stays paused
    // forever. A retry that overlaps a re-armed poll is harmless (external-jobs.md §6.4).
    await queue.enqueue(EXTERNAL_JOB_POLL_JOB, payload, { delay: Math.max(0, delayMs) });
};

/** What one settle decided. */
export interface ExternalPauseSettlement {
    /** `pending` keeps the run paused; `stale` means there was nothing to settle. */
    outcome: 'pending' | 'succeeded' | 'failed' | 'stale';
    /** Record key (`<node>:<id>`) the settle addressed, when one was found. */
    key?: string;
    /** Downstream reason, refusal or skip reason. */
    message?: string;
    /** Run vars bound on success. */
    outputs?: Record<string, string>;
}

/** Dependencies the settle path needs; `resume` is injected so a daemon can pass a child-process resumer. */
export interface SettleExternalPauseDeps {
    getDb: () => Promise<DbAdapter>;
    processExecutor: ProcessExecutor;
    /**
     * Working directory for the status argv: the run's pinned launch workdir (`externalJobLaunchWorkdir`).
     * The daemon's own cwd is unrelated to the project, so a relative downstream path depends on it.
     */
    cwd?: string;
    /** Redacts configured secrets before a downstream message is persisted or reported. */
    secretValues?: readonly string[];
    /** Resume the run with the settled outputs as vars. */
    resume: (runId: string, vars: Record<string, string>) => Promise<unknown>;
    /** Test seam: wall clock and sleeper for `mode: 'wait'`. */
    clock?: { now(): number; sleep(ms: number, signal?: AbortSignal): Promise<void> };
    /** D95: lease DAO factory; absent = the run declared no resource or admission is unavailable. */
    leases?: () => Promise<ResourceLeaseDao>;
}

/** Options for one settle call. */
export interface SettleExternalPauseOptions {
    /**
     * `once` polls a single time and reports `pending` (the daemon re-arms itself); `wait` polls to a
     * terminal state inside this call (a manual `continue --wait`).
     */
    mode: 'once' | 'wait';
    /**
     * Record key (`<node>:<id>`) the run is paused on. Records outlive their settle, so without it a run
     * that passed an earlier daemon await would settle that stale record instead of the current one.
     */
    key?: string;
    /** Cancellation for `mode: 'wait'` polling. */
    signal?: AbortSignal;
}

/** Read-only result used by manual resume before the engine's ownership CAS. */
export interface ExternalPausePreparation extends ExternalPauseSettlement {
    /** The exact bound record revalidated by the post-CAS commit. */
    record?: ExternalJobRecord;
    /** Terminal outcome that the winning owner may commit. */
    terminal?: 'succeeded' | 'failed';
}

/** Post-CAS commit options for a prepared external settle. */
export interface CommitPreparedExternalPauseOptions {
    ownerAttempt: string;
    /** Owner-fenced validation supplied by the workflow engine adapter. */
    validateOwner?: (runId: string, ownerAttempt: string) => Promise<boolean>;
    /** Owner-fenced terminal failure transition for a failed external job. */
    failRunning?: (runId: string, reason: string, ownerAttempt: string) => Promise<boolean>;
}

const DEFAULT_CLOCK = {
    now: () => Date.now(),
    sleep: (ms: number, signal?: AbortSignal): Promise<void> =>
        new Promise<void>((resolve, reject) => {
            if (signal?.aborted === true) {
                reject(new Error('aborted'));
                return;
            }
            const timer = setTimeout(() => {
                signal?.removeEventListener('abort', onAbort);
                resolve();
            }, ms);
            function onAbort(): void {
                clearTimeout(timer);
                reject(new Error('aborted'));
            }
            signal?.addEventListener('abort', onAbort, { once: true });
        }),
};

/**
 * The `job.await` action a run is paused on when it declared `wait: daemon` (D94/ADR-155 R3).
 *
 * Mirrors `operatorPauseAt`: the action sits at the snapshot cursor's `nextAction - 1`, because
 * that cursor names the first UNexecuted action. A skip-enter resume treats the pausing action as
 * complete, so this is how a manual `continue` learns it must settle instead of skipping.
 */
export function externalJobPauseAt(
    workflow: WorkflowDef,
    stateOrNodeId: string,
    data: Record<string, unknown> | undefined,
): { node: string; key: string } | null {
    if (data === undefined) return null;
    let action: ActionDef | undefined;
    if (workflow.kind === 'transition-flow' || workflow.kind === undefined) {
        action = actionsAt(workflow, stateOrNodeId, undefined)[0];
    } else {
        const cursor = data.actionResume as { phase?: string; nextAction?: number } | undefined;
        const nextAction = cursor?.nextAction;
        if (!Number.isInteger(nextAction) || (nextAction as number) < 1) return null;
        action = actionsAt(workflow, stateOrNodeId, cursor?.phase)[(nextAction as number) - 1];
    }
    if (action === undefined || action.kind !== 'job.await') return null;
    if (action.options?.wait !== 'daemon') return null;
    const id = typeof action.options?.id === 'string' && action.options.id !== '' ? action.options.id : 'job';
    return { node: stateOrNodeId, key: externalJobKey({ node: stateOrNodeId, id }) };
}

/** Actions a cursor phase addresses: state onEnter/onExit, else the node's single action. */
function actionsAt(workflow: WorkflowDef, stateOrNodeId: string, phase: string | undefined): readonly ActionDef[] {
    const def = workflow as {
        states?: readonly { id: string; onEnter?: readonly ActionDef[]; onExit?: readonly ActionDef[] }[];
        nodes?: readonly { id: string; action?: ActionDef }[];
    };
    const state = def.states?.find((candidate) => candidate.id === stateOrNodeId);
    if (state !== undefined) return (phase === 'exit' ? state.onExit : state.onEnter) ?? [];
    const node = def.nodes?.find((candidate) => candidate.id === stateOrNodeId);
    return node?.action !== undefined ? [node.action] : [];
}

/**
 * Settle the external pause a run is sitting on (D94/ADR-155 R2).
 *
 * Every resume of a daemon `job.await` goes through here — the serve poller and a manual
 * `spur workflow continue` — because a skip-enter resume would otherwise treat the pausing action as
 * complete and silently drop the job. Success binds the outputs and resumes; failure, deadline or a
 * missing mapped output fails the paused run through a status CAS; a run that is no longer paused (or
 * has no non-terminal daemon record) is `stale` and makes no downstream call at all.
 */
export async function settleExternalPause(
    deps: SettleExternalPauseDeps,
    runId: string,
    options: SettleExternalPauseOptions,
): Promise<ExternalPauseSettlement> {
    const clock = deps.clock ?? DEFAULT_CLOCK;
    const bound = (value: string): string => redactAndBound(value, deps.secretValues ?? [], 2_000);
    const db = await deps.getDb();
    const row = await new RunDao(db).traceRowById(runId);
    if (row === undefined) return { outcome: 'stale', message: `run ${runId} not found` };

    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const [key, initial] = daemonRecordToSettle(metadata, options.key);
    if (key === undefined || initial === undefined) return { outcome: 'stale', message: 'no external job to settle' };
    if (row.status !== 'paused') {
        return { outcome: 'stale', key, message: `run is ${row.status}, not paused` };
    }

    const store = new ExternalJobStore(deps.getDb);
    if (initial.state === 'succeeded') {
        // Another settle already marked the record terminal and is asking us to finish the resume
        // (the daemon hands its success to a child `continue`). Outputs are never stored, so the one
        // fresh status call is what binds them; the engine's ownership claim keeps this once-only.
        const poll = await pollOnce(deps, initial);
        if (typeof poll === 'string') return { outcome: 'stale', key, message: bound(poll) };
        const outputs = mapOutputs(initial, poll.outputs ?? {});
        if (typeof outputs === 'string') {
            return await failSettle(deps, store, runId, initial, outputs, bound);
        }
        const claimed = await resumeOnce(deps, runId, outputs);
        return claimed ? { outcome: 'succeeded', key, outputs } : { outcome: 'stale', key, message: 'already claimed' };
    }
    let record = initial;
    let delay = record.poll?.intervalMs ?? 5_000;
    for (;;) {
        const deadlineAt =
            record.poll?.deadlineMs == null ? null : Date.parse(record.submittedAt) + record.poll.deadlineMs;
        if (deadlineAt !== null && clock.now() >= deadlineAt) {
            return await failSettle(
                deps,
                store,
                runId,
                record,
                `deadline exceeded: deadlineMs=${String(record.poll?.deadlineMs)}`,
                bound,
            );
        }
        if (options.signal?.aborted === true) return { outcome: 'pending', key, message: 'aborted' };

        // D95 R5: a daemon settle renews the slot on every poll, exactly like the worker loop.
        record = await renewSettledAdmission(deps, record);
        const poll = await pollOnce(deps, record);
        if (typeof poll === 'string') {
            const failures = (record.statusFailures ?? 0) + 1;
            record = { ...record, statusFailures: failures, lastPolledAt: new Date(clock.now()).toISOString() };
            await store.put(runId, record);
            if (failures >= 3) {
                return await failSettle(
                    deps,
                    store,
                    runId,
                    record,
                    `${failures} consecutive status failures: ${poll}`,
                    bound,
                );
            }
            if (options.mode === 'once') return { outcome: 'pending', key, message: bound(poll) };
        } else {
            record = {
                ...record,
                statusFailures: 0,
                state: poll.state,
                progress: poll.progress ?? null,
                message: poll.message === undefined ? record.message : bound(poll.message),
                lastPolledAt: new Date(clock.now()).toISOString(),
                terminalAt:
                    poll.state === 'succeeded' || poll.state === 'failed'
                        ? new Date(clock.now()).toISOString()
                        : record.terminalAt,
            };
            if (poll.state === 'succeeded') {
                record = await releaseSettledAdmission(deps, record);
                const outputs = mapOutputs(record, poll.outputs ?? {});
                if (typeof outputs === 'string') return await failSettle(deps, store, runId, record, outputs, bound);
                await store.put(runId, record);
                const claimed = await resumeOnce(deps, runId, outputs);
                return claimed
                    ? { outcome: 'succeeded', key, outputs }
                    : { outcome: 'stale', key, message: 'already claimed' };
            }
            if (poll.state === 'failed') {
                record = await releaseSettledAdmission(deps, record);
                const reason = poll.error ?? poll.message ?? 'no reason reported';
                return await failSettle(deps, store, runId, record, `job ${record.jobId} failed: ${reason}`, bound);
            }
            await store.put(runId, record);
            if (options.mode === 'once') return { outcome: 'pending', key };
        }

        try {
            await clock.sleep(delay, options.signal);
        } catch {
            return { outcome: 'pending', key, message: 'aborted' };
        }
        delay = Math.min(Math.round(delay * (record.poll?.backoff ?? 1.5)), record.poll?.maxIntervalMs ?? 60_000);
    }
}

/**
 * Inspect one external pause without writing run metadata, admission state, or terminal status.
 * Manual resume uses this phase before the engine CAS so a pending/losing continuation is entirely
 * side-effect free. Terminal results carry the exact record and outputs for the winning commit.
 */
export async function prepareExternalPause(
    deps: SettleExternalPauseDeps,
    runId: string,
    options: SettleExternalPauseOptions,
): Promise<ExternalPausePreparation> {
    const clock = deps.clock ?? DEFAULT_CLOCK;
    const bound = (value: string): string => redactAndBound(value, deps.secretValues ?? [], 2_000);
    const row = await new RunDao(await deps.getDb()).traceRowById(runId);
    if (row === undefined) return { outcome: 'stale', message: `run ${runId} not found` };

    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const [key, initial] = daemonRecordToSettle(metadata, options.key);
    if (key === undefined || initial === undefined) return { outcome: 'stale', message: 'no external job to settle' };
    if (row.status !== 'paused') return { outcome: 'stale', key, message: `run is ${row.status}, not paused` };

    if (initial.state === 'succeeded') {
        const poll = await pollOnce(deps, initial);
        if (typeof poll === 'string') return { outcome: 'stale', key, message: bound(poll) };
        const outputs = mapOutputs(initial, poll.outputs ?? {});
        if (typeof outputs === 'string') {
            return { outcome: 'failed', key, message: bound(outputs), record: initial, terminal: 'failed' };
        }
        return { outcome: 'succeeded', key, outputs, record: initial, terminal: 'succeeded' };
    }

    let record = initial;
    let delay = record.poll?.intervalMs ?? 5_000;
    for (;;) {
        const deadlineAt =
            record.poll?.deadlineMs == null ? null : Date.parse(record.submittedAt) + record.poll.deadlineMs;
        if (deadlineAt !== null && clock.now() >= deadlineAt) {
            return {
                outcome: 'failed',
                key,
                message: `deadline exceeded: deadlineMs=${String(record.poll?.deadlineMs)}`,
                record,
                terminal: 'failed',
            };
        }
        if (options.signal?.aborted === true) return { outcome: 'pending', key, message: 'aborted' };

        const poll = await pollOnce(deps, record);
        if (typeof poll === 'string') {
            const failures = (record.statusFailures ?? 0) + 1;
            record = { ...record, statusFailures: failures, lastPolledAt: new Date(clock.now()).toISOString() };
            if (failures >= 3) {
                return {
                    outcome: 'failed',
                    key,
                    message: `${failures} consecutive status failures: ${bound(poll)}`,
                    record,
                    terminal: 'failed',
                };
            }
            if (options.mode === 'once') return { outcome: 'pending', key, message: bound(poll) };
        } else {
            record = {
                ...record,
                statusFailures: 0,
                state: poll.state,
                progress: poll.progress ?? null,
                message: poll.message === undefined ? record.message : bound(poll.message),
                lastPolledAt: new Date(clock.now()).toISOString(),
                terminalAt:
                    poll.state === 'succeeded' || poll.state === 'failed'
                        ? new Date(clock.now()).toISOString()
                        : record.terminalAt,
            };
            if (poll.state === 'succeeded') {
                const outputs = mapOutputs(record, poll.outputs ?? {});
                if (typeof outputs === 'string') {
                    return { outcome: 'failed', key, message: bound(outputs), record, terminal: 'failed' };
                }
                return { outcome: 'succeeded', key, outputs, record, terminal: 'succeeded' };
            }
            if (poll.state === 'failed') {
                const reason = poll.error ?? poll.message ?? 'no reason reported';
                return {
                    outcome: 'failed',
                    key,
                    message: bound(`job ${record.jobId} failed: ${reason}`),
                    record,
                    terminal: 'failed',
                };
            }
            if (options.mode === 'once') return { outcome: 'pending', key };
        }

        try {
            await clock.sleep(delay, options.signal);
        } catch {
            return { outcome: 'pending', key, message: 'aborted' };
        }
        delay = Math.min(Math.round(delay * (record.poll?.backoff ?? 1.5)), record.poll?.maxIntervalMs ?? 60_000);
    }
}

/**
 * Revalidate and commit a terminal preparation after the workflow engine's native ownership CAS.
 * The provider is checked again against the same bound job before any metadata/admission write;
 * stale owners therefore cannot commit pre-CAS observations.
 */
export async function commitPreparedExternalPause(
    deps: SettleExternalPauseDeps,
    runId: string,
    prepared: ExternalPausePreparation,
    options: CommitPreparedExternalPauseOptions,
): Promise<ExternalPauseSettlement> {
    if (prepared.outcome === 'pending' || prepared.outcome === 'stale' || prepared.terminal === undefined) {
        return prepared;
    }
    const db = await deps.getDb();
    const owner = await new DbWorkflowPersistenceAdapter(db).loadRun(runId);
    if (owner?.status !== 'running' || owner.owner_attempt !== options.ownerAttempt) {
        throw new Error(`external pause owner lost for run ${runId}`);
    }
    if (options.validateOwner !== undefined && !(await options.validateOwner(runId, options.ownerAttempt))) {
        throw new Error(`external pause owner lost for run ${runId}`);
    }

    const row = await new RunDao(db).traceRowById(runId);
    if (row === undefined) throw new Error(`run ${runId} disappeared while settling external job`);
    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const [key, current] = daemonRecordToSettle(metadata, prepared.key);
    const expected = prepared.record;
    if (
        key === undefined ||
        current === undefined ||
        expected === undefined ||
        current.key !== expected.key ||
        current.jobId !== expected.jobId ||
        current.node !== expected.node ||
        current.id !== expected.id
    ) {
        throw new Error(`external job binding changed while settling run ${runId}`);
    }

    const bound = (value: string): string => redactAndBound(value, deps.secretValues ?? [], 2_000);
    let terminal = expected;
    if (prepared.terminal === 'succeeded') {
        const poll = await pollOnce(deps, current);
        if (typeof poll === 'string' || poll.state !== 'succeeded') {
            throw new Error(`external job ${current.jobId} is no longer succeeded`);
        }
        const outputs = mapOutputs(current, poll.outputs ?? {});
        if (typeof outputs === 'string' || JSON.stringify(outputs) !== JSON.stringify(prepared.outputs ?? {})) {
            throw new Error(`external job ${current.jobId} outputs changed while settling run ${runId}`);
        }
        terminal = {
            ...current,
            state: 'succeeded',
            progress: poll.progress ?? current.progress,
            message: poll.message === undefined ? current.message : bound(poll.message),
            lastPolledAt: new Date().toISOString(),
            terminalAt: current.terminalAt ?? new Date().toISOString(),
        };
        terminal = await releaseSettledAdmission(deps, terminal);
        await new ExternalJobStore(deps.getDb).put(runId, terminal);
        return { outcome: 'succeeded', key, outputs };
    }

    const failure = prepared.message ?? 'external job failed';
    const poll = await pollOnce(deps, current);
    if (typeof poll !== 'string' && poll.state === 'succeeded') {
        const outputs = mapOutputs(current, poll.outputs ?? {});
        if (typeof outputs !== 'string') {
            throw new Error(`external job ${current.jobId} recovered while settling run ${runId}`);
        }
    }
    if (options.failRunning === undefined)
        throw new Error(`owner-fenced failure transition is unavailable for run ${runId}`);
    if (!(await options.failRunning(runId, failure, options.ownerAttempt))) {
        return { outcome: 'stale', key, message: 'run owner was lost before external failure commit' };
    }
    terminal = {
        ...current,
        state: 'failed',
        message: failure,
        terminalAt: new Date().toISOString(),
    };
    terminal = await releaseSettledAdmission(deps, terminal);
    await new ExternalJobStore(deps.getDb).put(runId, terminal);
    return { outcome: 'failed', key, message: failure };
}

/** Run the stored status argv once; a string return is the failure reason. */
async function pollOnce(deps: SettleExternalPauseDeps, record: ExternalJobRecord): Promise<JobStatusResult | string> {
    const argv = record.status?.argv;
    if (argv === undefined || argv.length === 0) return 'daemon record has no stored status argv';
    // D95: an `admitting` record never submitted, so there is no job to poll yet.
    if (record.jobId === null) return 'record has no downstream job id yet';
    const resolved = argv.map((part) => part.replaceAll('{jobId}', record.jobId as string));
    const command = resolved[0] ?? '';
    const result = await deps.processExecutor.run({
        command,
        args: resolved.slice(1),
        env: childProcessEnv(),
        ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
        timeout: record.poll?.commandTimeoutMs ?? record.commandTimeoutMs,
    });
    if (result.exitCode !== 0) {
        const tail = (result.stderr.trim() === '' ? result.stdout.trim() : result.stderr.trim()).slice(0, 2_000);
        return `\`${command}\` exited ${String(result.exitCode)}${tail === '' ? '' : `: ${tail}`}`;
    }
    try {
        const parsed = jobStatusResultSchema.safeParse(JSON.parse(result.stdout) as unknown);
        if (!parsed.success) return `status answer does not match the job contract: ${parsed.error.message}`;
        return parsed.data;
    } catch {
        return `\`${command}\` printed invalid JSON`;
    }
}

/** Map declared output keys onto run vars; a string return is the missing-key failure reason. */
function mapOutputs(record: ExternalJobRecord, downstream: Record<string, string>): Record<string, string> | string {
    const outputs: Record<string, string> = {};
    for (const [runVar, outputKey] of Object.entries(record.poll?.outputKeys ?? {})) {
        const value = downstream[outputKey];
        if (value === undefined)
            return `job ${record.jobId} succeeded without output "${outputKey}" for var "${runVar}"`;
        outputs[runVar] = value;
    }
    return outputs;
}

/** Mark the record terminal and fail the paused run through the status CAS. */
async function failSettle(
    deps: SettleExternalPauseDeps,
    store: ExternalJobStore,
    runId: string,
    incoming: ExternalJobRecord,
    reason: string,
    bound: (value: string) => string,
): Promise<ExternalPauseSettlement> {
    const record = await releaseSettledAdmission(deps, incoming);
    const message = bound(reason);
    const terminal: ExternalJobRecord = {
        ...record,
        state: 'failed',
        message,
        terminalAt: new Date((deps.clock ?? DEFAULT_CLOCK).now()).toISOString(),
    };
    await store.put(runId, terminal);
    const failed = await new RunDao(await deps.getDb()).failPausedRun(runId, message);
    return {
        outcome: failed ? 'failed' : 'stale',
        key: externalJobKey(record),
        message: failed ? message : `run was not paused: ${message}`,
    };
}

/**
 * Resume exactly once. A concurrent settle loses the engine's ownership claim and is reported as
 * `already claimed` rather than resuming twice — the loser must not repeat resume side effects.
 */
async function resumeOnce(
    deps: SettleExternalPauseDeps,
    runId: string,
    outputs: Record<string, string>,
): Promise<boolean> {
    try {
        await deps.resume(runId, outputs);
        return true;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/already (claimed|owned|resumed)|claimed by|ownership/i.test(message)) return false;
        throw error;
    }
}

/**
 * The daemon record a settle should act on: the one at `key` when given, else the first non-terminal
 * one. A `succeeded` record is one another settle left behind for this resume to finish (D94 §6.2);
 * a `failed` record is nothing to settle — the run was failed by whichever settle wrote it.
 */
function daemonRecordToSettle(
    metadata: Record<string, unknown>,
    key: string | undefined,
): [string | undefined, ExternalJobRecord | undefined] {
    if (!(EXTERNAL_JOBS_KEY in metadata)) return [undefined, undefined];
    const records = Object.entries(readExternalJobs(metadata)).filter(
        ([recordKey, record]) =>
            record.wait === 'daemon' && record.state !== 'failed' && (key ?? recordKey) === recordKey,
    );
    const chosen = key === undefined ? (records.find(([, r]) => r.state !== 'succeeded') ?? records[0]) : records[0];
    return chosen === undefined ? [undefined, undefined] : chosen;
}

/** The launch workdir a resumed run must use (mirrors `continuePaused`'s pinning). */
export function externalJobLaunchWorkdir(metadata: unknown, fallback: string): string {
    if (metadata === null || typeof metadata !== 'object') return fallback;
    const source = (metadata as Record<string, unknown>).definitionSource;
    if (source === null || typeof source !== 'object') return fallback;
    const workdir = (source as Record<string, unknown>).workdir;
    return typeof workdir === 'string' && workdir !== '' ? workdir : fallback;
}

/** What one served poll decided, for the serve log and the tests. */
export interface ExternalJobPollOutcome {
    /** The settle's own outcome. */
    settlement: ExternalPauseSettlement['outcome'];
    /** True when this poll queued its successor. */
    rearmed: boolean;
    /** Delay used for that successor, when it was queued. */
    delayMs?: number;
}

/** Dependencies of the served poll handler (the settle deps plus the child resumer and queue). */
export interface ExternalJobPollHandlerDeps extends SettleExternalPauseDeps {
    /** Enqueue the next poll; defaults to the project queue. */
    enqueue?: ExternalJobPollEnqueuer;
}

/**
 * Serve handler for one daemon poll (D94 R1/R2, AC1/AC2).
 *
 * One short status call per attempt: `pending` re-arms with an exponential delay capped at
 * `maxIntervalMs`, `succeeded` starts the child `spur workflow continue --async` exactly once, and
 * `failed`/`stale` stop the chain. The queue row always completes — a job outcome is data, never a
 * row failure — and a chain whose run stopped waiting dies at its next poll (`stale`).
 */
export async function handleExternalJobPoll(
    deps: ExternalJobPollHandlerDeps,
    payload: ExternalJobPollPayload,
): Promise<ExternalJobPollOutcome> {
    const db = await deps.getDb();
    // A poll row for a record that already settled is a duplicate: the success handoff belongs to the
    // child `continue` this chain started, so a second child resume must never be spawned from here.
    const before = await new ExternalJobStore(deps.getDb).get(payload.runId, payload.key);
    if (before === null || before.state === 'succeeded' || before.state === 'failed') {
        // Except when that child was refused: a retry reporting `stale` would complete the queue row and
        // hide a run nobody will resume. Keep it failing instead.
        if (before?.state === 'succeeded' && (await isPausedAtNode(db, payload.runId, before.node))) {
            throw new Error(`external job ${payload.key} succeeded but run ${payload.runId} was not resumed`);
        }
        return { settlement: 'stale', rearmed: false };
    }
    const settlement = await settleExternalPause(deps, payload.runId, { mode: 'once', key: payload.key });
    if (settlement.outcome !== 'pending' || settlement.message === 'aborted') {
        return { settlement: settlement.outcome, rearmed: false };
    }
    const row = await new RunDao(db).findById(payload.runId);
    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row?.metadataJson ?? '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const record = readExternalJobs(metadata)[payload.key];
    const policy = record?.poll;
    if (record === undefined || policy === undefined) return { settlement: settlement.outcome, rearmed: false };
    // The chain also stops when the record already settled between the poll and this read.
    if (record.state === 'succeeded' || record.state === 'failed') {
        return { settlement: settlement.outcome, rearmed: false };
    }
    const nextIndex = payload.pollIndex + 1;
    const delayMs = rearmDelayMs(policy, nextIndex);
    const enqueue = deps.enqueue ?? enqueueExternalJobPoll;
    await enqueue(db, { runId: payload.runId, key: payload.key, pollIndex: nextIndex }, delayMs);
    return { settlement: settlement.outcome, rearmed: true, delayMs };
}

/** True while the run is still paused at the job's own node, not at a later gate. */
async function isPausedAtNode(db: DbAdapter, runId: string, node: string): Promise<boolean> {
    if ((await new RunDao(db).traceRowById(runId))?.status !== 'paused') return false;
    const current = (await new TransitionRunDao(db).transitionRowsByRunId(runId)).at(-1)?.to_state;
    return current === undefined || current === node;
}

/**
 * The `spur` argv the daemon runs to resume a settled run. `--answer yes` is required: `workflow
 * continue` refuses any headless resume without an explicit answer (0901 R3), and a daemon pause has
 * no gate for it to answer, so it binds only an unused var — the same contract the detached
 * `--async` worker relies on.
 */
export function externalJobResumeArgs(runId: string): string[] {
    return ['workflow', 'continue', runId, '--async', '--yes', '--answer', 'yes', '--json'];
}

/** `min(intervalMs × backoff^pollIndex, maxIntervalMs)` — the documented re-arm curve. */
export function rearmDelayMs(
    policy: { intervalMs: number; backoff: number; maxIntervalMs: number },
    pollIndex: number,
): number {
    const raw = policy.intervalMs * policy.backoff ** pollIndex;
    return Math.min(Math.round(raw), policy.maxIntervalMs);
}

/** Renew a held slot during a daemon settle (D95 R5); a lost lease marks the record, never resubmits. */
async function renewSettledAdmission(
    deps: SettleExternalPauseDeps,
    record: ExternalJobRecord,
): Promise<ExternalJobRecord> {
    const admission = record.admission;
    if (admission === undefined || admission.state !== 'held' || deps.leases === undefined) return record;
    const policy = record.poll;
    if (policy === undefined) return record;
    const dao = await deps.leases();
    const ttlMs = 2 * (policy.maxIntervalMs + policy.commandTimeoutMs);
    if (await dao.renew(admission.resource, record.key, ttlMs)) return record;
    return { ...record, admission: { ...admission, lost: true } };
}

/** Release a held slot on a terminal settle (D95 R6). Failures never mask the settlement. */
async function releaseSettledAdmission(
    deps: SettleExternalPauseDeps,
    record: ExternalJobRecord,
): Promise<ExternalJobRecord> {
    const admission = record.admission;
    if (admission === undefined || admission.state !== 'held' || deps.leases === undefined) return record;
    try {
        await (await deps.leases()).release(admission.resource, record.key);
        return { ...record, admission: { ...admission, state: 'released' } };
    } catch {
        return record;
    }
}
