import { dirname, join, resolve } from 'node:path';
import type {
    AgentService,
    FeatureService,
    FleetService,
    HistoryBoardService,
    InboxService,
    PlanningEvent as PlanningEventType,
    PlanningFolders,
    PreparedBoardModules,
    ProcessInventoryService,
    RuleService,
    RunStoreService,
    SectionMatrix,
    SupervisorService,
    TaskService,
    TokenLedgerService,
    WorkflowAppService,
} from '@gobing-ai/spur-app';
import {
    AgentService as AgentServiceImpl,
    BusPlanningEventEmitter,
    bridgeEventBus,
    configuredSecretValues,
    createFeatureReceiptRunPort,
    createPsProcessInspector,
    createTaskClaimService,
    type EventEmitter,
    enqueueHistoryRefresh,
    executorRescue,
    FeatureCheckService,
    FeatureService as FeatureServiceImpl,
    FleetService as FleetServiceImpl,
    GuardDeniedError,
    type GuardedFeatureTransitionInput,
    type GuardedTransitionResult,
    hitlConfirmDefault,
    InboxService as InboxServiceImpl,
    LiveHistoryBoardService,
    systemEventProjectContext as makeSystemEventProjectContext,
    type OperationContext,
    PlanningDocumentService,
    type PlanningEventMap,
    PlanningReadinessService,
    PlanningWriteService as PlanningWriteServiceImpl,
    ProcessInventoryService as ProcessInventoryServiceImpl,
    RuleService as RuleServiceImpl,
    RunStoreService as RunStoreServiceImpl,
    reconcileExistingLifecycleRow,
    resolveAgentRoles,
    resolveOperationContext,
    SupervisorService as SupervisorServiceImpl,
    type SystemEventProjectContext,
    TASK_LIFECYCLE_PROFILE,
    TaskCheckService,
    type TaskClaimService,
    TaskLocator,
    TaskService as TaskServiceImpl,
    type TaskTransitionOperationInput,
    TokenLedgerService as TokenLedgerServiceImpl,
    type TransitionCheckGate,
    transitionFeatureOperation,
    transitionTaskGuarded,
    transitionTaskOperation,
    WorkflowAppService as WorkflowAppServiceImpl,
    type WriteResult,
} from '@gobing-ai/spur-app';
// CF-safe core import: DEFAULT_* are plain string constants in the dependency-free core
// entry of @gobing-ai/spur-config (no `yaml`/`node:fs`). This narrows the former inline-
// literal exception to a "core import only" boundary (ADR-027, planning-folder-hardcode rule).
import {
    DEFAULT_DATABASE_URL,
    DEFAULT_FEATURES_DIR,
    DEFAULT_TASKS_DIR,
    getEnvVars,
    IN_MEMORY_DATABASE_URL,
    type SpurConfig,
} from '@gobing-ai/spur-config';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import {
    createMigratedDbViaRuntime,
    type DbAdapter,
    dbHealthCheck,
    PlanningEventDao,
    type ServerQueueConsumer,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import type { HitlResponder } from '@gobing-ai/ts-dual-workflow-engine';
import type { EventBus, JobQueue, Logger, SchedulerAdapter } from '@gobing-ai/ts-infra';
import type { ApplicationRuntime } from '@gobing-ai/ts-infra/application';
import type { FileSystem, ProcessExecutor, ProcessRegistry } from '@gobing-ai/ts-runtime';
import { createInMemoryProcessRegistry, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { ServerBootConfig } from './bootstrap';

/**
 * Shared no-op output sink for headless server services (AgentService, RuleService).
 * Hoisted to module scope so the two arrow closures (`write`, `error`) are counted
 * once by V8 coverage instead of once per accessor call.
 */
export const NOOP_OUTPUT = { write: (_s: string) => {}, error: (_s: string) => {} } satisfies {
    write: (s: string) => void;
    error: (s: string) => void;
};

type ServerEventMap = Record<string, (detail: PlanningEventType | unknown) => void>;

class LazyPlanningEventEmitter implements EventEmitter {
    private delegate: EventEmitter | null = null;
    constructor(
        private readonly getDb: () => Promise<DbAdapter>,
        private readonly bus: EventBus<ServerEventMap>,
    ) {}

    async emit(event: PlanningEventType): Promise<void> {
        if (!this.delegate) {
            const db = await this.getDb();
            const dao = new PlanningEventDao(db);
            this.delegate = new BusPlanningEventEmitter(bridgeEventBus<PlanningEventMap>(this.bus), dao);
        }
        await this.delegate.emit(event);
    }
}

// Schema-default planning folders, used when serve.ts passes no resolved folders
// (e.g. pure Workers bootstrap with no FS). Sourced from the config SSOT, not inlined.
const DEFAULT_PLANNING_FOLDERS: PlanningFolders = {
    tasksDir: DEFAULT_TASKS_DIR,
    featuresDir: DEFAULT_FEATURES_DIR,
    foldersConfig: { active_folder: DEFAULT_TASKS_DIR, folders: { [DEFAULT_TASKS_DIR]: { baseCounter: 0 } } },
};

// A history refresh can spend up to 10 minutes on EACH of six sequential sources,
// then analyze the multi-GB database. The upstream 30-second default lets another
// server reset and reclaim the same processing row while its child is still alive.
const SERVER_QUEUE_VISIBILITY_TIMEOUT_MS = 2 * 60 * 60_000;

/**
 * Server job-queue handle — the ts-infra `JobQueue` producer interface
 * (`enqueue`/`enqueueBatch`/`stats`), backed by `DBJobQueue` over `QueueJobDao`.
 */
export type ServerJobQueue = JobQueue<unknown>;

/**
 * Server scheduler handle — the ts-infra `SchedulerAdapter` interface
 * (`register(cron, action)`/`start`/`stop`), backed by `NodeSchedulerAdapter`
 * on Bun or a Cloudflare adapter on Workers.
 */
export type ServerScheduler = SchedulerAdapter;

/**
 * Server-side analogue of the CLI's `CliContext`. Lazily-initialized
 * service accessors built from the ApplicationRuntime's db/events/logger,
 * plus a cwd-bound FileSystem.
 *
 * @see design §2.3
 */
export interface ServerContext {
    readonly cwd: string;
    readonly fs: FileSystem;
    readonly webDistPath?: string;

    /**
     * Structured server logger (1051 R3), wired from the boot ApplicationRuntime.
     * Module handlers use it for operator-visible bookkeeping findings — e.g. a
     * post-commit task-lifecycle reconciliation failure — instead of dropping the
     * guarded result on the floor. Tests stub it with a capturing sink.
     */
    readonly logger: Logger;

    /**
     * Project Spur config as loaded at boot (task 0902 wave 2). `undefined` when
     * the load failed — resolvers treat it as absent config, not fatal.
     */
    readonly spurConfig?: SpurConfig;
    /**
     * Actual bind address of this listener (`startServer` `options.host`, including
     * `spur self serve --host`): the authority for loopback ingress classification
     * (G93 1704). Absent in embedded/test contexts; classification falls back to
     * `server.host`.
     */
    readonly listenerHost?: string;
    /**
     * Actual database target resolved for this server (path, `:memory:` or non-file URI).
     * Internal read-only fact for Settings; never an HTTP surface.
     */
    readonly databaseTarget?: string;
    readonly embeddedSchemas?: ReadonlyMap<string, string>;

    /**
     * Frozen project Board module snapshot prepared before `Bun.serve` (task 0989 R6/AC5).
     * `undefined` when the server was built without one (stand-alone/test contexts): the
     * catalog procedure then answers an empty catalog and no asset mount is registered.
     */
    readonly boardModules?: PreparedBoardModules;

    /** Lazy, cached migrated DbAdapter. May throw D1NotConfiguredError on CF. */
    getDb(): Promise<DbAdapter>;

    /** Freeze new DB opens and close the context-owned lazy adapter, if opened. */
    closeDb(): Promise<void>;

    /** Readiness probe: resolve the DB then run a trivial liveness query. */
    checkDbHealth(): Promise<boolean>;

    /** Lazy, cached TaskService (planning layer). */
    taskService(): TaskService;

    /** Read-only readiness projection with operation-scoped inputs. */
    planningReadinessService(): PlanningReadinessService;

    /** Lazy, cached PlanningDocumentService — the plan/design read owner (task 1300). */
    planningDocumentService(): PlanningDocumentService;

    /** Absolute `.spur/run` artifact directory for this project (task 0966). */
    readonly runDir: string;

    /**
     * Lazy, cached structural check service for the guarded transition gate (task
     * 0966 R3). `undefined` when no Section-Status-Matrix was resolved at boot: a
     * project that cannot load its matrix cannot run the structural check, so the
     * transition then relies on the verdict gate alone.
     */
    checkService(): TaskCheckService | undefined;

    /**
     * The one server claim service (1656 R4, 1692). A claim moves `todo → wip` through the same
     * `wip` check the CLI applies, and is refused when that check cannot be built.
     */
    claimService(): TaskClaimService;

    /**
     * One guarded task-status transition (task 0966 R3) — the server-side peer of
     * the CLI's `spur task update`. The server has no lifecycle FSM port, so the
     * structural `testing`/`done` check gate is always supplied (when a matrix is
     * present) and every `done` transition passes the verdict gate. A denial throws
     * `GuardDeniedError`, which the error handler maps to HTTP 409 GUARD_DENIED.
     */
    transitionTask(input: TaskTransitionOperationInput, context?: OperationContext): Promise<GuardedTransitionResult>;

    /**
     * One guarded feature-status transition (task 1137 R2) — the server-side peer of
     * the CLI's lifecycle-guarded `spur feature update`. The server's
     * PlanningWriteService has no lifecycle adapter, so without this gate the HTTP
     * `feature.transition` handler applied any status through the permissive
     * fallback. The guard validates the edge against the `feature-lifecycle` graph
     * in-process (no spawn), runs the `kind: shell` guards as the CLI would
     * (`FeatureCheckService.check(id, { asStatus: to, strict, runDir, receiptRunPort })`),
     * and refuses `onEnter` targets (today `verifying`) with the CLI recovery message.
     * Denials throw `GuardDeniedError`, mapped to HTTP 409 GUARD_DENIED by the error handler.
     */
    transitionFeature(input: GuardedFeatureTransitionInput, operation?: OperationContext): Promise<WriteResult>;

    /**
     * Reload the merged Spur config for this project (0840). Composition-root
     * owned — module code must not import the config loader. Load failure
     * degrades to null so callers treat config as unavailable, not fatal.
     */
    reloadAgentConfig(): Promise<SpurConfig | null>;
    /** G95 1754: trusted capacity observations for managed logical-target ranking (tests inject). */
    capacityObservations?: () => Promise<readonly import('@gobing-ai/spur-app').ManagedCapacityObservation[]>;

    /** Lazy, cached FeatureService (planning layer). */
    featureService(): FeatureService;

    /** Lazy, cached HistoryBoardService (history analytics layer). */
    historyBoardService(): HistoryBoardService;

    /** Lazy, cached FleetService (addressable specs, fleet roster, task assignment). */
    fleet(): FleetService;

    /**
     * Lazy, cached `InboxService` (G11 R9). Bun-only and deliberately bus-less: the ledger
     * relay in `modules/events` re-emits `message.*` for every process, so a bus here would
     * emit the server's own writes twice.
     */
    inbox(): InboxService;

    /** Lazy, cached SupervisorService (process supervision, task 0195/0207). */
    supervisor(): SupervisorService;

    /** Lazy, cached ProcessExecutor backed by this server's ProcessRegistry (task 1447 R3). */
    processExecutor?(): ProcessExecutor;

    /**
     * Lazy, cached serve-rooted process inventory (task 0243).
     * OS tree walk + supervisor overlay for Observability → Processes.
     */
    processInventory(): ProcessInventoryService;

    /**
     * Shared ProcessExecutor registry for this serve process (ts-runtime 0.4.10 /
     * spur#0264). Injected into supervisor + AgentService executors so the Teams
     * Processes tab can list all harness-launched runs, not only supervisor rows.
     */
    processRegistry(): ProcessRegistry;

    /**
     * Lazy, cached token-ledger tail reader (task 0245).
     * Observability → Tool Using over `.spur/context/token-ledger.jsonl`.
     */
    tokenLedger(): TokenLedgerService;

    /**
     * Lazy, cached AgentService. The server-side bus is threaded in as
     * `events` so `agent.invoke.*` and `agent.*` lifecycle events reach the
     * system_events tap (R3) and SSE stream (task 0226 F2).
     */
    agentService(): AgentService;

    /**
     * Lazy, cached RuleService. Threads the server EventBus so rule engine
     * lifecycle events (`rule.run.start`, `rule.eval.*`, `rule.run.done`)
     * flow into the system_events ledger (task 0226 F2).
     */
    ruleService(): RuleService;

    /**
     * Lazy, cached WorkflowAppService. Threads the server EventBus through
     * `events()` so workflow engine lifecycle events (`workflow.run.started`,
     * `workflow.action.*`) reach the system_events tap and SSE stream
     * (task 0226 F2). Lazy + cached; agent/rule service accessors are
     * passed in as constructor-time closures so circular dependencies
     * resolve at first call.
     */
    workflowService(): WorkflowAppService;
    launchWorkflow?(
        file: string,
        options: {
            vars?: Record<string, string>;
            /** The operation call context (G85 1685), handed to the child as `SPUR_OPERATION`. */
            operation?: Record<string, unknown>;
        },
    ): Promise<{ status: 'started'; runId: string }>;

    /**
     * Lazy HITL responder for workflow runs. Defaults to a no-op
     * auto-confirm responder for server-native jobs; tests/CF can override.
     */
    hitlResponder(): HitlResponder;

    /** Lazy SystemEventDao (system_events ledger) for the history endpoint + tap. */
    systemEventDao(): Promise<SystemEventDao>;

    /**
     * Ids of the ledger rows THIS process wrote (task 1386 R1). The ledger relay uses it to tell
     * a foreign row (a child CLI, another process) from one it just persisted itself; the set is
     * process-local on purpose, so origin never enters the shared schema.
     */
    ownLedgerIds(): Set<string>;

    /** Current-project identity injected into persisted, streamed, and legacy-projected envelopes. */
    systemEventProjectContext(): SystemEventProjectContext;

    /** Configured secret values applied before System Event projection bounds. */
    systemEventSecretValues(): readonly string[];

    /**
     * Lazy run-store read service (task 0373) — list / detail / WBS lookup over
     * `runs` + child tables. Application layer owns query composition + redaction;
     * the HTTP module stays thin (ADR-021).
     */
    runStoreService(): RunStoreService;

    /**
     * Resolved planning folders (phase folders) from `.spur/config.yaml` (via
     * serve.ts), or schema defaults when no config/FS is available. The task.folders
     * endpoint derives its response from this — never reads `docs/.tasks/config.jsonc`.
     */
    planningFolders(): PlanningFolders;

    /** EventBus<ServerEventMap> — pub/sub seam for SSE, planning, queue, and scheduler events. */
    eventBus(): EventBus<ServerEventMap>;

    /**
     * Job queue for async work (history import, rule runs) — a `DBJobQueue` over
     * `QueueJobDao` (the migrated `queue_jobs` table). Lazy + cached; async because
     * it resolves the DB adapter first. Opt-in via `jobQueueEnabled`; throws
     * `NotConfiguredError` when disabled (the single-operator default).
     */
    jobQueue(): Promise<ServerJobQueue>;

    /**
     * Job worker consumer for the in-process Bun serve worker. Shares the same
     * migrated DB and EventBus as {@link jobQueue}. Disabled with the queue.
     */
    queueConsumer(): Promise<ServerQueueConsumer<unknown>>;

    /**
     * Scheduler for periodic tasks (stale-lock cleanup, analytics) — a real
     * `SchedulerAdapter` (`NodeSchedulerAdapter` on Bun, a Cloudflare adapter on
     * Workers, supplied by the entry). Opt-in; throws `NotConfiguredError` when
     * no adapter is configured (the default).
     */
    scheduler(): ServerScheduler;

    /**
     * Resolved boot config (events enabled, diagnostic toggle, scheduling/queue
     * toggles, etc.). The system-events tap (R3) and SSE module consult this to
     * decide which catalog tier to consume.
     */
    bootConfig(): ServerBootConfig;
}

/** Options for `createServerContext`. */
export interface CreateServerContextOptions {
    embeddedSchemas?: ReadonlyMap<string, string>;
    cwd: string;
    /** Environment map for subprocess-aware services (AgentCoordinationService). Defaults to {}. */
    env?: Record<string, string | undefined>;
    fs: FileSystem;
    webDistPath?: string;
    /** Prepared project Board module snapshot (task 0989) — see {@link ServerContext.boardModules}. */
    boardModules?: PreparedBoardModules;
    dbUrl?: string;
    /** Pre-built EventBus from bootstrapper. Defaults to appRt.events. */
    eventsBus?: EventBus<ServerEventMap>;
    /** Pre-built SchedulerAdapter from bootstrapper. */
    scheduler?: ServerScheduler;
    /** When true, jobQueue()/queueConsumer() are available. Default false. */
    jobQueueEnabled?: boolean;
    /**
     * Pre-resolved planning folders (phase folders) from `.spur/config.yaml`. The
     * bootstrap (`serve.ts`) resolves these async and passes them in so the sync
     * service accessors never hardcode `docs/tasks`. Omitted → schema defaults.
     */
    folders?: PlanningFolders;
    /**
     * Pre-resolved Section-Status-Matrix (the SOLE section authority, F92 R1).
     * `serve.ts` loads it async (project-local → bundled canonical) and passes it
     * so the sync service accessors never block. Omitted → the TaskService has no
     * matrix and task creation fails loudly (a permissive fallback would defeat
     * the SSOT). Tests that call create must pass one.
     */
    sectionMatrix?: SectionMatrix;
    /**
     * Merged global+project config (A5/ADR-082), loaded once in serve.ts and
     * threaded in so Team/Workflow services never re-read the config file.
     * Omitted/`null` → service defaults (same tolerance as the CLI).
     */
    spurConfig?: SpurConfig | null;
    /** Actual bind address of this listener; see {@link ServerContext.listenerHost}. */
    listenerHost?: string;

    /**
     * Resolved server boot config. Falls back to a sensible default when omitted
     * (so tests/CF Workers that don't bootstrap through serve.ts keep working).
     */
    bootConfig?: ServerBootConfig;
    /** Source-local CLI invocation for detached workflows on the local server. */
    spurInvocation?: readonly string[];
}
class NotConfiguredError extends Error {
    constructor(facility: string) {
        super(`${facility} is not configured — enable it in the bootstrap/server config`);
        this.name = 'NotConfiguredError';
    }
}

/**
 * Build a server-side context from an ApplicationRuntime (design §2.3).
 *
 * Services are lazy-initialized on first accessor call and cached per
 * process/isolate — same pattern as CliContext.
 *
 * The `fs` parameter is required — the caller (bootstrap.ts or index.ts)
 * obtains it from ts-runtime via dynamic import to avoid platform-detection
 * code loading at module-init time in the Cloudflare Workers path.
 */
export function createServerContext(appRt: ApplicationRuntime, options: CreateServerContextOptions): ServerContext {
    const embeddedSchemas = options.embeddedSchemas;
    const cwd = options.cwd;
    const fs = options.fs;
    const dbUrl = options.dbUrl ?? join(cwd, DEFAULT_DATABASE_URL);
    // SAFETY: ApplicationRuntime.events is an unparameterized ts-infra EventBus
    // carrying the same server event names; the cast narrows the nominal map for
    // consumers (bridgeEventBus<SystemEventMap>) without changing the instance.
    const eventsBus = options.eventsBus ?? (appRt.events as unknown as EventBus<ServerEventMap>);
    const jobQueueEnabled = options.jobQueueEnabled ?? false;
    const eventProjectContext = makeSystemEventProjectContext(cwd);
    const eventSecretValues = configuredSecretValues(options.env ?? getEnvVars());
    // Services pass these paths directly to the filesystem. Anchor them to the
    // served project so a different process working directory cannot redirect writes.
    const configuredFolders = options.folders ?? DEFAULT_PLANNING_FOLDERS;
    const folders: PlanningFolders = {
        ...configuredFolders,
        tasksDir: resolve(cwd, configuredFolders.tasksDir),
        featuresDir: resolve(cwd, configuredFolders.featuresDir),
        foldersConfig: {
            active_folder: resolve(cwd, configuredFolders.foldersConfig.active_folder),
            folders: Object.fromEntries(
                Object.entries(configuredFolders.foldersConfig.folders).map(([dir, config]) => [
                    resolve(cwd, dir),
                    config,
                ]),
            ),
        },
    };
    // Default boot config — matches `serverBootstrapConfig({})` with everything off
    // except `events.enabled`. Tests pass a real config via the bootConfig option.
    const bootConfig: ServerBootConfig = options.bootConfig ?? {
        logging: { enabled: false, level: 'info', console: false },
        telemetry: { enabled: false },
        events: { enabled: true, diagnostic: false },
        jobqueue: { enabled: jobQueueEnabled },
        scheduler: { enabled: Boolean(options.scheduler) },
    };
    // ── Lazy caches ──
    let dbPromise: Promise<DbAdapter> | undefined;
    let processExecutorSvc: ProcessExecutor | undefined;
    let dbClosing = false;
    let closeDbPromise: Promise<void> | undefined;
    let taskSvc: TaskService | undefined;
    let checkSvc: TaskCheckService | undefined;
    /** The structural check with this project's severity overrides, for a transition or a claim. */
    const checkGateFor = (service: TaskCheckService | undefined): TransitionCheckGate | undefined =>
        service === undefined
            ? undefined
            : {
                  service,
                  ...(folders.severityOverrides !== undefined ? { severityOverrides: folders.severityOverrides } : {}),
              };
    let featureCheckSvc: FeatureCheckService | undefined;
    let featureSvc: FeatureService | undefined;
    let historyBoardSvc: HistoryBoardService | undefined;
    let fleetSvc: FleetService | undefined;
    let inboxSvc: InboxService | undefined;
    let supervisorSvc: SupervisorService | undefined;
    let processInventorySvc: ProcessInventoryService | undefined;
    let processRegistrySvc: ProcessRegistry | undefined;
    let tokenLedgerSvc: TokenLedgerService | undefined;
    let agentSvc: AgentService | undefined;
    let ruleSvc: RuleService | undefined;
    let workflowSvc: WorkflowAppService | undefined;
    let runStoreSvc: RunStoreService | undefined;
    let systemEventDaoPromise: Promise<SystemEventDao> | undefined;
    // Task 1386 R1: own-row ids live beside the DAO they were inserted through.
    const ownLedgerIds = new Set<string>();
    let jobQueuePromise: Promise<ServerJobQueue> | undefined;
    let queueConsumerPromise: Promise<ServerQueueConsumer<unknown>> | undefined;
    return {
        cwd,
        fs,
        databaseTarget: dbUrl,
        ...(options.spurConfig != null ? { spurConfig: options.spurConfig } : {}),
        ...(options.listenerHost !== undefined ? { listenerHost: options.listenerHost } : {}),
        embeddedSchemas: options.embeddedSchemas,
        runDir: join(cwd, '.spur', 'run'),
        webDistPath: options.webDistPath,
        boardModules: options.boardModules,
        // 1051 R3: expose the boot logger so handlers can report post-commit
        // bookkeeping failures (task-lifecycle reconciliation) to the operator log.
        logger: appRt.logger,

        async getDb(): Promise<DbAdapter> {
            if (dbClosing) throw new Error('Server database is closing');
            if (!dbPromise) {
                const created = (async () => {
                    if (dbUrl !== IN_MEMORY_DATABASE_URL) {
                        await fs.ensureDir(dirname(dbUrl));
                    }
                    return createMigratedDbViaRuntime({ url: dbUrl });
                })();
                // Do not cache a rejection: a transient first-touch failure must not
                // brick every later request of a long-lived server (same pattern as
                // the config loader's cache).
                created.catch(() => {
                    if (dbPromise === created) dbPromise = undefined;
                });
                dbPromise = created;
            }
            return dbPromise;
        },

        closeDb(): Promise<void> {
            dbClosing = true;
            closeDbPromise ??= (async () => {
                // Do not open a previously unused DB just to close it. A pending
                // first-touch open must settle before ownership can be released.
                const db = await dbPromise?.catch(() => undefined);
                await db?.close();
            })();
            return closeDbPromise;
        },

        async checkDbHealth(): Promise<boolean> {
            const db = await this.getDb();
            return dbHealthCheck(db);
        },

        planningDocumentService(): PlanningDocumentService {
            // No cache: a read is cheap and a cached instance would pin one fs/cwd pairing.
            return new PlanningDocumentService({ fs, cwd });
        },

        taskService(): TaskService {
            if (!taskSvc) {
                const lazyEmitter = new LazyPlanningEventEmitter(this.getDb.bind(this), eventsBus);
                taskSvc = new TaskServiceImpl({
                    fs,
                    writeService: new PlanningWriteServiceImpl({
                        fs,
                        projectName: 'spur',
                        emitter: lazyEmitter,
                        // 1047 R2: the server has no lifecycle adapter, so this
                        // post-commit hook is the only owner that finalizes a
                        // pre-existing task-lifecycle row after a committed
                        // terminal task transition (existing rows only).
                        onTransitionCommitted: async (ref, _from, to) => {
                            await reconcileExistingLifecycleRow(
                                this.getDb.bind(this),
                                TASK_LIFECYCLE_PROFILE,
                                ref.id,
                                to,
                            );
                        },
                    }),
                    tasksDir: folders.tasksDir,
                    // 1132 P1: same resolved features dir the feature service uses — without it
                    // the parent-status link guard falls back to a sibling heuristic that is
                    // wrong for a phase folder or a non-sibling `features.dir`.
                    featuresDir: folders.featuresDir,
                    // 1132 R2: reopen through the FEATURE lifecycle profile via this context's own
                    // feature service — the task write service carries the task profile, whose FSM
                    // has no `verifying` state, so reusing it fails the reopen.
                    // 1137 R2: the reopen is routed through the in-process guard (the verifying →
                    // active edge is `always`), so the hook gets the same graph validation as the
                    // HTTP feature.transition handler.
                    featureTransition: async (id: string, to: string) => {
                        const wr = await this.transitionFeature({ id, to });
                        return { fromStatus: wr.fromStatus, toStatus: wr.toStatus };
                    },
                    foldersConfig: folders.foldersConfig,
                    projectName: 'spur',
                    ...(options.sectionMatrix !== undefined ? { sectionMatrix: options.sectionMatrix } : {}),
                });
            }
            return taskSvc;
        },

        planningReadinessService(): PlanningReadinessService {
            return new PlanningReadinessService({
                fs,
                taskDirs: new TaskLocator({
                    fs,
                    tasksDir: folders.tasksDir,
                    foldersConfig: folders.foldersConfig,
                }).folderDirs(),
                featuresDir: folders.featuresDir,
                matrix: options.sectionMatrix,
                severityOverrides: folders.severityOverrides,
                runStore: this.runStoreService(),
            });
        },

        checkService(): TaskCheckService | undefined {
            // `options.sectionMatrix` is absent only for a caller that never booted
            // through `serve.ts` (tests, CF Workers): `loadSectionMatrix` throws on a
            // boot failure, so a real server always has one. Returning `undefined`
            // therefore means "this context cannot run the structural gate" rather
            // than "the gate is optional" — `transitionTask` omits it and the
            // verdict gate still applies. Documented by task 0966 review P3-1.
            if (checkSvc === undefined && options.sectionMatrix !== undefined) {
                checkSvc = new TaskCheckService(
                    fs,
                    options.sectionMatrix,
                    new TaskLocator({
                        fs,
                        tasksDir: folders.tasksDir,
                        foldersConfig: folders.foldersConfig,
                    }),
                );
            }
            return checkSvc;
        },

        claimService(): TaskClaimService {
            const tasks = this.taskService();
            return createTaskClaimService({
                getDb: () => this.getDb(),
                projectPath: this.cwd,
                tasks,
                // No claim guard here: the claim already holds the per-task lock that guard takes.
                transition: async (wbs, toStatus, actor) => {
                    const checkGate = checkGateFor(this.checkService());
                    if (checkGate === undefined) {
                        throw new GuardDeniedError(
                            `task ${wbs} cannot be claimed: this server has no section matrix, so the ${toStatus} check cannot run`,
                        );
                    }
                    await transitionTaskGuarded(
                        { tasks, fs, runDir: this.runDir, checkGate },
                        { wbs, toStatus, actor },
                    );
                },
            });
        },

        async transitionTask(
            input: TaskTransitionOperationInput,
            operation?: OperationContext,
        ): Promise<GuardedTransitionResult> {
            // 1656 R4: claim fencing — a live claim held by another caller refuses the transition.
            const claims = this.claimService();
            const checkGate = checkGateFor(this.checkService());
            // G85 1686: REST and MCP mint one operation context per call; the one handler owns
            // the claim, structural and verdict policy around transitionTaskGuarded.
            const context =
                operation ??
                resolveOperationContext({
                    op: 'task.transition',
                    target: input.wbs,
                    origin: 'rest',
                    caller: 'board',
                });
            return transitionTaskOperation({ ...input, lifecycleAdapter: false }, context, {
                tasks: this.taskService(),
                fs,
                runDir: this.runDir,
                claimGuard: (guardWbs, attemptToken, requester) =>
                    claims.assertWritable(guardWbs, attemptToken, requester),
                ...(checkGate !== undefined ? { checkGate } : {}),
            });
        },

        async transitionFeature(
            input: GuardedFeatureTransitionInput,
            operation?: OperationContext,
        ): Promise<WriteResult> {
            // In-process check service for the graph's `kind: shell` guards (1137 R2).
            // The server has no spawning LifecycleAdapter, so the shell command
            // (`spur feature check <id> [--strict] --as <to>`) runs as FeatureCheckService
            // directly. 1137 P2: wire the same `runDir` + run-store port the CLI's
            // shell guards pass, or the D63 completion receipt never fires over HTTP
            // and a receipt-less feature could reach `done`.
            featureCheckSvc ??= new FeatureCheckService(fs, undefined, cwd);
            const tasksDirs = [...new Set([folders.tasksDir, ...Object.keys(folders.foldersConfig.folders)])];
            // G86 1691: REST, MCP and every server sync hop reach the one handler through here.
            const context =
                operation ??
                resolveOperationContext({
                    op: 'feature.transition',
                    target: input.id,
                    origin: 'rest',
                    caller: 'board',
                });
            return transitionFeatureOperation(input, context, {
                features: this.featureService(),
                enforcer: {
                    kind: 'in-process',
                    guard: {
                        check: featureCheckSvc,
                        cwd,
                        featuresDir: folders.featuresDir,
                        tasksDirs,
                        runDir: this.runDir,
                        receiptRunPort: createFeatureReceiptRunPort(await this.getDb(), fs),
                    },
                },
            });
        },

        featureService(): FeatureService {
            if (!featureSvc) {
                const lazyEmitter = new LazyPlanningEventEmitter(this.getDb.bind(this), eventsBus);
                featureSvc = new FeatureServiceImpl({
                    fs,
                    writeService: new PlanningWriteServiceImpl({ fs, projectName: 'spur', emitter: lazyEmitter }),
                    featuresDir: folders.featuresDir,
                    tasksDir: folders.tasksDir,
                    foldersConfig: folders.foldersConfig,
                    projectName: 'spur',
                    // This write service has no lifecycle adapter, so sync hops use the guard too.
                    runDir: this.runDir,
                    transitionHook: (id, to, source) =>
                        this.transitionFeature(
                            { id, to },
                            source === undefined
                                ? undefined
                                : resolveOperationContext({ ...source, op: 'feature.transition', target: id }),
                        ),
                });
            }
            return featureSvc;
        },

        historyBoardService(): HistoryBoardService {
            if (!historyBoardSvc) {
                historyBoardSvc = new LiveHistoryBoardService({
                    getDb: this.getDb.bind(this),
                    triggerImport: async (mode) => {
                        const db = await this.getDb();
                        // Single-flight writer (task 0716 R4): the board refresh rides
                        // the same coalescing gate as every other producer; a pending
                        // burst absorbs it and an in-flight import is reported instead
                        // of silently stacking a second job behind it.
                        const result = await enqueueHistoryRefresh(db, {
                            config: options.spurConfig ?? null,
                            trigger: 'manual',
                            importMode: mode,
                        });
                        // Manual is never config-gated; 'disabled' is unreachable unless
                        // the config shape changes — fail loudly rather than lie.
                        if (result.status === 'disabled') {
                            throw new Error('History refresh is disabled by config; cannot trigger import');
                        }
                        const status = result.status === 'enqueued' ? 'queued' : result.status;
                        let message = `History ${mode} import and analysis queued.`;
                        if (status === 'coalesced') {
                            message = `History ${mode} import coalesced into the pending refresh.`;
                        }
                        if (status === 'already-running') {
                            message = 'A history import is already running; this request joined it.';
                        }
                        return { runId: result.jobId, status, message };
                    },
                });
            }
            return historyBoardSvc;
        },

        fleet(): FleetService {
            if (!fleetSvc) {
                fleetSvc = new FleetServiceImpl({
                    cwd,
                    fs,
                    output: {
                        write: (message) => appRt.logger.info(message),
                        error: (message) => appRt.logger.warn(message),
                    },
                    getDb: this.getDb.bind(this),
                    eventBus: bridgeEventBus(eventsBus),
                    ...(options.spurConfig !== undefined ? { spurConfig: options.spurConfig } : {}),
                    // 0799 R3: launch boundaries reload the merged config so a quota
                    // event applied by the updater gates the next materialization
                    // without a server restart. Reload failure degrades to the boot
                    // snapshot rather than failing the fleet operation.
                    reloadAgentConfig: async () => {
                        try {
                            return await loadSpurConfig(cwd);
                        } catch {
                            return null;
                        }
                    },
                });
            }
            return fleetSvc;
        },

        inbox(): InboxService {
            if (!inboxSvc) inboxSvc = new InboxServiceImpl({ getDb: this.getDb.bind(this) });
            return inboxSvc;
        },

        reloadAgentConfig: async () => {
            try {
                return await loadSpurConfig(cwd);
            } catch {
                return null;
            }
        },

        processRegistry(): ProcessRegistry {
            processRegistrySvc ??= createInMemoryProcessRegistry();
            return processRegistrySvc;
        },

        processExecutor(): ProcessExecutor {
            processExecutorSvc ??= new NodeProcessExecutor({ registry: this.processRegistry() });
            return processExecutorSvc;
        },

        ...(options.spurInvocation?.length && dbUrl !== ':memory:'
            ? {
                  async launchWorkflow(
                      file: string,
                      { vars, operation }: { vars?: Record<string, string>; operation?: Record<string, unknown> },
                  ) {
                      const [command, ...leadingArgs] = options.spurInvocation ?? [];
                      if (!command) throw new Error('Detached workflow launcher is unavailable');
                      const runId = crypto.randomUUID();
                      processRegistrySvc ??= createInMemoryProcessRegistry();
                      processExecutorSvc ??= new NodeProcessExecutor({ registry: processRegistrySvc });
                      const child = await processExecutorSvc.run({
                          command,
                          args: [
                              ...leadingArgs,
                              'workflow',
                              'run',
                              '--async',
                              '--json',
                              '--no-logo',
                              '--run-id',
                              runId,
                              ...(vars === undefined ? [] : ['--vars', JSON.stringify(vars)]),
                              '--',
                              file,
                          ],
                          cwd,
                          // The operation context rides the same variable a nested child reads; the
                          // server's own inherited value is never adopted as the caller's, so an
                          // absent operation strips it instead of leaking the server's environment.
                          env: {
                              ...getEnvVars(),
                              ...options.env,
                              DATABASE_URL: dbUrl,
                              SPUR_OPERATION: operation === undefined ? '' : JSON.stringify(operation),
                          },
                          rejectOnError: false,
                      });
                      if (child.exitCode === 0) {
                          try {
                              const acknowledgement = JSON.parse(child.stdout ?? '') as {
                                  status?: string;
                                  runId?: string;
                              } | null;
                              if (acknowledgement?.status === 'started' && acknowledgement.runId === runId) {
                                  return { status: 'started' as const, runId };
                              }
                          } catch {
                              // A malformed reply cannot prove that the worker did or did not start.
                          }
                      }
                      throw new Error(`Workflow launch unconfirmed. Inspect run ${runId} before retrying.`);
                  },
              }
            : {}),

        supervisor(): SupervisorService {
            if (!supervisorSvc) {
                processExecutorSvc ??= new NodeProcessExecutor({ registry: this.processRegistry() });
                supervisorSvc = new SupervisorServiceImpl({
                    processExecutor: processExecutorSvc,
                    eventBus: bridgeEventBus(eventsBus),
                    configDir: `${cwd}/.spur/agents`,
                });
            }
            return supervisorSvc;
        },

        processInventory(): ProcessInventoryService {
            if (!processInventorySvc) {
                processInventorySvc = new ProcessInventoryServiceImpl({
                    inspector: createPsProcessInspector(),
                    rootPid: process.pid,
                    listSupervised: () => this.supervisor().list(),
                });
            }
            return processInventorySvc;
        },

        tokenLedger(): TokenLedgerService {
            if (!tokenLedgerSvc) {
                tokenLedgerSvc = new TokenLedgerServiceImpl({ cwd });
            }
            return tokenLedgerSvc;
        },

        agentService(): AgentService {
            // No-op output sink: server jobs run headless. The CLI surfaces
            // human output, but the server jobs/API never should — a stray
            // stdout write would corrupt SSE/SSE-adjacent response framing.
            const agentConfig = options.spurConfig?.agent;
            agentSvc ??= new AgentServiceImpl({
                cwd,
                env: options.env ?? {},
                output: NOOP_OUTPUT,
                // Same roster, default and roles as the CLI (apps/cli/src/context.ts): without them a
                // Board run skips `agent.default` and takes the first agent installed on the machine.
                ...(agentConfig ? { agentConfig } : {}),
                roles: resolveAgentRoles(agentConfig),
                rolesSource: agentConfig?.roles === undefined ? 'fallback' : 'config',
                reloadAgentConfig: () => this.reloadAgentConfig(),
                events: bridgeEventBus(eventsBus),
                processRegistry: this.processRegistry(),
                getDb: this.getDb.bind(this),
                ...executorRescue(
                    options.spurConfig ?? null,
                    cwd,
                    options.env ?? getEnvVars(),
                    { ...NOOP_OUTPUT, error: (message) => appRt.logger.warn(message) },
                    this.getDb.bind(this),
                    bridgeEventBus(eventsBus),
                    embeddedSchemas,
                ),
            });
            return agentSvc;
        },

        ruleService(): RuleService {
            ruleSvc ??= new RuleServiceImpl({
                cwd,
                env: options.env ?? {},
                fs,
                output: NOOP_OUTPUT,
                getDb: this.getDb.bind(this),
                events: bridgeEventBus(eventsBus),
            });
            return ruleSvc;
        },

        workflowService(): WorkflowAppService {
            // Lazy + cached. The agent/rule service accessors are passed as
            // closures so the workflow service can build them on first run
            // without forcing their construction at context build time.
            workflowSvc ??= new WorkflowAppServiceImpl({
                cwd,
                ...(embeddedSchemas === undefined ? {} : { embeddedSchemas: () => embeddedSchemas }),
                secretValues: configuredSecretValues(options.env ?? getEnvVars()),
                warn: (message) => appRt.logger.warn(message),
                getDb: this.getDb.bind(this),
                agentService: this.agentService.bind(this),
                ruleService: this.ruleService.bind(this),
                hitlResponder: this.hitlResponder.bind(this),
                ...(options.spurConfig !== undefined ? { spurConfig: options.spurConfig } : {}),
                // 0799 R3: launch boundaries reload the merged config so a quota
                // event applied by the updater gates subsequent dispatches without
                // a server restart. Reload failure degrades to the boot snapshot.
                reloadAgentConfig: async () => {
                    try {
                        return await loadSpurConfig(cwd);
                    } catch {
                        return null;
                    }
                },
                // Wire both buses onto the canonical server EventBus so the
                // system_events tap + SSE stream capture engine-native names
                // (via `events` → bridgeEngineEvents) AND the adapter's richer
                // verb-form events (via `observabilityBus` → ObservableWorkflowAdapter).
                // `workflow.run.started` fires from both paths — harmless v1
                // duplication; dedup deferred (task 0236 R3).
                observabilityBus: () => bridgeEventBus(eventsBus),
                events: () => bridgeEventBus(eventsBus),
            });
            return workflowSvc;
        },

        hitlResponder(): HitlResponder {
            // Default-deny: server HITL never auto-approves unless the operator
            // opts in with SPUR_HITL_AUTO_APPROVE=1 (headless/CI explicit consent).
            const confirm = hitlConfirmDefault(options.env ?? getEnvVars());
            return {
                respond: async () => ({ value: confirm }),
            };
        },
        async systemEventDao(): Promise<SystemEventDao> {
            if (!systemEventDaoPromise) {
                const created = this.getDb().then((db) => new SystemEventDao(db));
                // As in getDb: never cache a rejection.
                created.catch(() => {
                    if (systemEventDaoPromise === created) systemEventDaoPromise = undefined;
                });
                systemEventDaoPromise = created;
            }
            return systemEventDaoPromise;
        },

        ownLedgerIds(): Set<string> {
            return ownLedgerIds;
        },

        systemEventProjectContext(): SystemEventProjectContext {
            return eventProjectContext;
        },

        systemEventSecretValues(): readonly string[] {
            return eventSecretValues;
        },

        runStoreService(): RunStoreService {
            runStoreSvc ??= new RunStoreServiceImpl({
                getDb: this.getDb.bind(this),
                secretValues: eventSecretValues,
            });
            return runStoreSvc;
        },

        planningFolders(): PlanningFolders {
            return folders;
        },

        eventBus(): EventBus<ServerEventMap> {
            return eventsBus;
        },

        async jobQueue(): Promise<ServerJobQueue> {
            if (!jobQueueEnabled) {
                throw new NotConfiguredError('jobQueue');
            }
            // Real DBJobQueue over QueueJobDao (the migrated queue_jobs table).
            // Lazy + cached; resolves the DB adapter, then builds the producer.
            if (!jobQueuePromise) {
                const created = (async () => {
                    // The ts-db/ts-infra job-queue wiring lives in @gobing-ai/spur-domain
                    // (which owns the ts-db boundary + the queue_jobs schema), so apps/server
                    // imports neither ts-db nor the ts-infra subpath directly. The domain
                    // helper lazy-imports both, keeping this file Worker-safe.
                    const { createJobQueue } = await import('@gobing-ai/spur-domain');
                    const db = await this.getDb();
                    return createJobQueue(db, eventsBus);
                })();
                // As in getDb: never cache a rejection.
                created.catch(() => {
                    if (jobQueuePromise === created) jobQueuePromise = undefined;
                });
                jobQueuePromise = created;
            }
            return jobQueuePromise;
        },

        async queueConsumer(): Promise<ServerQueueConsumer<unknown>> {
            if (!jobQueueEnabled) {
                throw new NotConfiguredError('queueConsumer');
            }
            if (!queueConsumerPromise) {
                const created = (async () => {
                    const { createQueueConsumer } = await import('@gobing-ai/spur-domain');
                    const db = await this.getDb();
                    return createQueueConsumer(db, {
                        events: eventsBus as never,
                        queueName: 'server-jobs',
                        visibilityTimeout: SERVER_QUEUE_VISIBILITY_TIMEOUT_MS,
                    });
                })();
                // As in getDb: never cache a rejection.
                created.catch(() => {
                    if (queueConsumerPromise === created) queueConsumerPromise = undefined;
                });
                queueConsumerPromise = created;
            }
            return queueConsumerPromise;
        },

        scheduler(): ServerScheduler {
            if (options.scheduler) {
                return options.scheduler;
            }
            throw new NotConfiguredError('scheduler');
        },

        bootConfig(): ServerBootConfig {
            return bootConfig;
        },
    };
}
