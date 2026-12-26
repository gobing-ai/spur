import type { SpurConfig } from '@gobing-ai/spur-config';
import type { Job } from '@gobing-ai/ts-infra';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import {
    type BoundedChildResult,
    CHILD_KILL_GRACE_MS,
    describeBoundedFailure,
    outputTail,
    runBoundedChild,
} from './bounded-child-run';
import { normalizeLegacyTimeoutMs, resolveTimeoutOption, type TimeoutPolicyMs } from './execution-policy';
import { acquireExclusiveJob, getExclusiveJobOwner, releaseExclusiveJob } from './job-exclusion-guard';

export type { BoundedChildResult };
// Re-exported so server wiring and tests resolve the containment policy from one module.
export { CHILD_KILL_GRACE_MS, describeBoundedFailure, runBoundedChild };

/**
 * Configured scheduler command execution (task 0734).
 *
 * `bootstrap.scheduler.jobs` entries are validated upstream by ts-infra and registered
 * in `spur self serve` as ordinary scheduler entries. A tick does not run anything itself —
 * it enqueues one `scheduler.custom` job carrying `{ name, command }` (R5), and this
 * handler is the queue-side consumer that actually spawns the command (R6).
 *
 * The command is trusted operator input from the project's own config file, so it is
 * handed to `/bin/sh -c` verbatim rather than tokenized. It is never logged: only the
 * job name and a bounded output tail reach queue events, so a command carrying a
 * credential does not leak into System Events.
 */

/** Queue job kind for a configured `bootstrap.scheduler.jobs` entry. */
export const SCHEDULER_CUSTOM_JOB = 'scheduler.custom';

/**
 * The partial unique index enforcing at-most-one ACTIVE `scheduler.custom` row per
 * job name in a project database (migration `0047_spur_cli_scheduler_custom_active_unique`,
 * task 0863). Named here because the tick must recognize its conflict as the
 * expected "an active job already exists" signal rather than an error.
 */
export const SCHEDULER_CUSTOM_ACTIVE_INDEX = 'queue_jobs_scheduler_custom_active_unique';

/**
 * True when `error` is the active-job constraint violation raised by
 * {@link SCHEDULER_CUSTOM_ACTIVE_INDEX}. This is the durable single-flight signal
 * (task 0863): a second `spur self serve` daemon ticking the same occurrence loses the
 * insert race and must treat the loss as a skipped tick, not a failure. The message
 * check is what identifies the index — SQLite reports `UNIQUE constraint failed:
 * index '<name>'` — and the code check keeps an unrelated constraint error from
 * being mistaken for a single-flight outcome when the driver supplies one.
 */
export function isSchedulerCustomActiveConflict(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof message !== 'string' || !message.includes(SCHEDULER_CUSTOM_ACTIVE_INDEX)) return false;
    return code === undefined || String(code).startsWith('SQLITE_CONSTRAINT');
}

/** Payload of a `scheduler.custom` queue job. */
export interface SchedulerCustomJobPayload {
    /** Configured job name — the only command-identifying value safe to report. */
    name: string;
    /** Shell command line, run through `/bin/sh -c`. Never logged. */
    command: string;
    /**
     * Cross-kind exclusion key (task 0806 R6): when a configured command touches a
     * shared producer (e.g. `history daily`/`history import`), the enqueue side
     * stamps `history-daily` so the handler cannot overlap the completion-triggered
     * `history.refresh` importer. Advisory, same-process; validated strictly.
     */
    exclusiveKey?: string;
}

