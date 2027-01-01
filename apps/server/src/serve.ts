import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { TimeoutPolicyMs } from '@gobing-ai/spur-app';
import {
    type AgentQuotaUpdateConsumer,
    AgentService,
    acquireProjectServerOwner,
    assertProjectServerAvailable,
    assertSafeListenerExposure,
    bootstrapMachineLocalToken,
    buildSystemEventEnvelope,
    configuredSecretValues,
    createCanarySettlement,
    createSystemEventCatchAllSink,
    declaredBoardModules,
    dueResourcePreflightWaits,
    EvolutionService,
    EXTERNAL_JOB_POLL_JOB,
    enqueueResourcePreflightWake,
    externalJobLaunchWorkdir,
    externalJobResumeArgs,
    type FeatureActionJob,
    FleetService,
    HISTORY_REFRESH_JOB,
    handleExternalJobPoll,
    handleHistoryRefreshJob,
    handleResourcePreflightWake,
    handleSchedulerCustomJob,
    historyProducerExclusiveKeyFor,
    installSystemEventCatchAll,
    isSchedulerCustomActiveConflict,
    JobHandlerRegistry,
    JobWorkerService,
    listWatches,
    loadSectionMatrix,
    normalizeProjectPath,
    type OperationContext,
    OperationContextSchema,
    ProjectRegistry,
    prepareBoardModules,
    previousCronTime,
    QUOTA_WAIT_JOB,
    type QuotaWaitPayload,
    quotaWakeIsCurrent,
    RESOURCE_PREFLIGHT_WAKE_JOB,
    type ResourcePreflightWakePayload,
    resolveAgentRoles,
    resolveHistoryRefreshTimeoutMs,
    resolveKillGraceMs,
    resolvePlanningFolders,
    resolveRetentionQuotas,
    resolveSchedulerCustomTimeoutMs,
    resolveSchedulerJobTimeoutMs,
    runObservationRefresh,
    SCHEDULER_CUSTOM_JOB,
    StrategyRuntime,
    SYSTEM_EVENT_CATALOG,
    splitLaunchCommand,
    startAgentQuotaUpdateConsumer,
    systemEventProjectContext,
    type TaskActionJob,
    terminateJobChildren,
} from '@gobing-ai/spur-app';
import {
    buildConfigFromEnv,
    getEnvVars,
    IN_MEMORY_DATABASE_URL,
    isBoardModuleConfigError,
    isRetiredServerAuthConfigError,
    type SpurConfig,
    validateBoardModuleDeclarations,
} from '@gobing-ai/spur-config';
import {
    isEphemeralProjectPath,
    isLocalHost,
    loadSpurConfig,
    resolveConfigFile,
    resolveProjectGatewayUrl,
    resolveSchedulerJobEnabled,
} from '@gobing-ai/spur-config/loader';
import type { BoardHostRuntime, DesktopServerStartupErrorMessage } from '@gobing-ai/spur-contracts';
import {
    EvolutionProposalDao,
    EvolutionTrialDao,
    failOrphanedProcessingJobs,
    failStaleSchedulerCustomJob,
    findActiveSchedulerCustomJob,
    findLatestSchedulerCustomJobInWindow,
    ORPHAN_TERMINATED_LAST_ERROR,
    RunDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import type { ApplicationRuntime, ApplicationStopReason, SchedulerJobConfig } from '@gobing-ai/ts-infra/application';
import { runNodeApplication } from '@gobing-ai/ts-infra/application-node';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import {
    createInMemoryProcessRegistry,
    createNodeFileSystem,
    NodeProcessExecutor,
    type ProcessRegistry,
} from '@gobing-ai/ts-runtime';
import { createApp, serverBootstrapConfig } from './bootstrap';
import { createServerContext, type ServerContext, type ServerScheduler } from './context';
import { allowedHostnames, isAllowedHost, rejectHost } from './middleware/host-guard';
import { trimOrigins } from './middleware/pipeline';
import { isRelayedPayload } from './modules/events';
import { registerSystemEventTap } from './modules/events/system-event-tap';
import { type SchedulerScheduleRegistration, setRegisteredSchedules } from './modules/jobs/schedule-registry';
import { openUrl } from './open-url';

/** Built-in queue job kind for scheduled system_events retention pruning. */
export const SYSTEM_EVENTS_PRUNE_JOB = 'system-events-prune';

/** Distribution-root file holding the selected Board's runtime facts (task 0988 R2). */
const BOARD_RUNTIME_MANIFEST_FILE = 'board-runtime.json';

/**
 * Read the selected Board distribution's runtime facts (task 0988 R2), if one is installed.
 *
 * `null` when there is no distribution or it carries no manifest. A manifest that IS present
 * but unreadable is a real failure once the project declared contributions: the reserved
 * identity inventory and the renderer's contribution API version live there, so guessing
 * them would mount project modules beside an unknown renderer (R6).
 */
export async function readBoardHostRuntime(
    webDistPath: string | undefined,
    hasContributions: boolean,
): Promise<BoardHostRuntime | null> {
    if (!webDistPath) return null;
    const manifestPath = join(webDistPath, BOARD_RUNTIME_MANIFEST_FILE);
    try {
        const file = Bun.file(manifestPath);
        if (!(await file.exists())) return null;
        return (await file.json()) as BoardHostRuntime;
    } catch (error) {
        if (hasContributions) {
            throw new Error(`Selected Board distribution is unusable: ${manifestPath} — ${String(error)}`);
        }
        return null;
    }
}

/**
 * Filesystem probe for the module snapshot (R3/R5).
 *
 * Built on the ts-runtime `FileSystem` seam rather than `node:fs` (rule `no-direct-fs-io`),
 * so the probe is the same backend the rest of the server uses and CF stubs degrade to
 * `undefined` real paths instead of throwing.
 */
export function boardModuleProbe(fs: FileSystem) {
    return {
        isFile: async (path: string): Promise<boolean> => (await fs.stat(path))?.isFile() ?? false,
        isDirectory: async (path: string): Promise<boolean> => (await fs.stat(path))?.isDirectory() ?? false,
        realPath: (path: string): string | undefined => {
            try {
                return fs.realPath?.(path);
            } catch {
                return undefined;
            }
        },
    };
}

/** Built-in no-op queue job kind used as a scheduler/worker smoke path. */
export const SMOKE_JOB = 'smoke';

/** Built-in queue job kind for board-triggered task workflow actions. */
export const TASK_ACTION_JOB = 'task-action';

/** Built-in queue job kind for board-triggered feature workflow actions. */
export const FEATURE_ACTION_JOB = 'feature-action';

// Re-exported so server tests can exercise the refresh handler (task 0549 /
// feature E3) and the configured scheduler jobs (task 0734); the job kinds
// themselves are owned by the app services.
export { HISTORY_REFRESH_JOB, SCHEDULER_CUSTOM_JOB } from '@gobing-ai/spur-app';

const SYSTEM_EVENTS_PRUNE_CRON = '300000';
const SMOKE_CRON = '600000';
/**
 * Observation-refresh schedule (1134 R5): hourly. The job makes zero provider requests, so this
 * is a drain-and-expire cadence, not a health probe — it never spends the quota it protects.
 */
const OBSERVATION_REFRESH_CRON = '0 * * * *';
const OBSERVATION_REFRESH_JOB = 'observation-refresh';

/**
 * `~/.config/spur/agent-usage.json`, with `SPUR_AGENT_USAGE_SNAPSHOT` as the override. Mirrors
 * `defaultAgentUsageSnapshotPath` in the CLI layer, which cannot be imported here (apps do not
 * depend on each other) — keep the two in sync if the path moves.
 */
function defaultUsageSnapshotPath(env: Record<string, string | undefined>): string {
    const override = env.SPUR_AGENT_USAGE_SNAPSHOT;
    if (override !== undefined && override.length > 0) return override;
    return join(env.HOME ?? homedir(), '.config', 'spur', 'agent-usage.json');
}
/** Options for {@link startServer}. */
/**
 * Delay between the HTTP server accepting requests and the job worker (plus its
 * startup orphan sweep) running (Sep 2026 slowness fix: boot-time queue writes
 * serialized behind a long-running importer's SQLite write lock and stalled the
 * listen by the full busy-timeout). Tests pass 0.
 */
export const JOB_WORKER_START_DELAY_MS = 30_000;

/** Options accepted by {@link startServer} (see member docs for defaults). */
export interface StartServerOptions {
    port: number;
    host: string;
    openBrowser: boolean;
    /** SQLite URL used by the server context. Omitted keeps createServerContext's test/Worker default. */
    dbUrl?: string;
    webDistPath?: string | null;
    keepAlive?: boolean;
    /** PATH-independent Spur invocation for the isolated history-refresh child (task 0717). */
    spurInvocation?: string | readonly string[];
    /**
     * Resolved project root that scopes server config, filesystem/context, planning
     * folders, DB defaults, quota updates and project-scoped scheduled/child work
     * (task 0805 R2). The CLI resolves `serve --cwd` against the invocation directory
     * and passes the absolute result. Omitted → `process.cwd()` (previous behavior).
     */
    cwd?: string;
    /**
     * Delay (ms) before the job worker — and its startup orphan sweep — runs,
     * measured from the HTTP server accepting requests. Job work is never on
     * the boot path; tests pass 0.
     */
    jobWorkerStartDelayMs?: number;
    /** Optional callback invoked once the HTTP server is listening and ready to accept requests. */
    onListening?: (info: { port: number; host: string; url: string; boardUrl: string | null }) => void;
    /**
     * Embedded `$schema` documents for the config loader (1449 R1). The bundled CLI passes
     * `EMBEDDED_SPUR_SCHEMAS` so a compiled `spur self serve` never fails to resolve
     * `$schema: "@gobing-ai/spur/schemas/…"` and degrade to an env-only boot.
     */
    embeddedSchemas?: ReadonlyMap<string, string>;
}

/**
 * Injectable collaborators for {@link startServer}. Defaults wire the real
 * implementations; tests pass fakes here instead of `mock.module` (which is
 * process-global in Bun and leaks across test files — see serve.test.ts).
 */
export interface StartServerDeps {
    serverBootstrapConfig: typeof serverBootstrapConfig;
    runNodeApplication: typeof runNodeApplication;
    createApp: typeof createApp;
    createNodeFileSystem: (cwd: string) => FileSystem;
    createServerContext: typeof createServerContext;
    openUrl: typeof openUrl;
    resolveConfigFile: typeof resolveConfigFile;
    assertProjectServerAvailable: typeof assertProjectServerAvailable;
    acquireProjectServerOwner: typeof acquireProjectServerOwner;
}

/** Default collaborators wiring the real implementations. */
export const defaultDeps: StartServerDeps = {
    assertProjectServerAvailable,
    acquireProjectServerOwner,
    serverBootstrapConfig,
    runNodeApplication,
    createApp,
    createNodeFileSystem,
    createServerContext,
    openUrl,
    resolveConfigFile,
};

/**
 * True when a failed config load is about the FLEET declaration itself (0858 R4 keeps that fatal: a
 * retired `agent.team`, a bad `agent.fleet.strategy`, a leftover `fleet.json` must never serve as an
 * empty fleet). Every other config error is diagnosed and degraded instead (1449 R1).
 */
function isFleetConfigFailure(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /\bagent\.(fleet|team)\b|fleet\.json/.test(message);
}

/** Options for {@link registerSchedulerEntries} (task 0803 R4). */
export interface SchedulerTickOptions {
    /**
     * The R1-resolved scheduler.custom execution policy — base budget the
     * stale-processing sweep threshold builds on; `null` is explicit unlimited
     * (task 0813 R2). Defaults to the env-resolved value so standalone callers
     * agree with the daemon boot resolution.
     */
    timeoutMs?: TimeoutPolicyMs;
    /**
     * Task 0806 R3: environment for per-job budget resolution. Defaults to
     * `getEnvVars()` so a per-job override agrees between the handler deadline
     * and the tick's stale sweep without an explicit double-configuration.
     */
    env?: Record<string, string | undefined>;
}

/** Inputs for bounded scheduler catch-up after startup. */
export interface ReconcileSchedulerMisfiresOptions {
    ctx: Pick<ServerContext, 'getDb' | 'jobQueue' | 'eventBus'>;
    jobs: readonly SchedulerJobConfig[];
    configuredJobs: readonly { name: string; misfireWindowMs?: number | null | undefined }[];
    nowMs?: number;
    logger?: { warn: (message: string, data?: Record<string, unknown>) => void };
}

/** Catch-up jobs enqueued and job names skipped during startup reconciliation. */
export interface SchedulerMisfireReport {
    enqueued: Array<{ name: string; jobId: string; scheduledFor: number; delayMs: number }>;
    skipped: string[];
}

/**
 * Server-boot misfire catch-up (task 1616): `@gobing-ai/ts-infra`'s scheduler never
 * replays a cron occurrence that fell while `spur self serve` was down, so a daily
 * job that should have run at 05:00 after an overnight stop silently skips that day.
 *
 * For each cron job whose Spur-side config entry declares a `misfireWindowMs`, this looks
 * back (inclusive of the current minute) for the last scheduled occurrence inside that
 * window and enqueues ONE catch-up `scheduler.custom` job — unless a row for that name
 * already covers the occurrence (`pending`/`processing`/`completed`, or a `failed` row the
 * restart did not interrupt). The one exception is the startup orphan sweep's marker:
 * a run killed by the restart is retried once, a deterministic failure is not.
 *
 * Why the window comes from `configuredJobs` and not the runtime job: `ts-infra` strips
 * unknown properties from `appRt.config.scheduler.jobs`, so the Spur-side
 * `bootstrap.scheduler.jobs` entry is joined by name. `intervalMinutes` jobs are out of
 * scope by design. Every failure is isolated per job — boot must never fail here.
 */
export async function reconcileSchedulerMisfires(
    options: ReconcileSchedulerMisfiresOptions,
): Promise<SchedulerMisfireReport> {
    const { ctx, jobs, configuredJobs, logger } = options;
    const nowMs = options.nowMs ?? Date.now();
    const report: SchedulerMisfireReport = { enqueued: [], skipped: [] };
    const windows = new Map<string, number>();
    for (const configured of configuredJobs) {
        const window = configured.misfireWindowMs;
        if (typeof window === 'number' && Number.isFinite(window) && window > 0) {
            windows.set(configured.name.trim(), window);
        }
    }
    if (windows.size === 0) return report;
    const db = await ctx.getDb();
    const queue = await ctx.jobQueue();
    const events = ctx.eventBus();
    for (const job of jobs) {
        if (job.enabled === false || job.cron === undefined) continue;
        const misfireWindowMs = windows.get(job.name);
        if (misfireWindowMs === undefined) continue;
        try {
            const scheduledFor = previousCronTime(job.cron, nowMs, misfireWindowMs);
            if (scheduledFor === null) {
                report.skipped.push(job.name);
                continue;
            }
            const latest = await findLatestSchedulerCustomJobInWindow(db, job.name, scheduledFor);
            if (latest !== null) {
                const recoverable = latest.status === 'failed' && latest.lastError === ORPHAN_TERMINATED_LAST_ERROR;
                if (!recoverable) {
                    report.skipped.push(job.name);
                    continue;
                }
            }
            const exclusiveKey = historyProducerExclusiveKeyFor(job.command);
            const jobId = await queue.enqueue(
                SCHEDULER_CUSTOM_JOB,
                { name: job.name, command: job.command, ...(exclusiveKey !== undefined && { exclusiveKey }) },
                { maxRetries: 1 },
            );
            const delayMs = nowMs - scheduledFor;
            report.enqueued.push({ name: job.name, jobId, scheduledFor, delayMs });
            events.emit('scheduler.job.misfire', {
                name: job.name,
                scheduledFor,
                delayMs,
                misfireWindowMs,
                jobId,
            });
        } catch (error) {
            // Another daemon won the DB single-flight INSERT, or this job is unusable —
            // either way the tick's occurrence is covered and boot continues.
            if (!isSchedulerCustomActiveConflict(error)) {
                logger?.warn('Scheduler misfire catch-up skipped a job', { name: job.name, error: String(error) });
            }
            report.skipped.push(job.name);
        }
    }
    return report;
}

/** Register built-in scheduled queue entries for the Bun serve runtime.
 * Each scheduled action emits `scheduler.job.executed` to the server EventBus
 * so the System Events tab surfaces scheduler activity alongside queue events.
 * Built-in entries stamp a human-readable `action` label (registration-time)
 * into the payload so the tab shows what the job does, not just its kind.
 *
 * `jobs` (task 0734) are the validated `bootstrap.scheduler.jobs` definitions
 * resolved by the upstream runtime. Each configured job registers one entry
 * using its cron string or `intervalMinutes * 60_000`, enqueuing
 * `scheduler.custom` with payload `{ name, command }`. An absent/empty jobs
 * array leaves the built-in registrations unchanged.
 *
 * Task 0803 R3/R4: the tick enqueue carries `{ maxRetries: 1 }` so a failed
 * attempt goes terminal instead of re-pending and suppressing later ticks, and
 * a `processing` row older than the job's resolved execution-policy deadline
 * plus the kill grace is swept (failed in place, `swept: true` event) before a
 * fresh job is enqueued on the same tick. Task 0813 R2: an explicit unlimited
 * job policy (`none`) is never swept by age. */
export function registerSchedulerEntries(
    scheduler: ServerScheduler,
    ctx: ServerContext,
    jobs: readonly SchedulerJobConfig[] = [],
    options: SchedulerTickOptions = {},
): void {
    const env = options.env ?? getEnvVars();
    // 0813 R2: `!== undefined`, never `??` — explicit `null` is unlimited and
    // must survive; `??` would silently restore the env/default policy.
    const timeoutMs =
        options.timeoutMs !== undefined ? options.timeoutMs : resolveSchedulerCustomTimeoutMs(ctx.spurConfig ?? null);
    const registrations: SchedulerScheduleRegistration[] = [];
    const now = Date.now();

    const register = (
        cron: string,
        name: string,
        action: () => Promise<void>,
        actionLabel?: string,
        isEnabled?: () => Promise<boolean>,
    ): void => {
        scheduler.register(cron, async () => {
            if (isEnabled !== undefined && !(await isEnabled())) return;
            const startedAt = Date.now();
            let error: unknown;
            try {
                await action();
            } catch (err) {
                error = err;
                throw err;
            } finally {
                ctx.eventBus().emit('scheduler.job.executed', {
                    name,
                    ...(actionLabel !== undefined && { action: actionLabel }),
                    durationMs: Date.now() - startedAt,
                    ...(error !== undefined && { error: String(error) }),
                    severity: error !== undefined ? 'error' : 'info',
                });
            }
        });
    };
    register(
        SYSTEM_EVENTS_PRUNE_CRON,
        SYSTEM_EVENTS_PRUNE_JOB,
        async () => {
            const queue = await ctx.jobQueue();
            await queue.enqueue(SYSTEM_EVENTS_PRUNE_JOB, { source: 'scheduler' }, { maxRetries: 1 });
        },
        'prune system_events to retention quotas',
    );
    registrations.push({
        name: SYSTEM_EVENTS_PRUNE_JOB,
        schedule: SYSTEM_EVENTS_PRUNE_CRON,
        source: 'builtin',
        registeredAt: now,
    });

    register(
        SMOKE_CRON,
        SMOKE_JOB,
        async () => {
            const queue = await ctx.jobQueue();
            await queue.enqueue(SMOKE_JOB, { source: 'scheduler' }, { maxRetries: 1 });
        },
        'scheduler/worker pipeline heartbeat',
    );
    registrations.push({
        name: SMOKE_JOB,
        schedule: SMOKE_CRON,
        source: 'builtin',
        registeredAt: now,
    });

    // Configured declarative jobs (task 0734): one queue entry per job, using the
    // validated cron string or the interval form. A tick is a normal non-coalesced
    // enqueue of `scheduler.custom`; the queue's existing retry/attempt policy owns
    // command execution, and `queue.job.*` events report the attempt outcome.
    // A disabled job is registered too: its flag is re-read on every tick, so the Board toggle
    // (or a config edit) takes effect without a restart and in every daemon of this project.
    for (const job of jobs) {
        const schedule = job.cron ?? String(job.intervalMinutes * 60_000);
        // Task 0806 R3 / 0813 R1: the stale-row sweep threshold derives from this
        // job's resolved execution policy (global default or
        // `SPUR_SCHEDULER_TIMEOUT_<NAME>_MS`, `none` → unlimited) plus the kill
        // grace — the same policy the handler's native containment uses — so a row
        // is only swept after the handler's own kill deadline + escalation window
        // has demonstrably elapsed. An explicit unlimited job is never swept by
        // age: age-only sweeping is a recovery backstop for the finite deadline,
        // and restoring a default timer under `none` would silently defeat it.
        // (Native lease-based recovery stays deferred on the unreleased ts-infra
        // consumer/lease work, task 0812.)
        const jobPolicy = resolveSchedulerJobTimeoutMs(job.name, env, timeoutMs, job.timeoutMs);
        const sweepThresholdMs = jobPolicy === null ? null : jobPolicy + resolveKillGraceMs(ctx.spurConfig ?? null);
        register(
            schedule,
            `${SCHEDULER_CUSTOM_JOB}:${job.name}`,
            async () => {
                const queue = await ctx.jobQueue();
                // Task 0863: single-flight is the DATABASE's job — the enqueue IS the
                // check. Every `spur self serve` daemon sharing this project database runs its
                // own cron, so the previous read-then-insert guard
                // (findActiveSchedulerCustomJob then enqueue) let each daemon admit its own
                // row on the same occurrence (3-14 rows per tick, 2026-09-14/15). The
                // partial unique index on the job name makes the loser's INSERT fail; that
                // conflict is the expected "an active job already exists" outcome, not a
                // failure.
                // Task 0803 R3: one attempt per enqueue — the default 3-attempt policy
                // re-pends a failed row, and the active-row index counts `pending` as
                // active, so retries would suppress later ticks for the whole backoff
                // window. The next tick is the natural retry for an idempotent periodic
                // command.
                const enqueueFresh = (): Promise<string> =>
                    queue.enqueue(
                        SCHEDULER_CUSTOM_JOB,
                        {
                            name: job.name,
                            command: job.command,
                            // Task 0806 R6: history-producer commands join the shared
                            // in-process exclusion with the completion-triggered refresh.
                            ...(historyProducerExclusiveKeyFor(job.command) !== undefined && {
                                exclusiveKey: historyProducerExclusiveKeyFor(job.command),
                            }),
                        },
                        { maxRetries: 1 },
                    );
                try {
                    await enqueueFresh();
                    return;
                } catch (error) {
                    if (!isSchedulerCustomActiveConflict(error)) throw error;
                }
                // Lost the insert race: an active row exists. Task 0803 R4: a `processing`
                // row older than the job's resolved deadline + grace means the child was
                // killed but the row never resolved (kill-delivery failure, handler wedge).
                // Sweep it and enqueue a fresh job on this same tick — no daemon restart
                // needed. Younger processing rows, any pending row, and explicit-unlimited
                // jobs keep the skip.
                const db = await ctx.getDb();
                const active = await findActiveSchedulerCustomJob(db, job.name);
                const now = Date.now();
                const stale =
                    active !== undefined &&
                    sweepThresholdMs !== null &&
                    active.status === 'processing' &&
                    now - (active.processingAt ?? active.updatedAt) > sweepThresholdMs;
                if (active !== undefined && stale && sweepThresholdMs !== null) {
                    const reason = `age-sweep: processing exceeded ${sweepThresholdMs}ms`;
                    const swept = await failStaleSchedulerCustomJob(db, active.id, now, reason);
                    if (swept) {
                        ctx.eventBus().emit('scheduler.job.executed', {
                            name: `${SCHEDULER_CUSTOM_JOB}:${job.name}`,
                            durationMs: 0,
                            severity: 'info',
                            swept: true,
                            reason,
                        });
                        // A third daemon can win the fresh enqueue the sweep just made
                        // possible — the same expected single-flight outcome, not an
                        // error (task 0863: no error path for a duplicate).
                        try {
                            await enqueueFresh();
                        } catch (error) {
                            if (!isSchedulerCustomActiveConflict(error)) throw error;
                            ctx.eventBus().emit('scheduler.job.executed', {
                                name: `${SCHEDULER_CUSTOM_JOB}:${job.name}`,
                                durationMs: 0,
                                severity: 'info',
                                skipped: true,
                                reason: 'post-sweep enqueue lost to a concurrent tick',
                            });
                        }
                        return;
                    }
                }
                ctx.eventBus().emit('scheduler.job.executed', {
                    name: `${SCHEDULER_CUSTOM_JOB}:${job.name}`,
                    durationMs: 0,
                    severity: 'info',
                    skipped: true,
                    reason: `active job ${active?.id ?? 'unknown'} already exists`,
                });
            },
            undefined,
            () => resolveSchedulerJobEnabled(ctx.cwd, job.name, job.enabled !== false),
        );
        registrations.push({
            name: job.name,
            schedule,
            source: 'config',
            registeredAt: now,
            enabled: job.enabled !== false,
        });
    }

    // 1134 R5: observation refresh — drains pending availability updates, reports the usage
    // snapshot age, and expires quota/probe-owned disables past their TTL through the
    // ownership-scoped recovery path. Runs IN PROCESS (not via the job queue): it must issue
    // zero provider requests, holds no provider seam, and its work is bounded config/db I/O.
    register(
        OBSERVATION_REFRESH_CRON,
        OBSERVATION_REFRESH_JOB,
        async () => {
            // Warnings are bounded and ride the job's own event payload (no console output in an
            // app source): a classified rejection or a failed drain must stay visible without
            // becoming a second logging surface.
            const warnings: string[] = [];
            const outcome = await runObservationRefresh(
                {
                    getDb: () => ctx.getDb(),
                    projectRoot: ctx.cwd,
                    loadAgentConfig: async (root) => await loadSpurConfig(root).catch(() => null),
                    warn: (message) => {
                        if (warnings.length < 10) warnings.push(message);
                    },
                },
                { snapshotPath: defaultUsageSnapshotPath(env) },
            );
            ctx.eventBus().emit('scheduler.job.executed', {
                name: OBSERVATION_REFRESH_JOB,
                durationMs: 0,
                severity: 'info',
                summary: {
                    applied: outcome.status.applied,
                    expired: outcome.status.expired,
                    failed: outcome.status.failed,
                    snapshotAgeMs: outcome.status.snapshotAgeMs,
                    snapshotStale: outcome.status.snapshotStale,
                    providerRequests: outcome.status.providerRequests,
                    expiredExecutors: outcome.expiredExecutors,
                    ...(warnings.length > 0 ? { warnings } : {}),
                },
            });
        },
        'refresh executor availability observations (no provider calls)',
    );
    registrations.push({
        name: OBSERVATION_REFRESH_JOB,
        schedule: OBSERVATION_REFRESH_CRON,
        source: 'builtin',
        registeredAt: now,
    });

    setRegisteredSchedules(registrations);
}

/** Task 0806 R5: emit the started lifecycle anchor so queued→started→terminal
 * correlate in the normal observability ledger. Payload is bounded metadata:
 * job identity plus the configured name when the payload carries one. */
/**
 * Best-effort Canary Watch settlement for a serve `history.refresh` tick (feature I623 1495 R4).
 *
 * Settlement is a PULL: no completion event exists to subscribe to, so the refresh cadence is where
 * a promoted override's probation advances while `spur serve` is up. Everything is built lazily and
 * only when a watch is actually open, so a project that never promoted anything pays no query.
 * `evolution.*` rows go straight to the ledger — the serve path has no run bus here.
 */
export async function settleEvolutionCanaries(
    ctx: ServerContext,
    spurConfig: SpurConfig | null,
    env: Record<string, string | undefined>,
): Promise<void> {
    if (listWatches(ctx.cwd).length === 0) return;
    const db = await ctx.getDb();
    const evolution = new EvolutionService({
        proposals: new EvolutionProposalDao(db),
        trials: new EvolutionTrialDao(db),
    });
    const settle = createCanarySettlement({
        db,
        projectRoot: ctx.cwd,
        nowIso: new Date().toISOString(),
        cooldownHours: spurConfig?.evolution?.rsi.cooldownHours ?? 72,
        recordTrial: async (input) => {
            await evolution.recordTrial(input);
        },
        emit: async (event, payload) => {
            const entry = SYSTEM_EVENT_CATALOG.find((candidate) => candidate.name === event);
            if (entry === undefined) return;
            const envelope = buildSystemEventEnvelope(
                entry,
                { ...payload, severity: 'info' },
                systemEventProjectContext(ctx.cwd),
                configuredSecretValues(env),
                null,
            );
            await new SystemEventDao(db).insert({
                id: `evt_${crypto.randomUUID()}`,
                event_name: event,
                occurred_at: new Date().toISOString(),
                payload_json: JSON.stringify(envelope),
                run_id: null,
            });
        },
    });
    await settle();
}

async function emitQueueJobStarted(
    ctx: ServerContext,
    job: { id: string; type: string; payload: unknown },
): Promise<void> {
    let name: string | undefined;
    let candidate: unknown;
    if (typeof job.payload === 'string') {
        try {
            candidate = (JSON.parse(job.payload) as { name?: unknown } | null)?.name;
        } catch {
            // Unparsable payload: the anchor still carries job identity.
        }
    } else if (job.payload !== null && typeof job.payload === 'object') {
        candidate = (job.payload as { name?: unknown }).name;
    }
    if (typeof candidate === 'string') name = candidate;
    await ctx.eventBus().emit('queue.job.started', {
        jobId: job.id,
        type: job.type,
        // Correlation column: lets event queries filter by entity_id (R4/R5 join path).
        entityId: job.id,
        ...(name !== undefined && { name }),
        severity: 'info',
    });
}

interface EntityActionJobBase {
    action: string;
    command: string;
    channel?: string;
    skipDeps?: boolean;
    /** The operation call context (G85 1685); absent on jobs queued before the field existed. */
    context?: OperationContext;
}

function parseEntityActionPayload<K extends 'wbs' | 'featureId'>(
    payload: unknown,
    kindLabel: 'task-action' | 'feature-action',
    idKey: K,
): Record<K, string> & EntityActionJobBase {
    if (typeof payload !== 'object' || payload === null) {
        throw new Error(`Invalid ${kindLabel} payload: expected object`);
    }
    const candidate = payload as Record<string, unknown>;
    if (typeof candidate[idKey] !== 'string' || typeof candidate.action !== 'string') {
        throw new Error(`Invalid ${kindLabel} payload: missing ${idKey}/action`);
    }
    if (typeof candidate.command !== 'string' || candidate.command.trim() === '') {
        throw new Error(`Invalid ${kindLabel} payload: missing command`);
    }
    return {
        [idKey]: candidate[idKey],
        action: candidate.action,
        command: candidate.command,
        channel: typeof candidate.channel === 'string' ? candidate.channel : undefined,
        skipDeps: typeof candidate.skipDeps === 'boolean' ? candidate.skipDeps : undefined,
        ...parseActionContext(candidate.context, kindLabel),
    } as unknown as Record<K, string> & EntityActionJobBase;
}

/** Parse the optional action context; an old job without one is accepted, a malformed one refused. */
function parseActionContext(value: unknown, kindLabel: string): { context?: OperationContext } {
    if (value === undefined) return {};
    const parsed = OperationContextSchema.safeParse(value);
    if (!parsed.success) throw new Error(`Invalid ${kindLabel} payload: malformed context`);
    return { context: parsed.data };
}

async function runEntityActionJob(
    ctx: ServerContext,
    env: Record<string, string | undefined>,
    job: EntityActionJobBase & { entityId: string; entityLabel: 'Task' | 'Feature' },
    createAgentService: (options: ConstructorParameters<typeof AgentService>[0]) => {
        run: AgentService['run'];
    } = createTaskActionAgentService,
): Promise<void> {
    // Server-native jobs (task 0226 F2) use the canonical ctx.agentService()
    // accessor so the server EventBus is the same one the system-events tap
    // is subscribed to. Test/CF paths can still inject a custom `createAgentService`.
    const agentService =
        createAgentService === createTaskActionAgentService
            ? ctx.agentService()
            : createAgentService({
                  cwd: ctx.cwd,
                  env,
                  events: ctx.eventBus(),
                  output: { write: () => {}, error: () => {} },
              });
    const flags: Record<string, string | boolean> = {
        cwd: ctx.cwd,
        json: true,
        ...(job.channel !== undefined ? { agent: job.channel } : {}),
        ...(job.context !== undefined ? { operation: JSON.stringify(job.context) } : {}),
    };
    const exitCode = await agentService.run(job.command, flags);
    if (exitCode !== 0) {
        throw new Error(
            `${job.entityLabel} action ${job.action} for ${job.entityId} failed with exit code ${exitCode}`,
        );
    }
}

/** Parse and validate the queue payload for a board-triggered task workflow action. */
export function parseTaskActionJob(payload: unknown): TaskActionJob {
    return parseEntityActionPayload(payload, 'task-action', 'wbs');
}

/** Build the real AgentService facade used by queued task-action jobs. */
export function createTaskActionAgentService(options: ConstructorParameters<typeof AgentService>[0]): {
    run: AgentService['run'];
} {
    return new AgentService(options);
}

/**
 * Execute a validated task-action job by dispatching its mapped command to the
 * selected local agent.
 */
export async function runTaskActionJob(
    ctx: ServerContext,
    env: Record<string, string | undefined>,
    payload: unknown,
    createAgentService: (options: ConstructorParameters<typeof AgentService>[0]) => {
        run: AgentService['run'];
    } = createTaskActionAgentService,
) {
    const job = parseTaskActionJob(payload);
    await runEntityActionJob(ctx, env, { ...job, entityId: job.wbs, entityLabel: 'Task' }, createAgentService);
}

/**
 * Wrap the shared ledger DAO so every insert this process makes registers its id first
 * (task 1386 R1). The id lands in the set before the insert is awaited, so the relay can never
 * read a row whose owning id is still unrecorded.
 */
export function trackOwnInserts(dao: SystemEventDao, ownIds: Set<string>): SystemEventDao {
    const insert = dao.insert.bind(dao);
    dao.insert = async (input) => {
        ownIds.add(input.id);
        return insert(input);
    };
    return dao;
}

/** Parse and validate the queue payload for a board-triggered feature workflow action. */
export function parseFeatureActionJob(payload: unknown): FeatureActionJob {
    return parseEntityActionPayload(payload, 'feature-action', 'featureId');
}

/**
 * Execute a validated feature-action job by dispatching its mapped command to the
 * selected local agent.
 */
export async function runFeatureActionJob(
    ctx: ServerContext,
    env: Record<string, string | undefined>,
    payload: unknown,
    createAgentService: (options: ConstructorParameters<typeof AgentService>[0]) => {
        run: AgentService['run'];
    } = createTaskActionAgentService,
) {
    const job = parseFeatureActionJob(payload);
    await runEntityActionJob(ctx, env, { ...job, entityId: job.featureId, entityLabel: 'Feature' }, createAgentService);
}

/** Execute task action job payload. */
export async function handleTaskActionJob(
    ctx: ServerContext,
    env: Record<string, string | undefined>,
    payload: unknown,
): Promise<void> {
    await runTaskActionJob(ctx, env, payload);
}

/** Execute feature action job payload. */
export async function handleFeatureActionJob(
    ctx: ServerContext,
    env: Record<string, string | undefined>,
    payload: unknown,
): Promise<void> {
    await runFeatureActionJob(ctx, env, payload);
}

/**
 * Resolve the directory that holds the built Spur Board (Astro) static assets.
 *
 * Search order when no explicit path is configured:
 * 1. `<projectRoot>/dist/web` — monorepo / local `bun run build` output
 * 2. `import.meta.dir/web` — npm package layout (`web/` next to bundled `spur.js`)
 * 3. `dirname(process.execPath)/web` — standalone binary with sibling `web/`
 * 4. `dirname(process.execPath)/../web` — binary under `bin/` with `web/` as sibling of parent
 * 5. `import.meta.dir/../../../dist/web` — unbundled server source under `apps/server/src`
 *
 * When a configured path is set, only that path is tried (absolute, or relative to
 * `projectRoot`). The project-relative candidates use `projectRoot` (the serve --cwd
 * root) while the package-adjacent fallbacks stay tied to the installed package
 * location — the two are deliberately distinct (task 0805 R2).
 */
export async function resolveWebDistPath(
    configuredPath: string | null | undefined,
    projectRoot: string = process.cwd(),
): Promise<string | undefined> {
    const candidates =
        configuredPath && configuredPath.trim() !== ''
            ? [isAbsolute(configuredPath) ? configuredPath : join(projectRoot, configuredPath)]
            : [
                  join(projectRoot, 'dist/web'),
                  // npm global/local install: package ships `web/` next to spur.js
                  join(import.meta.dir, 'web'),
                  join(dirname(process.execPath), 'web'),
                  join(dirname(process.execPath), '../web'),
                  // monorepo: apps/server/src → ../../../dist/web
                  join(import.meta.dir, '../../../dist/web'),
              ];

    for (const candidate of candidates) {
        if (await Bun.file(join(candidate, 'index.html')).exists()) {
            return candidate;
        }
    }

    return undefined;
}

/**
 * Single entry point for the `spur self serve` launcher — shared by both the
 * standalone entry and the CLI `spur self serve` command.
 *
 * Builds the `ApplicationRuntime`, wires the Hono app through `createApp`,
 * starts `Bun.serve`, optionally opens the browser, and installs
 * SIGINT/SIGTERM graceful shutdown. With `--json` prints `{ port, url, pid }`.
 *
 * `deps` is injectable for testing; production callers pass only `options`.
 */
export async function startServer(options: StartServerOptions, deps: StartServerDeps = defaultDeps): Promise<void> {
    let cancellation: string | undefined;
    let bootComplete = false;
    let closeContextDb: (() => Promise<void>) | undefined;
    let cleanupStartedServices: (() => Promise<void>) | undefined;
    let killRemainingJobChildren: (() => void) | undefined;
    let detachSignals = (): void => {};
    let shutdownReady: ((reason: string) => Promise<void>) | undefined;
    const parentIpc = typeof process.send === 'function';
    const requestShutdown = (reason: string): void => {
        cancellation ??= reason;
        if (bootComplete && shutdownReady) void shutdownReady(cancellation);
    };
    const onDesktopShutdown = (message: unknown): void => {
        if (
            typeof message === 'object' &&
            message !== null &&
            'type' in message &&
            message.type === 'spur.desktop.shutdown'
        )
            requestShutdown('desktop-ipc');
    };
    const onDesktopDisconnect = (): void => requestShutdown('desktop-disconnect');
    const detachParent = (): void => {
        process.off('message', onDesktopShutdown);
        process.off('disconnect', onDesktopDisconnect);
    };
    if (parentIpc) {
        process.on('message', onDesktopShutdown);
        process.on('disconnect', onDesktopDisconnect);
        if (process.connected === false) requestShutdown('desktop-disconnect');
    }
    const cancelled = new Error('Desktop server startup cancelled');
    const checkCancellation = (): void => {
        if (cancellation) throw cancelled;
    };
    let owner: ReturnType<typeof acquireProjectServerOwner> | undefined;
    try {
        checkCancellation();
        const env = getEnvVars();
        // One coherent project root for every project-scoped surface (task 0805 R2):
        // config/bootstrap loading, filesystem/context creation, planning folders,
        // project asset lookup, DB defaults and scheduled/child work. The CLI resolves
        // `serve --cwd` against the invocation directory; embedding callers omit it and
        // keep the previous process.cwd() behavior.
        const projectRoot = options.cwd ?? process.cwd();
        try {
            owner = deps.acquireProjectServerOwner(projectRoot);
            await deps.assertProjectServerAvailable(projectRoot);
            checkCancellation();
        } catch (error) {
            if (process.connected) {
                const message: DesktopServerStartupErrorMessage = {
                    type: 'spur.desktop.startup-error',
                    message: error instanceof Error ? error.message : String(error),
                };
                process.send?.(message, () => {});
            }
            throw error;
        }
        // Hermeticity (task 0817 R1): the loader suppresses the project layer only for an
        // UNPINNED call (`cwd === undefined`) under SPUR_SKIP_PROJECT_CONFIG — the test
        // harness sets it so a suite never binds to this checkout's live `.spur/config.yaml`
        // through `process.cwd()`. Passing the resolved `projectRoot` here pins the layer and
        // silently defeats that contract (the fleet load below then materializes the
        // developer's own fleet), so the loader keeps receiving the raw `options.cwd`.
        // An explicit `serve --cwd` still wins; production behavior is unchanged.
        const configCwd = options.cwd;
        // Load the merged global+project config BEFORE boot so `bootstrap.options` (task 0902)
        // reaches serverBootstrapConfig. A load failure degrades to null (env-only), same
        // tolerance as the CLI root; the same value is reused for the server context below.
        //
        // Task 0989 R6 narrows that tolerance for one case: a project that EXPLICITLY declared
        // `bootstrap.modules` must not be silently degraded to "no modules" — that turns a config
        // typo into a board that quietly renders nothing. Every other load failure keeps the
        // env-only fallback, but 1449 R1 stops it being SILENT: the message rides into
        // `ServerBootConfig.configDiagnostic`, is logged at startup and shown on the Board.
        let configDiagnostic: string | undefined;
        let configError: unknown;
        const spurConfig = await loadSpurConfig(
            configCwd,
            options.embeddedSchemas === undefined ? undefined : { embeddedSchemas: options.embeddedSchemas },
        ).catch((error: unknown) => {
            if (isBoardModuleConfigError(error) || isRetiredServerAuthConfigError(error)) throw error;
            configError = error;
            configDiagnostic = error instanceof Error ? error.message : String(error);
            return null;
        });
        checkCancellation();
        const resolvedBootConfig = deps.serverBootstrapConfig(env, spurConfig);
        // Task 1656 R1: an external bind must never mount an unauthenticated or token-less exposed
        // MCP/A2A surface. Refused before the app composes or Bun.serve binds any listener.
        assertSafeListenerExposure({
            host: options.host,
            authTokenEnv: resolvedBootConfig.auth?.tokenEnv ?? null,
            surfaces: [
                {
                    surface: 'mcp',
                    enabled: resolvedBootConfig.mcp?.enabled === true,
                },
                {
                    surface: 'a2a',
                    enabled: resolvedBootConfig.a2a?.enabled === true,
                },
            ],
            env,
        });
        const bootConfig =
            configDiagnostic === undefined ? resolvedBootConfig : { ...resolvedBootConfig, configDiagnostic };
        const configFile = deps.resolveConfigFile(projectRoot);

        await deps.runNodeApplication({
            config: bootConfig,
            configLoader: configFile ? { configFile, bootstrapSection: 'bootstrap' } : undefined,
            async start(appRt: ApplicationRuntime) {
                checkCancellation();
                // The local API requires a bearer credential; create the machine-local token once
                // so a fresh machine's own loopback callers (e.g. `projects stop`) can authenticate.
                bootstrapMachineLocalToken(env, (message, detail) => appRt.logger.warn(message, detail));
                if (bootConfig.configDiagnostic !== undefined) {
                    appRt.logger.warn(
                        `project config could not be loaded — every protocol surface is reporting its env-only ` +
                            `default. Fix the file named below and restart: ${bootConfig.configDiagnostic}`,
                    );
                }
                const fs = deps.createNodeFileSystem(projectRoot);
                if (options.dbUrl && options.dbUrl !== IN_MEMORY_DATABASE_URL) {
                    await fs.ensureDir(dirname(options.dbUrl));
                }

                // The upstream runtime owns the sole scheduler lifecycle (task 0734 R4):
                // it constructs the adapter before this callback and its scheduler
                // plugin starts it after, so we only register entries against it. When
                // the scheduler is disabled, `appRt.scheduler` is undefined and there is
                // nothing to register.
                const scheduler = appRt.config.scheduler.enabled ? appRt.scheduler : undefined;
                // A failed config load cannot establish which custom jobs are enabled.
                const configuredJobs = spurConfig?.bootstrap?.scheduler?.jobs ?? [];
                const schedulerJobs = configError === undefined ? appRt.config.scheduler.jobs : [];

                const webDistPath = await resolveWebDistPath(options.webDistPath, projectRoot);
                if (!webDistPath) {
                    appRt.logger.warn(
                        'Board UI static assets not found — /board will return 404. ' +
                            'Reinstall a package that includes the web board, or set server.webDistPath ' +
                            'to a built dist/web directory (index.html).',
                    );
                }

                // ── Project Board modules (0989 R3/R4/R6) ──
                // Resolved ONCE, before the Hono app is composed and before Bun.serve: malformed
                // explicit declarations, a missing enabled asset, or a selected distribution that
                // cannot render them all fail startup instead of serving a half-broken board (AC1).
                // The snapshot is frozen for the process lifetime, so a declaration edit needs a
                // restart and never mutates a live route table (AC5).
                const boardDeclarations = declaredBoardModules(spurConfig);
                const boardHost = await readBoardHostRuntime(
                    webDistPath,
                    boardDeclarations.some((declaration) => declaration.enabled),
                );
                validateBoardModuleDeclarations(boardDeclarations, boardHost?.reservedModules ?? []);
                const boardModules = await prepareBoardModules({
                    projectRoot,
                    declarations: boardDeclarations,
                    host: boardHost,
                    probe: boardModuleProbe(fs),
                });

                // Load the merged global+project config ONCE (A5/ADR-082) and thread
                // it into the server context so Team/Workflow services + the history-
                // refresh job (J8 R2) never re-read the config per slice. Loaded above
                // so bootstrap.options reaches the boot config (task 0902).

                checkCancellation();
                const ctx: ServerContext = deps.createServerContext(appRt, {
                    cwd: projectRoot,
                    embeddedSchemas: options.embeddedSchemas,
                    fs,
                    dbUrl: options.dbUrl,
                    folders: await resolvePlanningFolders(fs),
                    sectionMatrix: await loadSectionMatrix(projectRoot),
                    webDistPath,
                    boardModules,
                    jobQueueEnabled: bootConfig.jobqueue.enabled,
                    scheduler,
                    bootConfig,
                    ...(typeof options.spurInvocation === 'object' ? { spurInvocation: options.spurInvocation } : {}),
                    ...(spurConfig ? { spurConfig } : {}),
                    listenerHost: options.host,
                });
                closeContextDb = ctx.closeDb?.bind(ctx);
                let jobWorker: JobWorkerService<unknown> | undefined;
                let jobProcessRegistry: ProcessRegistry | undefined;
                let jobWorkerStartTimer: ReturnType<typeof setTimeout> | undefined;
                let preflightReconcileTimer: ReturnType<typeof setInterval> | undefined;
                let quotaConsumer: AgentQuotaUpdateConsumer | undefined;
                let server: ReturnType<typeof Bun.serve> | undefined;
                const projectRegistry = new ProjectRegistry();
                const projectCwd = projectRoot;
                let registered = false;
                let servicesCleanup: Promise<void> | undefined;
                const drainServices = async (): Promise<void> => {
                    if (jobWorkerStartTimer) {
                        clearTimeout(jobWorkerStartTimer);
                        jobWorkerStartTimer = undefined;
                    }
                    if (preflightReconcileTimer) {
                        clearInterval(preflightReconcileTimer);
                        preflightReconcileTimer = undefined;
                    }
                    if (jobProcessRegistry) terminateJobChildren(jobProcessRegistry, 'SIGTERM');
                    try {
                        await quotaConsumer?.stop();
                    } catch (error) {
                        appRt.logger.warn('Agent quota update consumer shutdown error', { error: String(error) });
                    }
                    if (registered) {
                        try {
                            await projectRegistry.setPort(projectCwd, 0);
                        } catch (error) {
                            appRt.logger.warn('Failed to deregister project port in ProjectRegistry', {
                                error: String(error),
                            });
                        }
                    }
                    try {
                        await jobWorker?.stop();
                    } catch (error) {
                        appRt.logger.warn('Job worker shutdown error', { error: String(error) });
                    }
                    try {
                        await ctx.supervisor().stopAll();
                    } catch (error) {
                        appRt.logger.warn('Supervisor shutdown error', { error: String(error) });
                    }
                    server?.stop(true);
                };
                // The scheduler plugin starts after this callback resolves. Its
                // failure still owns every service created here; outer startup
                // cleanup must drain them exactly once before releasing ownership.
                const cleanupServices = (): Promise<void> => (servicesCleanup ??= drainServices());
                cleanupStartedServices = cleanupServices;
                killRemainingJobChildren = (): void => {
                    if (jobProcessRegistry) terminateJobChildren(jobProcessRegistry, 'SIGKILL');
                };
                const checkBootCancellation = async (): Promise<void> => {
                    if (cancellation) throw cancelled;
                };
                try {
                    await checkBootCancellation();

                    // 0799 R5: the ONE project-scoped quota-update consumer starts BEFORE
                    // autostart or any dispatch acceptance, so exhaustion/recovery
                    // events (including CLI work emitted while the server was offline)
                    // are subscribed before supervised agents can select executors.
                    // 0805 R3: startup awaits ONE bounded drain pass of the existing
                    // serialized drain BEFORE the server admits workflow/executor
                    // dispatch — a persisted disable (written by CLI work while the
                    // server was offline) is applied synchronously, so the first
                    // workflow launch reloading the config observes it without waiting
                    // for a poll tick. The consumer owns the exhaustion/recovery
                    // subscriptions and drains them serially; startup failure is logged
                    // and non-fatal so the server still serves (rows stay pending and
                    // retry on the next start).
                    try {
                        quotaConsumer = startAgentQuotaUpdateConsumer(ctx.eventBus(), {
                            getDb: () => ctx.getDb(),
                            projectRoot: ctx.cwd,
                            // Composition-root-owned loader call (ADR-082): serve.ts is
                            // an allowed root; the consumer gets the closed-over accessor.
                            loadAgentConfig: async () => {
                                try {
                                    return await loadSpurConfig(ctx.cwd);
                                } catch {
                                    return null;
                                }
                            },
                            warn: (message) => appRt.logger.warn(message),
                        });
                        // 0805 R3: one bounded startup drain pass. The consumer's bounded
                        // attempts own retry limits; failed/deferred rows stay visible and
                        // pending under the nonfatal startup policy — the server never
                        // claims disabled-executor exclusion when the disable apply failed.
                        // An empty queue resolves immediately (one pass, no startup retry).
                        try {
                            const summary = await quotaConsumer.drain();
                            if (summary.applied > 0 || summary.failed > 0 || summary.deferred > 0) {
                                appRt.logger.info('Agent quota update startup drain complete', { ...summary });
                            } else {
                                appRt.logger.debug('Agent quota update startup drain complete', { ...summary });
                            }
                        } catch (error) {
                            appRt.logger.warn('Agent quota update startup drain failed', { error: String(error) });
                        }
                        appRt.logger.debug('agent quota update consumer started');
                    } catch (error) {
                        appRt.logger.warn('agent quota update consumer failed to start', { error: String(error) });
                    }

                    // `agent.fleet` replaces `team up` and the retired `.spur/fleet.json`
                    // declaration, and it is the ONLY carrier of project fleet specs (G72 R2:
                    // nothing is materialized into `.spur/agents/`). Resolve after the quota drain
                    // so disabled executors are honored on the first launch; retain the fleet's
                    // ground-truth guard.
                    //
                    // 0858 R4: `agent.fleet.enabled` is the single fleet switch — absent or
                    // disabled means neither materialization nor autostart. The fleet's own ground
                    // truth (a retired `agent.team`, a global-layer `agent.fleet`, a leftover
                    // `.spur/fleet.json`, an invalid declaration) still fails the START inside
                    // `FleetService`, not silently serving an empty fleet.
                    //
                    // 1449 R1: the strict RE-LOAD that used to run here threw for EVERY config
                    // error, so the tolerant load above could never report one and the operator got
                    // a stack trace instead of a Board naming the broken key. The already-loaded
                    // value is reused; only a failure about the fleet declaration itself stays fatal
                    // (0858 R4), every other config error degrades to the recorded diagnostic.
                    await checkBootCancellation();
                    if (
                        spurConfig === null &&
                        configError !== undefined &&
                        (isFleetConfigFailure(configError) || isRetiredServerAuthConfigError(configError))
                    )
                        throw configError;
                    const fleetConfig = spurConfig;
                    await checkBootCancellation();
                    const fleetSection = fleetConfig?.agent?.fleet;
                    const fleetService = new FleetService({
                        fs,
                        output: {
                            write: (message) => ctx.logger.info(message),
                            error: (message) => ctx.logger.warn(message),
                        },
                        spurConfig: fleetConfig,
                        roles: resolveAgentRoles(fleetConfig?.agent),
                        openDb: () => ctx.getDb(),
                    });
                    if (fleetSection?.enabled === true) {
                        try {
                            await fleetService.assertLaunchGroundTruth(projectRoot);
                            await checkBootCancellation();
                            const specs = await fleetService.specs(projectRoot);
                            await checkBootCancellation();
                            // Operator decision (2026-09-14): every enabled member starts;
                            // `specs` already skipped disabled members, so the ids are exactly the
                            // autostart set — no second resolution. The specs are registered with
                            // the supervisor first because they are derived from config, not
                            // read from the config dir.
                            ctx.supervisor().registerAgentSpecs(specs);
                            await ctx.supervisor().startAutostart(specs.map((s) => s.id));
                            await checkBootCancellation();
                        } catch (error) {
                            await quotaConsumer?.stop();
                            throw error;
                        }
                    } else {
                        appRt.logger.info(
                            fleetSection === undefined
                                ? 'agent.fleet is not declared — the project fleet is neither materialized nor autostarted'
                                : 'agent.fleet.enabled is false — the project fleet is neither materialized nor autostarted',
                        );
                    }

                    // 0859 R2: the declared strategy reaches the runtime AFTER config load and fleet
                    // materialization, and only when the section exists — a project without
                    // `agent.fleet` must not have `project_strategy` written (R3). The reconcile is
                    // idempotent, so a restart with the same declaration neither bumps
                    // `strategy_version` nor emits `strategy.changed`. A failure fails the start
                    // rather than serving under a strategy the config did not declare.
                    if (fleetSection !== undefined) {
                        const strategyRuntime = new StrategyRuntime({
                            openDb: () => ctx.getDb(),
                            tasks: ctx.taskService(),
                            fleet: fleetService,
                            dependencyBlocked: async () => null,
                        });
                        try {
                            const changed = await strategyRuntime.reconcileStrategy(
                                normalizeProjectPath(projectRoot),
                                fleetSection.strategy,
                            );
                            appRt.logger.info(
                                changed
                                    ? `agent.fleet.strategy reconciled to ${fleetSection.strategy}`
                                    : `agent.fleet.strategy ${fleetSection.strategy} already active — nothing to reconcile`,
                            );
                        } catch (error) {
                            await quotaConsumer?.stop();
                            throw error;
                        }
                    }

                    // System-event persistence tap (task 0189 wave A / 0198). Best-effort:
                    // tap failures are isolated by registerSystemEventTap and never break
                    // other EventBus subscribers. Bun-only — the Workers path has no long-lived bus.
                    if (bootConfig.events.enabled) {
                        try {
                            const dao = trackOwnInserts(new SystemEventDao(await ctx.getDb()), ctx.ownLedgerIds());
                            registerSystemEventTap(ctx.eventBus(), dao, appRt.logger, {
                                diagnosticEnabled: bootConfig.events.diagnostic === true,
                                retention: bootConfig.events.retention,
                                secretValues: configuredSecretValues(env),
                                projectContext: ctx.systemEventProjectContext(),
                                // Task 1386 R3: a relayed row is already in the ledger.
                                skip: isRelayedPayload,
                            });
                            // Catalog-open ingestion (task 0794 R5): uncataloged names
                            // persist through the same DAO/quotas/secrets/project
                            // context; cataloged names stay tap-owned, so no duplicate
                            // row. Installed once per process (idempotent wrapper, Q4).
                            // Best-effort, lossy-on-shutdown (task 0802 R2 / D1): like
                            // the cataloged tap above, in-flight uncataloged persists are
                            // discarded when the server exits — there is no shutdown
                            // drain for either sink. Documented, not drained: a
                            // catch-all-only drain would not close the loss window and
                            // would add the asymmetry 0794 deliberately avoided. The CLI
                            // ledger path is the durable seam (it drains both).
                            installSystemEventCatchAll(
                                ctx.eventBus(),
                                createSystemEventCatchAllSink({
                                    dao,
                                    logger: appRt.logger,
                                    retention: bootConfig.events.retention,
                                    secretValues: configuredSecretValues(env),
                                    projectContext: ctx.systemEventProjectContext(),
                                    // Task 1386 R3: same rule on the catalog-open path.
                                    skip: isRelayedPayload,
                                }),
                            );
                            appRt.logger.debug('system_events tap registered', {
                                diagnostic: bootConfig.events.diagnostic === true,
                            });
                        } catch (error) {
                            appRt.logger.warn('system_events tap registration failed', { error: String(error) });
                        }
                    }

                    const app = deps.createApp(appRt, { fs, ctx });

                    // Task 0803 R1 / 0813 R1: the child execution deadline is resolved once at
                    // daemon boot and threads into both child-spawning queue handlers and the
                    // tick's stale-row sweep threshold, so env, kill deadline, and sweep agree
                    // on one policy.
                    const schedulerCustomTimeoutMs = resolveSchedulerCustomTimeoutMs(spurConfig);

                    // Sep 2026 slowness fix: job work is never on the boot path — this
                    // whole setup (orphan sweep + worker start, and every SQLite write
                    // they perform) only runs on the post-listen timer below.
                    const startJobQueueWorker = async (): Promise<void> => {
                        if (jobWorker !== undefined) return;
                        // One shared registry records every child this executor spawns;
                        // graceful shutdown SIGTERMs their process groups so no importer
                        // outlives the server (root cause of the recurring orphans).
                        jobProcessRegistry = createInMemoryProcessRegistry();
                        const registry = new JobHandlerRegistry();
                        // Scheduled per-prefix retention prune (task 0368 R2): every
                        // catalog prefix is pruned to its resolved quota on the cron.
                        // Quotas resolved once here; the job body is a thin DAO call.
                        const retentionQuotas = resolveRetentionQuotas(bootConfig.events.retention);
                        registry.register(SYSTEM_EVENTS_PRUNE_JOB, async () => {
                            const dao = await ctx.systemEventDao();
                            await dao.pruneQuotas(retentionQuotas);
                        });
                        registry.register(SMOKE_JOB, async () => {});
                        registry.register(TASK_ACTION_JOB, (payload) => handleTaskActionJob(ctx, env, payload));
                        registry.register(FEATURE_ACTION_JOB, (payload) => handleFeatureActionJob(ctx, env, payload));
                        // Completion-triggered history refresh (task 0549): enqueued (coalesced)
                        // by CLI trigger points; consumed here. Since 0717 the job body runs
                        // `history daily` in an isolated child process, so the server only
                        // awaits its exit — the child owns every `history.*` event.
                        const childExecutor = new NodeProcessExecutor({ registry: jobProcessRegistry });
                        registry.register(HISTORY_REFRESH_JOB, async (job) => {
                            await emitQueueJobStarted(ctx, job);
                            return handleHistoryRefreshJob(
                                {
                                    cwd: ctx.cwd,
                                    ...(options.dbUrl !== undefined ? { databaseUrl: options.dbUrl } : {}),
                                    // Omitted invocation fails loudly in splitLaunchCommand at run time.
                                    invocation: options.spurInvocation ?? '',
                                    executor: childExecutor,
                                    // Task 0806 R3: the refresh watchdog is decoupled from the
                                    // scheduler.custom default so its budget is tuned on its own
                                    // `bootstrap.options` key.
                                    timeoutMs: resolveHistoryRefreshTimeoutMs(spurConfig),
                                    // 1495 R4: cadence-only Canary Watch settlement after a successful
                                    // refresh. Best effort by contract: the handler swallows a failure and
                                    // the next refresh retries.
                                    onRefreshed: () => settleEvolutionCanaries(ctx, spurConfig, env),
                                },
                                job,
                            );
                        });
                        // Configured `bootstrap.scheduler.jobs` ticks (task 0734): the
                        // scheduler only enqueues; the command runs here, in a child, under
                        // the queue's existing attempt/retry policy.
                        // Daemon-waited external jobs (D94/ADR-155 R1): one short status call per
                        // attempt, self-re-arming with an exponential delay. The resume runs as a
                        // child `workflow continue --async`, so a long workflow tail never occupies a
                        // serve queue slot; the queue row always completes — a job outcome is data.
                        registry.register(EXTERNAL_JOB_POLL_JOB, async (job) => {
                            await emitQueueJobStarted(ctx, job);
                            const payload = job.payload as { runId?: unknown; key?: unknown; pollIndex?: unknown };
                            if (
                                typeof payload.runId !== 'string' ||
                                typeof payload.key !== 'string' ||
                                typeof payload.pollIndex !== 'number'
                            ) {
                                appRt.logger.warn(`${EXTERNAL_JOB_POLL_JOB}: malformed payload ignored`);
                                return;
                            }
                            const db = await ctx.getDb();
                            const row = await new RunDao(db).findById(payload.runId);
                            let runMetadata: unknown;
                            try {
                                runMetadata = JSON.parse(row?.metadataJson ?? '{}') as unknown;
                            } catch {
                                runMetadata = {};
                            }
                            const workdir = externalJobLaunchWorkdir(runMetadata, ctx.cwd);
                            // A configured argv form is already split; a string form is validated here.
                            const rawInvocation = options.spurInvocation ?? '';
                            const invocation =
                                typeof rawInvocation === 'string'
                                    ? splitLaunchCommand(rawInvocation, 'external job resume')
                                    : {
                                          command: rawInvocation[0] ?? '',
                                          leadingArgs: rawInvocation.slice(1),
                                      };
                            if ('error' in invocation) {
                                appRt.logger.warn(`${EXTERNAL_JOB_POLL_JOB}: ${invocation.error}`);
                                return;
                            }
                            await handleExternalJobPoll(
                                {
                                    getDb: () => ctx.getDb(),
                                    processExecutor: childExecutor,
                                    cwd: workdir,
                                    secretValues: configuredSecretValues(env),
                                    resume: async (runId) => {
                                        const child = await childExecutor.run({
                                            command: invocation.command,
                                            args: [...invocation.leadingArgs, ...externalJobResumeArgs(runId)],
                                            cwd: workdir,
                                        });
                                        // The record is already `succeeded`, so a refused child would strand the
                                        // run paused with nothing left to re-poll; fail the row where it shows.
                                        if (child.exitCode !== 0) {
                                            throw new Error(
                                                `external job resume for ${runId} exited ${String(child.exitCode)}: ${(child.stderr.trim() || child.stdout.trim()).slice(0, 2_000)}`,
                                            );
                                        }
                                    },
                                },
                                { runId: payload.runId, key: payload.key, pollIndex: payload.pollIndex },
                            );
                        });
                        // 1740 (feature B22): one delayed quota wake per paused agent.run wait.
                        // It resumes the same run only while that run is still paused on the
                        // recorded wait (an elapsed `until` compared to the wait record, so a
                        // stale wake after a manual continue is a harmless no-op).
                        registry.register(QUOTA_WAIT_JOB, async (job) => {
                            await emitQueueJobStarted(ctx, job);
                            const payload = job.payload as { runId?: unknown; state?: unknown; until?: unknown };
                            if (typeof payload.runId !== 'string' || typeof payload.state !== 'string') {
                                appRt.logger.warn(`${QUOTA_WAIT_JOB}: malformed payload ignored`);
                                return;
                            }
                            if (!(await quotaWakeIsCurrent(job.payload as QuotaWaitPayload, ctx.cwd))) {
                                appRt.logger.info(`${QUOTA_WAIT_JOB}: ${payload.runId} no longer waits; wake ignored`);
                                return;
                            }
                            const rawInvocation = options.spurInvocation ?? '';
                            const invocation =
                                typeof rawInvocation === 'string'
                                    ? splitLaunchCommand(rawInvocation, 'quota wait resume')
                                    : { command: rawInvocation[0] ?? '', leadingArgs: rawInvocation.slice(1) };
                            if ('error' in invocation) {
                                appRt.logger.warn(`${QUOTA_WAIT_JOB}: ${invocation.error}`);
                                return;
                            }
                            const child = await childExecutor.run({
                                command: invocation.command,
                                args: [...invocation.leadingArgs, 'workflow', 'continue', payload.runId, '--async'],
                                cwd: ctx.cwd,
                            });
                            if (child.exitCode !== 0) {
                                appRt.logger.warn(
                                    `${QUOTA_WAIT_JOB}: resume for ${payload.runId} exited ${String(child.exitCode)}: ${(child.stderr.trim() || child.stdout.trim()).slice(0, 2_000)}`,
                                );
                            }
                        });
                        // 1765: one delayed re-probe per resource-blocked stage. A wake that no
                        // longer matches the durable wait is ignored; the winner is decided by the
                        // engine ownership CAS inside the app resume service, which also re-checks
                        // the expected generation and owner before re-probing.
                        registry.register(RESOURCE_PREFLIGHT_WAKE_JOB, async (job) => {
                            await emitQueueJobStarted(ctx, job);
                            const payload = job.payload as Partial<ResourcePreflightWakePayload>;
                            if (
                                typeof payload.runId !== 'string' ||
                                typeof payload.state !== 'string' ||
                                typeof payload.generation !== 'number' ||
                                typeof payload.probeIndex !== 'number'
                            ) {
                                appRt.logger.warn(`${RESOURCE_PREFLIGHT_WAKE_JOB}: malformed payload ignored`);
                                return;
                            }
                            const outcome = await handleResourcePreflightWake(
                                {
                                    getDb: () => ctx.getDb(),
                                    resume: async (runId, expected) => {
                                        await ctx.workflowService().continuePaused(runId, {
                                            expectedPreflight: expected,
                                        });
                                    },
                                },
                                {
                                    runId: payload.runId,
                                    state: payload.state,
                                    generation: payload.generation,
                                    owner: typeof payload.owner === 'string' ? payload.owner : null,
                                    probeIndex: payload.probeIndex,
                                },
                            );
                            if (outcome.outcome !== 'resumed') {
                                appRt.logger.info(
                                    `${RESOURCE_PREFLIGHT_WAKE_JOB}: ${payload.runId} ${outcome.outcome}`,
                                    {
                                        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
                                    },
                                );
                            }
                        });
                        registry.register(SCHEDULER_CUSTOM_JOB, async (job) => {
                            await emitQueueJobStarted(ctx, job);
                            // Declared per-job policy (`bootstrap.scheduler.jobs[].timeoutMs`).
                            // The map is read once per attempt; a job name absent from this
                            // daemon's config falls through to env, then the global default.
                            const declaredTimeouts = new Map(
                                appRt.config.scheduler.jobs.map((entry) => [entry.name, entry.timeoutMs] as const),
                            );
                            return handleSchedulerCustomJob(
                                {
                                    cwd: ctx.cwd,
                                    ...(options.dbUrl !== undefined ? { databaseUrl: options.dbUrl } : {}),
                                    executor: childExecutor,
                                    // Task 0806 R3: per-job budget override via
                                    // `SPUR_SCHEDULER_TIMEOUT_<NAME>_MS`, falling back to the job's
                                    // declared `timeoutMs`, then the global daemon-boot default.
                                    resolveTimeoutMs: (name) =>
                                        resolveSchedulerJobTimeoutMs(
                                            name,
                                            env,
                                            schedulerCustomTimeoutMs,
                                            declaredTimeouts.get(name),
                                        ),
                                    // Task 0863: suppressed duplicate/exclusive/shutdown jobs complete with an audit row.
                                    onDuplicate: (name) =>
                                        ctx.eventBus().emit('scheduler.job.executed', {
                                            name: `${SCHEDULER_CUSTOM_JOB}:${name}`,
                                            durationMs: 0,
                                            severity: 'info',
                                            skipped: true,
                                            reason: `duplicate execution suppressed; ${name} is already running in this process`,
                                        }),
                                    onExclusiveCollision: (name, key, heldBy) =>
                                        ctx.eventBus().emit('scheduler.job.executed', {
                                            name: `${SCHEDULER_CUSTOM_JOB}:${name}`,
                                            durationMs: 0,
                                            severity: 'info',
                                            skipped: true,
                                            reason: `exclusive job suppressed; producer "${key}" is already running (${heldBy})`,
                                        }),
                                    onShutdownAbandon: (name) =>
                                        ctx.eventBus().emit('scheduler.job.executed', {
                                            name: `${SCHEDULER_CUSTOM_JOB}:${name}`,
                                            durationMs: 0,
                                            severity: 'info',
                                            skipped: true,
                                            reason: `abandoned by server shutdown; the next tick resumes ${name}`,
                                        }),
                                    // A child killed by this server's own shutdown teardown is not a
                                    // command verdict. `shuttingDown` flips at the top of `shutdown`
                                    // and is read here at settlement time.
                                    isShuttingDown: () => shuttingDown,
                                },
                                job,
                            );
                        });
                        // Startup sweep: fail orphaned `processing` jobs left by a prior server
                        // crash/restart. Without this, rows stuck in `processing` are never retried
                        // and hold conceptual locks on resources like the SQLite database.
                        // Task 0813 R2: explicit-unlimited scheduler jobs are exempt — their rows
                        // are legitimately in flight (no deadline), and failing a live unlimited
                        // row while its detached child keeps running would re-enqueue on the next
                        // tick and execute the job twice. Symmetric with the periodic sweep's
                        // `null`-policy exemption above.
                        const unlimitedJobNames = appRt.config.scheduler.jobs
                            .filter(
                                (job) =>
                                    resolveSchedulerJobTimeoutMs(
                                        job.name,
                                        env,
                                        schedulerCustomTimeoutMs,
                                        job.timeoutMs,
                                    ) === null,
                            )
                            .map((job) => job.name);
                        const orphanCount = await failOrphanedProcessingJobs(
                            await ctx.getDb(),
                            Date.now(),
                            unlimitedJobNames,
                        );
                        if (orphanCount > 0) {
                            appRt.logger.warn('Swept orphaned processing jobs at startup', {
                                count: orphanCount,
                            });
                        }
                        jobWorker = new JobWorkerService({
                            consumer: await ctx.queueConsumer(),
                            registry,
                        });
                        await jobWorker.start();
                        appRt.logger.info('Job worker started');
                        // Task 1616: after the orphan sweep and the worker start, catch up any
                        // cron occurrence a stopped server missed (bounded per-job, never throws).
                        if (scheduler !== undefined && !shuttingDown) {
                            await reconcileSchedulerMisfires({
                                ctx,
                                jobs: schedulerJobs,
                                configuredJobs,
                                logger: appRt.logger,
                            });
                        }
                        // 1765 R2/R3: close the persist/enqueue crash gap — re-arm every due
                        // capacity wait at startup and on a periodic tick. Never throws; a due wait
                        // whose wake already exists is a harmless duplicate (the handler ignores it).
                        const reconcilePreflight = async (): Promise<void> => {
                            try {
                                const db = await ctx.getDb();
                                for (const payload of await dueResourcePreflightWaits(db, Date.now())) {
                                    await enqueueResourcePreflightWake(db, payload, 0);
                                }
                            } catch (error) {
                                appRt.logger.warn('Resource preflight reconcile failed', { error: String(error) });
                            }
                        };
                        await reconcilePreflight();
                        preflightReconcileTimer = setInterval(() => void reconcilePreflight(), 30_000);
                        preflightReconcileTimer.unref?.();
                    };

                    if (scheduler) {
                        // Register built-in + configured entries before the upstream
                        // scheduler plugin auto-starts (registration order: user callback
                        // runs before scheduler start — verified in ts-infra application
                        // tests). Configured jobs use the resolved runtime definitions.
                        registerSchedulerEntries(scheduler, ctx, schedulerJobs, {
                            timeoutMs: schedulerCustomTimeoutMs,
                            env,
                        });
                        appRt.logger.info('Scheduler entries registered', {
                            jobs: schedulerJobs.filter((job) => job.enabled !== false).length,
                        });
                    }

                    // DNS-rebinding guard runs before any Hono middleware (csrf trusts the Host-derived origin).
                    const hostAllowlist = allowedHostnames(options.host, trimOrigins(env.SPUR_CORS_ORIGINS ?? ''));
                    await checkBootCancellation();
                    server = Bun.serve({
                        fetch: (req, srv) => {
                            if (!isAllowedHost(req, hostAllowlist)) return rejectHost();
                            // The listener outlives the drain so stop/start can still verify who owns the
                            // port, but a write must not reach a service that is already stopped.
                            if (servicesCleanup !== undefined && req.method !== 'GET' && req.method !== 'HEAD') {
                                return Response.json({ ok: false, error: 'Server is shutting down' }, { status: 503 });
                            }
                            return app.fetch(req, srv);
                        },
                        port: options.port,
                        hostname: options.host,
                        // Idle SSE streams (`/api/events/planning`, 15s keepalive) must not be cut by Bun's 10s default.
                        idleTimeout: 0,
                    });

                    const normalizedProjectCwd = normalizeProjectPath(projectCwd);
                    const findLocalProjectEntry = () =>
                        projectRegistry
                            .peek()
                            .projects.find(
                                (entry) =>
                                    isLocalHost(entry.host) &&
                                    normalizeProjectPath(entry.path) === normalizedProjectCwd,
                            );
                    const projectName = basename(projectCwd);
                    const hasExplicitProjectsFile = Boolean(env.SPUR_PROJECTS_FILE?.trim());
                    const skipEphemeralAutoRegister =
                        !hasExplicitProjectsFile &&
                        isEphemeralProjectPath(projectCwd, tmpdir()) &&
                        findLocalProjectEntry() === undefined;
                    if (skipEphemeralAutoRegister) {
                        appRt.logger.info('Skipping ProjectRegistry auto-registration for ephemeral directory', {
                            cwd: projectCwd,
                        });
                    } else {
                        try {
                            const existingProject = await projectRegistry.getByPath(projectCwd);
                            await projectRegistry.upsert({
                                path: projectCwd,
                                name: existingProject?.name ?? projectName,
                                port: server.port,
                            });
                            registered = true;
                        } catch (err) {
                            appRt.logger.warn('Failed to register project in ProjectRegistry', { error: String(err) });
                        }
                    }

                    // The listener is open: only now arm the job worker (and its startup
                    // orphan sweep). A long importer's write lock can delay the worker by
                    // the busy-timeout, but never the listen. unref: the timer must not
                    // hold the process alive on its own.
                    if (bootConfig.jobqueue.enabled) {
                        jobWorkerStartTimer = setTimeout(() => {
                            jobWorkerStartTimer = undefined;
                            void startJobQueueWorker().catch((error: unknown) => {
                                appRt.logger.error('Job worker startup failed', { error: String(error) });
                            });
                        }, options.jobWorkerStartDelayMs ?? JOB_WORKER_START_DELAY_MS);
                        jobWorkerStartTimer.unref?.();
                    }

                    // Named handlers so shutdown can detach them before process.exit —
                    // otherwise tests (and double-signals) keep firing into a dying process.
                    let shuttingDown = false;
                    const onSigInt = () => {
                        requestShutdown('SIGINT');
                    };
                    const onSigTerm = () => {
                        requestShutdown('SIGTERM');
                    };

                    const shutdown = async (signal: string) => {
                        if (shuttingDown) return;
                        shuttingDown = true;
                        detachSignals();
                        detachParent();
                        appRt.logger.info('Shutting down server', { signal });
                        await cleanupServices();
                        await appRt.stop('shutdown' as ApplicationStopReason);
                        await closeContextDb?.();
                        // Escalate only after handlers and both DB owners drain,
                        // while the project ownership claim is still retained.
                        killRemainingJobChildren?.();
                        owner?.release();
                        owner = undefined;
                        process.exit(0);
                    };

                    detachSignals = (): void => {
                        process.off('SIGINT', onSigInt);
                        process.off('SIGTERM', onSigTerm);
                    };
                    process.on('SIGINT', onSigInt);
                    process.on('SIGTERM', onSigTerm);
                    shutdownReady = shutdown;

                    const url = `http://${options.host}:${options.port}`;
                    const serverConfig = buildConfigFromEnv(env).server;
                    const registeredEntry = findLocalProjectEntry();
                    const boardUrl = webDistPath
                        ? registeredEntry === undefined
                            ? `${url}/board`
                            : resolveProjectGatewayUrl(
                                  registeredEntry,
                                  { host: serverConfig.host, port: serverConfig.gateway.port },
                                  '/board',
                              )
                        : null;

                    appRt.logger.info('Server started', {
                        port: options.port,
                        host: options.host,
                        board: boardUrl,
                    });

                    options.onListening?.({
                        port: options.port,
                        host: options.host,
                        url,
                        boardUrl,
                    });

                    if (options.openBrowser) {
                        // Only open the board when static assets resolved; otherwise the
                        // browser lands on a JSON 404 that looks like a broken install.
                        if (!cancellation) await deps.openUrl(boardUrl ?? `${url}/api/health`);
                    }
                } catch (error) {
                    // Partial callback startup owns these services; runtime plugin
                    // cleanup owns the DB and runs after this callback rejects.
                    await cleanupServices();
                    throw error;
                }
            },
        });

        bootComplete = true;
        if (cancellation && shutdownReady) {
            await shutdownReady(cancellation);
            return;
        }
        // Keep the process alive AFTER the user callback resolves. The callback must
        // return so the runtime's plugin chain can finish — the scheduler plugin
        // starts the adapter there (task 0734), and a never-resolving callback
        // starved it, leaving every registered cron entry dead (Sep 2 – Sep 6 2026).
        // Bun.serve alone does not hold the loop for the CLI `serve` command path.
        if (options.keepAlive !== false) {
            await new Promise<void>(() => {});
        }
    } catch (error) {
        detachParent();
        detachSignals();
        // runNodeApplication tears down its plugins before rejecting, including
        // failures after the user callback (for example scheduler startup). Drain
        // callback-owned services before closing the separately owned context DB.
        await cleanupStartedServices?.();
        await closeContextDb?.();
        // A graceful runtime-stop failure cannot prove the DB/plugin ring closed.
        if (!bootComplete) {
            killRemainingJobChildren?.();
            owner?.release();
        }
        if (error !== cancelled) throw error;
        if (parentIpc && process.connected) process.disconnect?.();
    }
}
