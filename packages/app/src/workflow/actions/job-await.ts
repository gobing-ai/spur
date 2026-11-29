import {
    type ExternalJobRecord,
    JOB_CONTRACT_SCHEMA,
    type JobStatusResult,
    jobStatusResultSchema,
    jobSubmitResultSchema,
} from '@gobing-ai/spur-contracts';
import type { ResourceLeaseDao } from '@gobing-ai/spur-domain';
import type { ActionResult, ActionRunContext, ActionRunner, Vars } from '@gobing-ai/ts-dual-workflow-engine';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import { redactAndBound } from '../../observability/agent-execution';
import type { ExternalJobPollEnqueuer } from '../external-job-settle';
import { type ExternalJobStore, externalJobKey } from '../external-job-store';
import { childProcessEnv } from './child-env';

const KIND = 'job.await';
/** Consecutive status-command failures before the action gives up (D93 R3). */
const MAX_STATUS_FAILURES = 3;
/** Minimum spacing between non-terminal record writes, so a long poll does not hammer the DB. */
const RECORD_WRITE_THROTTLE_MS = 1_000;
/** Bound on a downstream error string kept in the record or the action error. */
const MESSAGE_BOUND = 2_000;

/** Wall clock and sleeper the action uses; injected so tests never wait for real intervals. */
export interface JobAwaitClock {
    now(): number;
    sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** Default clock: monotonic-enough wall time and an abortable timer. */
const defaultClock: JobAwaitClock = {
    now: () => Date.now(),
    sleep: (ms, signal) =>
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

/** Parsed and validated `job.await` options (fail-loud at execute, never a silent default). */
interface JobAwaitOptions {
    id: string;
    provider: string | null;
    submit: string[];
    status: string[];
    cancel: string[] | null;
    intervalMs: number;
    backoff: number;
    maxIntervalMs: number;
    deadlineMs: number | null;
    commandTimeoutMs: number;
    outputs: Record<string, string>;
    /** `worker` polls in this process (D93); `daemon` records, enqueues a poll and pauses (D94). */
    wait: 'worker' | 'daemon';
    /** Resource to admit against before submitting (D95); absent = no admission. */
    resource: string | null;
}

/**
 * `job.await` — run one long downstream job durably (ADR-154, D93 R2/R3/R5).
 *
 * The action submits through the downstream `spur.job/v1` contract, records the accepted job on
 * the run BEFORE the first status call, then polls with interval/backoff until a terminal state or
 * the deadline. Re-entry (a resumed or re-executed run) never re-submits while a recorded job is
 * non-terminal, and an idempotency key makes even the crashed-submit window safe: correctness comes
 * from the record plus the key, not from where the polling runs.
 */
export class JobAwaitActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(
        private readonly store: ExternalJobStore,
        private readonly processExecutor: ProcessExecutor,
        private readonly clock: JobAwaitClock = defaultClock,
        private readonly secretValues: readonly string[] = [],
        /** Daemon mode only: enqueues the delayed poll this action's pause leaves behind. */
        private readonly enqueuePoll: ExternalJobPollEnqueuer | undefined = undefined,
        /** D95: lease DAO factory (absent = admission unavailable) and the configured limits. */
        private readonly leases: (() => Promise<ResourceLeaseDao>) | undefined = undefined,
        private readonly resources: Readonly<Record<string, number>> = {},
        /** D95: one warning sink per run, so a lost lease is reported exactly once. */
        private readonly warn: ((message: string) => void) | undefined = undefined,
    ) {}

    /** Redact configured secrets and bound a downstream message before it reaches the run. */
    private bound(value: string): string {
        return redactAndBound(value, this.secretValues, MESSAGE_BOUND);
    }

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const parsed = parseOptions(options);
        if (typeof parsed === 'string') return { ok: false, error: `job.await: ${parsed}` };
        const opts = parsed;

        const node = context.stateOrNodeId;
        const recordKey = externalJobKey({ node, id: opts.id });
        const recorded = await this.store.get(context.runId, recordKey);
        if (opts.wait === 'daemon') return await this.executeDaemon(opts, context, recordKey, recorded);

        if (recorded !== null && isTerminal(recorded.state)) {
            if (recorded.state === 'succeeded') return await this.succeededFromRecord(opts, recorded, context);
            // A failed job is over: re-entry is a new attempt with a fresh idempotency key.
            const attempt = await this.startAttempt(opts, context, recorded.attempt + 1, recorded);
            return attempt;
        }
        // D95 R3: a recorded, already-submitted job renews its own slot and keeps polling; it never
        // acquires again and never submits again.
        if (recorded !== null && recorded.jobId !== null) return await this.poll(opts, recorded, context);

        return await this.startAttempt(opts, context, recorded === null ? 1 : recorded.attempt, recorded);
    }