/** Collaborators for {@link handleSchedulerCustomJob}. */
export interface SchedulerCustomJobDeps {
    /** Project root; the command's working directory. */
    cwd: string;
    /** Process seam — one shared `NodeProcessExecutor` in the server. */
    executor: ProcessExecutor;
    /**
     * Per-command execution policy: a finite deadline, or `null` for explicit
     * unlimited (task 0813 R2 — no hidden ten-minute timer is restored).
     * Defaults to {@link SCHEDULER_CUSTOM_TIMEOUT_MS}.
     */
    timeoutMs?: TimeoutPolicyMs;
    /**
     * Per-job policy resolver (task 0806 R3): receives the configured job name and
     * returns the effective deadline or explicit unlimited. The server wires
     * {@link resolveSchedulerJobTimeoutMs} over the boot environment; omitted → every
     * job gets `timeoutMs`.
     */
    resolveTimeoutMs?: (name: string) => TimeoutPolicyMs;
    /** SIGTERM→SIGKILL escalation grace; defaults to {@link CHILD_KILL_GRACE_MS}. */
    killGraceMs?: number;
    /**
     * Audit seam for an attempt abandoned by a server shutdown (Sep 2026): the row is
     * completed, so this is the only evidence that the command did not finish and the
     * next tick owns the work. Omitted → no audit hook (tests, non-server consumers).
     */
    onShutdownAbandon?: (name: string) => void;
    /**
     * Shutdown probe. When it reports `true` and the child died from a signal (no exit
     * code), the attempt was ended by `spur self serve` tearing down its children rather
     * than by anything the command did, so it is completed as abandoned instead of
     * failing. `spur self serve` wires the shutdown latch it sets before terminating job
     * children; omitted → every signal death is a failure, as before.
     */
    isShuttingDown?: () => boolean;
    /**
     * Audit seam for a suppressed same-name duplicate (task 0863). The attempt is
     * completed by the caller, so this is the only observable evidence that a
     * claimed row was folded into an already-running sibling instead of executed.
     * Omitted → no audit hook (tests, non-server consumers).
     */
    onDuplicate?: (name: string) => void;
    /** Database connection URL forwarded to child env when configured. */
    databaseUrl?: string;
    /**
     * Audit seam for a suppressed exclusive-job collision. When provided and the
     * requested exclusive key is held by another active job, the attempt is
     * completed cleanly rather than throwing/failing.
     */
    onExclusiveCollision?: (name: string, key: string, heldBy: string) => void;
}

/**
 * Ten minutes (task 0803 R1) — ~6× the observed healthy `history daily` runtime (83–110s), and
 * comfortably under the server queue's two-hour visibility timeout, so a hung command fails its
 * own attempt instead of being re-delivered while still running. A wedged child is killed at the
 * deadline (SIGTERM, then SIGKILL after the executor's grace) instead of pinning the shared
 * SQLite write lock for an hour.
 */
export const SCHEDULER_CUSTOM_TIMEOUT_MS = 600_000;

/**
 * Resolve the scheduler.custom child execution policy from
 * `bootstrap.options.schedulerCustomTimeoutMs` (task 0803 R1; env origin replaced
 * in task 0902 wave 2; `none` → explicit unlimited since task 0813 R2). Accepted:
 * a positive integer number of milliseconds, or `'none'`. Absent falls back to
 * {@link SCHEDULER_CUSTOM_TIMEOUT_MS}; a malformed value throws. Resolved once at
 * daemon boot.
 */
export function resolveSchedulerCustomTimeoutMs(
    spurConfig: Pick<SpurConfig, 'bootstrap'> | null | undefined,
): TimeoutPolicyMs {
    return resolveTimeoutOption(spurConfig, 'schedulerCustomTimeoutMs', SCHEDULER_CUSTOM_TIMEOUT_MS);
}

/**
 * Env var name for a per-job scheduler.custom budget (task 0806 R3):
 * `SPUR_SCHEDULER_TIMEOUT_<JOB_NAME_SNAKE>_MS`, e.g. `history-daily-report` →
 * `SPUR_SCHEDULER_TIMEOUT_HISTORY_DAILY_REPORT_MS`. The GLOBAL
 * `SPUR_SCHEDULER_CUSTOM_TIMEOUT_MS` stays the default for every other configured
 * job (including the 15-minute `history-refresh` entry, which must keep its short
 * watchdog); only a named long chain gets a larger validated total. Reconciling at
 * the existing env-override ownership — not by raising the global constant — is the
 * task 0806 R3 ruling.
 */
export function schedulerJobTimeoutEnvName(name: string): string {
    const snake = name
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/([^A-Za-z0-9]+)/g, '_')
        .toUpperCase()
        .replace(/^_+|_+$/g, '');
    return `SPUR_SCHEDULER_TIMEOUT_${snake}_MS`;
}