    /**
     * Daemon mode (D94/ADR-155 R1): submit once, record the job with its poll policy, enqueue one
     * delayed poll and pause so the worker is released. Re-entry on a non-terminal record only
     * re-enqueues — it never submits and never polls inline, because a skip-enter resume would
     * otherwise treat this action as complete without settling the job.
     */
    private async executeDaemon(
        opts: JobAwaitOptions,
        context: ActionRunContext,
        recordKey: string,
        recorded: ExternalJobRecord | null,
    ): Promise<ActionResult> {
        if (recorded !== null && isTerminal(recorded.state)) {
            if (recorded.state === 'succeeded') return await this.succeededFromRecord(opts, recorded, context);
            return await this.submitDaemon(opts, context, recorded.attempt + 1, recorded);
        }
        // D95 R3: an `admitting` record (worker interrupted mid-wait) never submitted and stores no
        // status argv, so a poll could never settle it — admit and submit this same attempt instead.
        if (recorded !== null && recorded.jobId === null) {
            return await this.submitDaemon(opts, context, recorded.attempt, recorded);
        }
        if (recorded !== null) {
            await this.enqueueNextPoll(context, recordKey, 0, opts.intervalMs);
            return {
                ok: true,
                pause: true,
                data: {
                    jobId: recorded.jobId,
                    key: recorded.key,
                    attempt: recorded.attempt,
                    state: recorded.state,
                    wait: 'daemon',
                },
            };
        }
        return await this.submitDaemon(opts, context, 1, null);
    }

    /** Daemon submit: the worker records the job and hands the wait to the queue. */
    private async submitDaemon(
        opts: JobAwaitOptions,
        context: ActionRunContext,
        attempt: number,
        previous: ExternalJobRecord | null,
    ): Promise<ActionResult> {
        const key = jobKey(context.runId, context.stateOrNodeId, opts.id, attempt);
        // D95 R4: no submit until the resource slot is held. Waiting writes an `admitting` record so
        // an operator (and the next resume) can see why nothing has been submitted yet.
        const admission = await this.admit(opts, context, attempt, previous, key);
        if (typeof admission === 'string') return { ok: false, error: `job.await: ${admission}` };
        const submit = await this.runCommand(opts.submit, opts, context, key, null);
        if (typeof submit === 'string') {
            await this.releaseAdmission(admission, key);
            return { ok: false, error: `job.await: ${submit}` };
        }
        const answer = jobSubmitResultSchema.safeParse(submit);
        if (!answer.success) {
            await this.releaseAdmission(admission, key);
            return {
                ok: false,
                error: `job.await: submit answer does not match ${JOB_CONTRACT_SCHEMA}: ${answer.error.issues
                    .map((issue) => `${issue.path.join('.') || 'answer'} ${issue.message}`)
                    .join('; ')}`,
            };
        }
        const record: ExternalJobRecord = {
            node: context.stateOrNodeId,
            id: opts.id,
            attempt,
            provider: answer.data.provider ?? opts.provider ?? previous?.provider ?? null,
            jobId: answer.data.jobId,
            key,
            submittedAt: new Date(this.clock.now()).toISOString(),
            state: 'pending',
            progress: null,
            message: null,
            lastPolledAt: null,
            terminalAt: null,
            cancel: opts.cancel === null ? null : { argv: opts.cancel },
            commandTimeoutMs: opts.commandTimeoutMs,
            wait: 'daemon',
            status: { argv: opts.status },
            poll: {
                intervalMs: opts.intervalMs,
                backoff: opts.backoff,
                maxIntervalMs: opts.maxIntervalMs,
                deadlineMs: opts.deadlineMs,
                commandTimeoutMs: opts.commandTimeoutMs,
                outputKeys: opts.outputs,
            },
            statusFailures: 0,
            // D95 R5/R6: the daemon settle renews and releases only a `held` admission it can see.
            ...(admission === null ? {} : { admission }),
        };
        await this.store.put(context.runId, record);
        await this.enqueueNextPoll(context, externalJobKey(record), 0, opts.intervalMs);
        return {
            ok: true,
            pause: true,
            data: { jobId: record.jobId, key: record.key, attempt, state: record.state, wait: 'daemon' },
        };
    }

    /** Queue the next poll. A missing enqueuer is a wiring error, never a silent inline poll. */
    private async enqueueNextPoll(
        context: ActionRunContext,
        key: string,
        pollIndex: number,
        delayMs: number,
    ): Promise<void> {
        if (this.enqueuePoll === undefined) {
            throw new Error('job.await: wait: daemon needs a poll enqueuer — none was wired at the composition root');
        }
        await this.enqueuePoll(await this.store.database(), { runId: context.runId, key, pollIndex }, delayMs);
    }

    /** Submit a new attempt, record it, then poll. */
    private async startAttempt(
        opts: JobAwaitOptions,
        context: ActionRunContext,
        attempt: number,
        previous: ExternalJobRecord | null,
    ): Promise<ActionResult> {
        const key = jobKey(context.runId, context.stateOrNodeId, opts.id, attempt);
        // D95 R4: no submit until the resource slot is held. Waiting writes an `admitting` record so
        // an operator (and the next resume) can see why nothing has been submitted yet.
        const admission = await this.admit(opts, context, attempt, previous, key);
        if (typeof admission === 'string') return { ok: false, error: `job.await: ${admission}` };
        const submit = await this.runCommand(opts.submit, opts, context, key, null);
        if (typeof submit === 'string') {
            await this.releaseAdmission(admission, key);
            return { ok: false, error: `job.await: ${submit}` };
        }

        const answer = jobSubmitResultSchema.safeParse(submit);
        if (!answer.success) {
            await this.releaseAdmission(admission, key);
            return {
                ok: false,
                error: `job.await: submit answer does not match ${JOB_CONTRACT_SCHEMA}: ${answer.error.issues
                    .map((issue) => `${issue.path.join('.') || 'answer'} ${issue.message}`)
                    .join('; ')}`,
            };
        }

        const record: ExternalJobRecord = {
            node: context.stateOrNodeId,
            id: opts.id,
            attempt,
            provider: answer.data.provider ?? opts.provider ?? previous?.provider ?? null,
            jobId: answer.data.jobId,
            key,
            submittedAt: new Date(this.clock.now()).toISOString(),
            state: 'pending',
            progress: null,
            message: null,
            lastPolledAt: null,
            terminalAt: null,
            cancel: opts.cancel === null ? null : { argv: opts.cancel },
            commandTimeoutMs: opts.commandTimeoutMs,
            ...(admission === null ? {} : { admission }),
        };
        // Record BEFORE the first status call: a crash between the remote accept and this write is
        // covered by the idempotency key, and a crash after it needs no second submit at all.
        await this.store.put(context.runId, record);
        return await this.poll(opts, record, context);
    }