/**
 * Resolve the effective policy for one configured job (task 0806 R3): the per-job
 * override when present and valid, else the global default. `none` maps to explicit
 * unlimited (task 0813 R2); invalid values fall back rather than disabling the
 * deadline, mirroring {@link resolveSchedulerCustomTimeoutMs}.
 */
export function resolveSchedulerJobTimeoutMs(
    name: string,
    env: Record<string, string | undefined>,
    fallbackMs: TimeoutPolicyMs,
    declaredMs?: number | null,
): TimeoutPolicyMs {
    const override = env[schedulerJobTimeoutEnvName(name)];
    if (override !== undefined) return normalizeLegacyTimeoutMs(override, fallbackMs);
    // Declared policy (`bootstrap.scheduler.jobs[].timeoutMs`): `null` is explicit
    // unlimited and must survive, so absence is tested against `undefined`, not
    // falsiness. Without this layer the field bounded only the tick, while the
    // child kept the global default — a 1h job declared in config died at 10 min.
    if (declaredMs !== undefined) return declaredMs;
    return fallbackMs;
}

/** Output cap. Buffered, so an unbounded-output command cannot exhaust server memory. */
const SCHEDULER_CUSTOM_MAX_OUTPUT = 1_000_000;

/**
 * Strict validation at the queue boundary. A drifted or malformed payload must fail the
 * attempt loudly — never fall back to running a defaulted or partially-decoded command.
 */
export function validateSchedulerCustomJobPayload(raw: unknown): SchedulerCustomJobPayload {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error('scheduler.custom payload must be a JSON object');
    }
    const { name, command, exclusiveKey } = raw as Record<string, unknown>;
    if (typeof name !== 'string' || name.trim() === '') {
        throw new Error('scheduler.custom payload name must be a non-empty string');
    }
    if (typeof command !== 'string' || command.trim() === '') {
        // Deliberately does not echo the value — an invalid command is still operator input.
        throw new Error(`scheduler.custom payload for "${name}" must carry a non-empty command string`);
    }
    if (exclusiveKey !== undefined && (typeof exclusiveKey !== 'string' || exclusiveKey.trim() === '')) {
        throw new Error(`scheduler.custom payload for "${name}" carries an invalid exclusiveKey`);
    }
    return {
        name,
        command,
        ...(exclusiveKey !== undefined ? { exclusiveKey } : {}),
    };
}

/**
 * In-process concurrency guard: prevents two queue workers from executing the same
 * scheduler job name concurrently. Without this, duplicate queue rows (which the
 * single-flight enqueue guard now prevents, but may exist from prior runs) would
 * spawn parallel child processes competing for the SQLite write lock.
 */
const activeJobs = new Set<string>();

/**
 * Shutdown abandonment (Sep 2026). `spur self serve` deliberately SIGTERMs every live job
 * child so no importer outlives the server; without {@link
 * SchedulerCustomJobDeps.isShuttingDown} the handler would report that deliberate kill
 * as a failed attempt and emit an error-severity `queue.job.failed` — every restart
 * landing inside a history refresh produced one such false alert (2 in a single day),
 * burying real failures in the same stream. Configured periodic commands are
 * checkpoint-idempotent, so the attempt is abandoned rather than failed and the next
 * tick resumes it.
 */

/** The line of a failed job's output that names the cause: a workflow verdict, else the first error line. */
function failureCause(output: string): string {
    const lines = Bun.stripANSI(output)
        .split('\n')
        .map((line) => line.trim());
    const cause =
        lines.findLast((line) => line.startsWith('workflow failed:')) ??
        lines.find((line) => /^(?:error|\w*Error):\s/.test(line)) ??
        '';
    return cause.length > 400 ? `${cause.slice(0, 400)}…` : cause;
}

/**
 * Run one configured scheduler command. Exit code is the entire success verdict: a spawn
 * failure, timeout, signal, or non-zero exit throws so the queue records a failed attempt
 * and applies its existing retry policy. Success returns silently — no output is emitted.
 *
 * Containment is native (task 0813 R1): the executor's finite `timeout` owns
 * process-group containment — SIGTERM at the deadline, group SIGKILL after the
 * termination grace — while {@link runBoundedChild} preserves deadline vs.
 * measured elapsed vs. termination reason in the failure message (R5).
 */