    /** Poll a recorded non-terminal job until it settles, fails, or the deadline expires. */
    private async poll(
        opts: JobAwaitOptions,
        record: ExternalJobRecord,
        context: ActionRunContext,
    ): Promise<ActionResult> {
        const deadlineAt = opts.deadlineMs === null ? null : Date.parse(record.submittedAt) + opts.deadlineMs;
        let delay = opts.intervalMs;
        let failures = 0;
        let writtenAt = 0;

        for (;;) {
            if (context.signal?.aborted === true) {
                // Leave the record non-terminal: the remote job may still be running.
                return { ok: false, error: `job.await: aborted while waiting for job ${record.jobId}` };
            }
            // D95 R5: every poll renews the slot, in both wait modes and after a resume.
            record = await this.renewAdmission(opts, context, record);
            const poll = await this.runCommand(opts.status, opts, context, record.key, record.jobId);
            let status: JobStatusResult | null = null;
            if (typeof poll === 'string') {
                failures += 1;
                if (failures >= MAX_STATUS_FAILURES) {
                    const released = await this.releaseAdmission(record.admission, record.key);
                    if (released !== null) await this.store.put(context.runId, { ...record, admission: released });
                    return {
                        ok: false,
                        error: `job.await: ${failures} consecutive status failures for job ${record.jobId}: ${poll}`,
                    };
                }
            } else {
                const answer = jobStatusResultSchema.safeParse(poll);
                if (answer.success) {
                    failures = 0;
                    status = answer.data;
                } else {
                    failures += 1;
                    if (failures >= MAX_STATUS_FAILURES) {
                        return {
                            ok: false,
                            error: `job.await: ${failures} consecutive status failures for job ${record.jobId}: answer does not match ${JOB_CONTRACT_SCHEMA}`,
                        };
                    }
                }
            }

            if (status !== null) {
                const now = this.clock.now();
                const next: ExternalJobRecord = {
                    ...record,
                    state: status.state,
                    progress: status.progress ?? null,
                    message: status.message === undefined ? record.message : this.bound(status.message),
                    lastPolledAt: new Date(now).toISOString(),
                    terminalAt: isTerminal(status.state) ? new Date(now).toISOString() : null,
                };
                record = next;
                if (isTerminal(status.state) || now - writtenAt >= RECORD_WRITE_THROTTLE_MS) {
                    await this.store.put(context.runId, record);
                    writtenAt = now;
                }
                if (status.state === 'succeeded' || status.state === 'failed') {
                    // D95 R6: a terminal outcome in worker mode gives the slot back, once.
                    const released = await this.releaseAdmission(record.admission, record.key);
                    if (released !== null) {
                        record = { ...record, admission: released };
                        await this.store.put(context.runId, record);
                    }
                    if (status.state === 'succeeded') return this.boundOutputs(opts, record, status.outputs ?? {});
                    const reason = status.error ?? status.message ?? 'no reason reported';
                    return { ok: false, error: `job.await: job ${record.jobId} failed: ${this.bound(reason)}` };
                }
            }

            const now = this.clock.now();
            if (deadlineAt !== null && now >= deadlineAt) {
                const released = await this.releaseAdmission(record.admission, record.key);
                const failed: ExternalJobRecord = {
                    ...record,
                    ...(released === null ? {} : { admission: released }),
                    state: 'failed',
                    message: this.bound(
                        `deadline exceeded: no terminal state within deadlineMs=${String(opts.deadlineMs)}`,
                    ),
                    terminalAt: new Date(now).toISOString(),
                };
                await this.store.put(context.runId, failed);
                return {
                    ok: false,
                    error: `job.await: job ${record.jobId} did not settle within deadlineMs=${String(opts.deadlineMs)}`,
                };
            }

            try {
                await this.clock.sleep(delay, context.signal);
            } catch {
                return { ok: false, error: `job.await: aborted while waiting for job ${record.jobId}` };
            }
            delay = Math.min(Math.round(delay * opts.backoff), opts.maxIntervalMs);
        }
    }

    /** Re-entry on a succeeded record: outputs are not persisted, so ask the downstream once more. */
    private async succeededFromRecord(
        opts: JobAwaitOptions,
        record: ExternalJobRecord,
        context: ActionRunContext,
    ): Promise<ActionResult> {
        const poll = await this.runCommand(opts.status, opts, context, record.key, record.jobId);
        if (typeof poll === 'string') return { ok: false, error: `job.await: ${poll}` };
        const answer = jobStatusResultSchema.safeParse(poll);
        if (!answer.success) {
            return {
                ok: false,
                error: `job.await: status answer does not match ${JOB_CONTRACT_SCHEMA}: ${answer.error.issues
                    .map((issue) => `${issue.path.join('.') || 'answer'} ${issue.message}`)
                    .join('; ')}`,
            };
        }
        if (answer.data.state !== 'succeeded') {
            return {
                ok: false,
                error: `job.await: recorded job ${record.jobId} reads succeeded but the downstream reports ${answer.data.state}`,
            };
        }
        return this.boundOutputs(opts, record, answer.data.outputs ?? {});
    }

    /** Map declared `outputs` onto `setVars`; a missing key fails rather than binding undefined. */
    private boundOutputs(
        opts: JobAwaitOptions,
        record: ExternalJobRecord,
        downstream: Record<string, string>,
    ): ActionResult {
        const setVars: Vars = {};
        for (const [runVar, outputKey] of Object.entries(opts.outputs)) {
            const value = downstream[outputKey];
            if (value === undefined) {
                return {
                    ok: false,
                    error: `job.await: job ${record.jobId} succeeded without output "${outputKey}" for var "${runVar}"`,
                };
            }
            setVars[runVar] = value;
        }
        return {
            ok: true,
            data: {
                jobId: record.jobId,
                key: record.key,
                attempt: record.attempt,
                provider: record.provider,
                state: record.state,
                outputs: setVars,
            },
            ...(Object.keys(setVars).length > 0 ? { setVars } : {}),
        };
    }

    /**
     * Admit this attempt against its declared resource (D95 R3/R4).
     *
     * Returns `null` when the action declared no `resource` (unchanged D93 behaviour), the held
     * admission on success, or an error string. Waiting writes an `admitting` record once so the
     * wait is observable, then retries with backoff until the deadline; a `null` deadline waits
     * indefinitely.
     */
    private async admit(
        opts: JobAwaitOptions,
        context: ActionRunContext,
        attempt: number,
        previous: ExternalJobRecord | null,
        key: string,
    ): Promise<ExternalJobRecord['admission'] | null | string> {
        if (opts.resource === null) return null;
        const resource = opts.resource;
        const max = this.resources[resource];
        if (max === undefined) {
            return `undeclared resource "${resource}": add it to \`externalJobs.resources\` in .spur/config.yaml before running this workflow`;
        }
        if (this.leases === undefined) {
            return `resource "${resource}" needs admission, but no lease DAO was wired at the composition root`;
        }
        const dao = await this.leases();
        const ttlMs = 2 * (opts.maxIntervalMs + opts.commandTimeoutMs);
        const deadlineAt = opts.deadlineMs === null ? null : this.clock.now() + opts.deadlineMs;

        let since: string | null = null;
        let delay = opts.intervalMs;
        let held = 0;
        for (;;) {
            const result = await dao.tryAcquire({ resource, max, holder: key, ttlMs, ownerRef: context.runId });
            if (result.admitted) {
                return {
                    resource,
                    state: 'held',
                    max,
                    acquiredAt: new Date(this.clock.now()).toISOString(),
                    ...(since === null ? {} : { since }),
                };
            }
            held = result.held;
            since ??= new Date(this.clock.now()).toISOString();
            // Write the waiting record once per stage: no job exists yet, so `jobId` is null.
            await this.store.put(context.runId, {
                ...(previous ?? {}),
                node: context.stateOrNodeId,
                id: opts.id,
                attempt,
                provider: opts.provider ?? previous?.provider ?? null,
                jobId: null,
                key,
                submittedAt: since,
                state: 'admitting',
                progress: null,
                message: null,
                lastPolledAt: null,
                terminalAt: null,
                cancel: opts.cancel === null ? null : { argv: opts.cancel },
                commandTimeoutMs: opts.commandTimeoutMs,
                admission: { resource, state: 'waiting', held, max, since },
            });
            if (deadlineAt !== null && this.clock.now() >= deadlineAt) {
                return `not admitted to "${resource}" within ${String(opts.deadlineMs)}ms (${held}/${max} held)`;
            }
            if (context.signal?.aborted === true) return `aborted while waiting for "${resource}"`;
            try {
                await this.clock.sleep(delay, context.signal);
            } catch {
                return `aborted while waiting for "${resource}"`;
            }
            delay = Math.min(Math.round(delay * opts.backoff), opts.maxIntervalMs);
        }
    }