export async function handleSchedulerCustomJob(deps: SchedulerCustomJobDeps, job: Job<unknown>): Promise<void> {
    const payload = validateSchedulerCustomJobPayload(job.payload);
    if (activeJobs.has(payload.name)) {
        // Task 0863: the sibling attempt is doing THIS row's work, so the row is
        // completed rather than failed. Throwing here raised an error-severity
        // `queue.job.failed` for a non-error (402 rows between 2026-09-08 and 09-15)
        // and buried real failures in the same alert stream. Durable single-flight
        // moved to the queue_jobs unique index, so this is a defensive net for rows
        // enqueued before the constraint existed — never silent, always audited.
        deps.onDuplicate?.(payload.name);
        return;
    }
    const exclusiveKey = payload.exclusiveKey;
    if (exclusiveKey !== undefined) {
        const holder = getExclusiveJobOwner(exclusiveKey);
        if (holder !== undefined && deps.onExclusiveCollision) {
            deps.onExclusiveCollision(payload.name, exclusiveKey, holder);
            return;
        }
        acquireExclusiveJob(exclusiveKey, `scheduler job "${payload.name}"`);
    }
    activeJobs.add(payload.name);
    // Task 0813 R2: ABSENT (undefined) falls through the chain; EXPLICIT UNLIMITED
    // (null) must survive it — `??` would silently restore the ten-minute default
    // timer the operator turned off.
    const resolvedPerJob = deps.resolveTimeoutMs?.(payload.name);
    const timeoutMs: TimeoutPolicyMs =
        resolvedPerJob !== undefined
            ? resolvedPerJob
            : deps.timeoutMs !== undefined
              ? deps.timeoutMs
              : SCHEDULER_CUSTOM_TIMEOUT_MS;
    try {
        const outcome = await runBoundedChild(deps.executor, {
            command: '/bin/sh',
            args: ['-c', payload.command],
            cwd: deps.cwd,
            timeoutMs,
            ...(deps.killGraceMs !== undefined ? { killGraceMs: deps.killGraceMs } : {}),
            ...(deps.databaseUrl !== undefined ? { env: { DATABASE_URL: deps.databaseUrl } } : {}),
            maxOutput: SCHEDULER_CUSTOM_MAX_OUTPUT,
        });
        const { result } = outcome;
        // stderr leads; stdout detail is appended too. The history importer prints its
        // per-source verdict (degraded/failed reasons) on stdout while scope lines go
        // to stderr, so either stream alone can miss the actionable failure detail.
        // 1724 R3: a 400-character tail can hold only import progress or stack frames, so the line
        // that names the cause leads.
        const cause = failureCause(`${result.stdout}\n${result.stderr}`);
        const tails = [outputTail(result.stderr), outputTail(result.stdout)].filter((part) => part !== cause);
        const detail = [cause, ...tails].filter((part) => part !== '').join(' | ');
        if (outcome.timedOut) {
            throw new Error(
                describeBoundedFailure({ subject: `scheduler job "${payload.name}"`, outcome, outputTail: detail }),
            );
        }
        if (result.exitCode === null) {
            if (deps.isShuttingDown?.() === true) {
                // Deliberate shutdown kill, not a command verdict: complete the attempt
                // and let the next tick resume. Audited, never silent.
                deps.onShutdownAbandon?.(payload.name);
                return;
            }
            const signalDetail = result.signal === undefined ? '' : ` (${result.signal})`;
            throw new Error(
                `scheduler job "${payload.name}" terminated before a normal exit${signalDetail} ` +
                    `after ${Math.round(outcome.elapsedMs)}ms${detail && `: ${detail}`}`,
            );
        }
        if (result.exitCode !== 0) {
            throw new Error(`scheduler job "${payload.name}" exited ${result.exitCode}${detail && `: ${detail}`}`);
        }
    } finally {
        activeJobs.delete(payload.name);
        if (exclusiveKey !== undefined) releaseExclusiveJob(exclusiveKey, `scheduler job "${payload.name}"`);
    }
}