    /**
     * Renew the held slot before a poll (D95 R5). A lost lease marks the record, warns once, and
     * re-attempts admission — it never leads to another submit.
     */
    private async renewAdmission(
        opts: JobAwaitOptions,
        context: ActionRunContext,
        record: ExternalJobRecord,
    ): Promise<ExternalJobRecord> {
        const admission = record.admission;
        if (opts.resource === null || admission === undefined || admission.state !== 'held') return record;
        if (this.leases === undefined) return record;
        const dao = await this.leases();
        const ttlMs = 2 * (opts.maxIntervalMs + opts.commandTimeoutMs);
        const renewed = await dao.renew(admission.resource, record.key, ttlMs);
        if (renewed) return record;

        const max = this.resources[admission.resource];
        const retry =
            max === undefined
                ? null
                : await dao.tryAcquire({
                      resource: admission.resource,
                      max,
                      holder: record.key,
                      ttlMs,
                      ownerRef: context.runId,
                  });
        const lost: ExternalJobRecord = {
            ...record,
            admission: {
                ...admission,
                ...(retry?.admitted === true
                    ? { state: 'held' as const, lost: false, acquiredAt: new Date(this.clock.now()).toISOString() }
                    : { lost: true }),
            },
        };
        await this.store.put(context.runId, lost);
        this.warn?.(
            `job.await: lost the "${admission.resource}" lease for job ${record.jobId ?? record.key} during a poll; ${retry?.admitted === true ? 're-acquired it' : 'the job keeps polling but holds no slot'}`,
        );
        return lost;
    }

    /**
     * Give the slot back (D95 R6) and return the admission to persist.
     *
     * A release failure is reported and never masks the job outcome: the lease expires on its own,
     * so the worst case is a delayed slot rather than a lost job.
     */
    private async releaseAdmission(
        admission: ExternalJobRecord['admission'] | null | undefined,
        holder: string,
    ): Promise<ExternalJobRecord['admission'] | null> {
        if (admission === undefined || admission === null) return null;
        if (admission.state === 'released' || this.leases === undefined) return admission;
        try {
            await (await this.leases()).release(admission.resource, holder);
            return { ...admission, state: 'released' };
        } catch (error) {
            this.warn?.(`job.await: could not release the "${admission.resource}" lease: ${(error as Error).message}`);
            return admission;
        }
    }

    /**
     * Run one downstream command. Returns the parsed JSON value, or an error string.
     * `{jobId}` is replaced per argv element — an exact token substitution, never a shell.
     */
    private async runCommand(
        argv: readonly string[],
        opts: JobAwaitOptions,
        context: ActionRunContext,
        key: string,
        jobId: string | null,
    ): Promise<unknown | string> {
        const resolved = argv.map((part) => (jobId === null ? part : part.replaceAll('{jobId}', jobId)));
        const command = resolved[0];
        if (command === undefined) return 'downstream command is empty';
        const result = await this.processExecutor.run({
            command,
            args: resolved.slice(1),
            ...(context.workdir === undefined ? {} : { cwd: context.workdir }),
            env: childProcessEnv({ SPUR_JOB_KEY: key }),
            ...(context.signal === undefined ? {} : { signal: context.signal }),
            timeout: opts.commandTimeoutMs,
        });
        if (result.exitCode !== 0) {
            const tail = this.bound(result.stderr.trim() === '' ? result.stdout.trim() : result.stderr.trim());
            // A null exit code means no exit status: the deadline owned by ts-runtime reaped it. Naming
            // the timeout is what an operator needs; `exited null` reads like a crash.
            const status =
                result.exitCode === null
                    ? `timed out after ${String(opts.commandTimeoutMs)}ms`
                    : `exited ${String(result.exitCode)}`;
            return `\`${command}\` ${status}${tail === '' ? '' : `: ${tail}`}`;
        }
        try {
            return JSON.parse(result.stdout) as unknown;
        } catch {
            return `\`${command}\` printed invalid JSON: ${this.bound(result.stdout.trim())}`;
        }
    }
}

/** True for the two states the downstream declared terminal. */
function isTerminal(state: ExternalJobRecord['state']): boolean {
    return state === 'succeeded' || state === 'failed';
}

/** Idempotency key: `<runId>:<node>:<id>` plus `#<attempt>` from the second attempt on. */
function jobKey(runId: string, node: string, id: string, attempt: number): string {
    const base = `${runId}:${node}:${id}`;
    return attempt > 1 ? `${base}#${String(attempt)}` : base;
}

/** Validate a `job.await` node's options at execute time; a string return is the error. */
function parseOptions(options: Record<string, unknown>): JobAwaitOptions | string {
    const id = options.id === undefined ? 'job' : options.id;
    if (typeof id !== 'string' || id === '') return 'id must be a non-empty string';

    const provider = options.provider;
    if (provider !== undefined && typeof provider !== 'string') return 'provider must be a string';

    const resourceRaw = options.resource;
    if (resourceRaw !== undefined && (typeof resourceRaw !== 'string' || resourceRaw === '')) {
        return 'resource must be a non-empty string';
    }

    const submit = stringArgv(options.submit, 'submit');
    if (typeof submit === 'string') return submit;
    const status = stringArgv(options.status, 'status');
    if (typeof status === 'string') return status;
    if (!status.some((part) => part.includes('{jobId}'))) return 'status argv must contain a {jobId} token';
    const cancel = options.cancel === undefined ? null : stringArgv(options.cancel, 'cancel');
    if (typeof cancel === 'string') return cancel;
    if (cancel !== null && !cancel.some((part) => part.includes('{jobId}'))) {
        return 'cancel argv must contain a {jobId} token';
    }

    if (!('deadlineMs' in options)) return 'deadlineMs is required (use null for no deadline)';
    const deadlineRaw = options.deadlineMs;
    const deadlineMs = deadlineRaw === null ? null : numberOption(deadlineRaw, 'deadlineMs', 0);
    if (typeof deadlineMs === 'string') return deadlineMs;

    const intervalMs = numberOption(options.intervalMs ?? 5_000, 'intervalMs', 1);
    if (typeof intervalMs === 'string') return intervalMs;
    const backoff = numberOption(options.backoff ?? 1.5, 'backoff', 1);
    if (typeof backoff === 'string') return backoff;
    const maxIntervalMs = numberOption(options.maxIntervalMs ?? 60_000, 'maxIntervalMs', 1);
    if (typeof maxIntervalMs === 'string') return maxIntervalMs;
    const commandTimeoutMs = numberOption(options.commandTimeoutMs ?? 60_000, 'commandTimeoutMs', 1);
    if (typeof commandTimeoutMs === 'string') return commandTimeoutMs;

    const waitRaw = options.wait ?? 'worker';
    if (waitRaw !== 'worker' && waitRaw !== 'daemon') return "wait must be 'worker' or 'daemon'";

    const outputs: Record<string, string> = {};
    if (options.outputs !== undefined) {
        if (options.outputs === null || typeof options.outputs !== 'object' || Array.isArray(options.outputs)) {
            return 'outputs must be a map of run var → downstream output key';
        }
        for (const [runVar, outputKey] of Object.entries(options.outputs as Record<string, unknown>)) {
            if (typeof outputKey !== 'string' || outputKey === '') {
                return `outputs["${runVar}"] must be a non-empty string`;
            }
            outputs[runVar] = outputKey;
        }
    }

    return {
        id,
        provider: typeof provider === 'string' ? provider : null,
        submit,
        status,
        cancel,
        intervalMs,
        backoff,
        maxIntervalMs,
        deadlineMs,
        commandTimeoutMs,
        outputs,
        wait: waitRaw,
        resource: typeof resourceRaw === 'string' ? resourceRaw : null,
    };
}

/** Read an argv option; a string return is the error. */
function stringArgv(raw: unknown, name: string): string[] | string {
    if (!Array.isArray(raw) || raw.length === 0) return `${name} must be a non-empty argv array`;
    const argv: string[] = [];
    for (const part of raw) {
        if (typeof part !== 'string') return `${name} must be an array of strings`;
        argv.push(part);
    }
    return argv;
}

/** Read a numeric option with a floor; a string return is the error. */
function numberOption(raw: unknown, name: string, min: number): number | string {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min) {
        return `${name} must be a number >= ${String(min)}`;
    }
    return raw;
}
