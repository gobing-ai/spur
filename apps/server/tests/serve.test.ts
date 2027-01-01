import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
    EXTERNAL_JOB_POLL_JOB,
    ExternalJobStore,
    handleSchedulerCustomJob,
    normalizeProjectPath,
    ProjectRegistry,
    QUOTA_WAIT_JOB,
    RESOURCE_PREFLIGHT_WAKE_JOB,
    registerSystemEventTap,
    SCHEDULER_CUSTOM_ACTIVE_INDEX,
} from '@gobing-ai/spur-app';
import {
    AgentExecutorUpdateDao,
    applyCliMigrations,
    createJobQueue,
    ProjectStrategyDao,
    RunDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { EventBus, type ExecutionContext, type ScheduledAction } from '@gobing-ai/ts-infra';
import type { ApplicationRuntime, ApplicationStopReason, SchedulerJobConfig } from '@gobing-ai/ts-infra/application';
import { createNodeFileSystem, type FileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { $ } from 'bun';
import { serverBootstrapConfig } from '../src/bootstrap';

// Unlimited execution context stub for invoking registered ScheduledActions in tests.
const tickCtx: ExecutionContext = {
    signal: new AbortController().signal,
    deadlineMs: null,
    cancellationReason: undefined,
};

/**
 * The active-job constraint violation the queue raises when another row already holds
 * the job name (task 0863): the tick's single-flight signal, shaped exactly like
 * bun:sqlite's `SQLiteError` (`code` + the index-naming message).
 */
function schedulerCustomActiveConflict(jobName: string): Error {
    return Object.assign(new Error(`UNIQUE constraint failed: index '${SCHEDULER_CUSTOM_ACTIVE_INDEX}' (${jobName})`), {
        code: 'SQLITE_CONSTRAINT_UNIQUE',
    });
}

import { getEnvVar, normalizeExecutorAvailability, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { slugifyProjectName } from '@gobing-ai/spur-config/loader';
import type { CreateServerContextOptions, ServerContext, ServerScheduler } from '../src/context';
import { createServerContext } from '../src/context';
import {
    createTaskActionAgentService,
    defaultDeps,
    FEATURE_ACTION_JOB,
    HISTORY_REFRESH_JOB,
    handleFeatureActionJob,
    handleTaskActionJob,
    parseFeatureActionJob,
    parseTaskActionJob,
    reconcileSchedulerMisfires,
    registerSchedulerEntries,
    resolveWebDistPath,
    runFeatureActionJob,
    runTaskActionJob,
    SCHEDULER_CUSTOM_JOB,
    type StartServerDeps,
    type StartServerOptions,
    startServer as startServerRaw,
    TASK_ACTION_JOB,
} from '../src/serve';

/**
 * Scheduler shape the upstream runtime owns since task 0734: `startServer` no
 * longer builds an adapter, so tests supply the resolved config *and* the
 * adapter through the runtime, exactly as `runNodeApplication` does.
 */
interface FakeRuntimeScheduler {
    enabled?: boolean;
    jobs?: readonly SchedulerJobConfig[];
    adapter?: ServerScheduler;
}

/** Build a fake ApplicationRuntime; `log` collects logger.info calls when provided. */
function fakeRuntime(
    log?: { msg: string; data?: Record<string, unknown> }[],
    scheduler: FakeRuntimeScheduler = {},
): ApplicationRuntime {
    return {
        config: { scheduler: { enabled: scheduler.enabled ?? false, jobs: scheduler.jobs ?? [] } },
        logger: {
            info: (msg: string, data?: Record<string, unknown>) => log?.push({ msg, data }),
            warn: () => {},
            error: () => {},
            debug: () => {},
        },
        events: { emit: () => {}, on: () => {}, off: () => {} },
        db: undefined,
        scheduler: scheduler.adapter,
        stop: async (_reason: ApplicationStopReason) => {},
    } as unknown as ApplicationRuntime;
}

/** Wrap a runtime factory as the `runNodeApplication` dep `startServer` expects. */
function runNodeApplicationWith(build: () => ApplicationRuntime): StartServerDeps['runNodeApplication'] {
    return (async (opts: { config: unknown; start: (rt: ApplicationRuntime) => Promise<void> }) => {
        const rt = build();
        await opts.start(rt);
        return rt;
    }) as unknown as StartServerDeps['runNodeApplication'];
}

/** Fake runtime whose logger captures info/warn/debug for assertions (task 0805 R3). */
function capturingRuntime(
    log: { msg: string; data?: Record<string, unknown> }[],
    scheduler: FakeRuntimeScheduler = {},
): ApplicationRuntime {
    const rt = fakeRuntime(log, scheduler);
    rt.logger.warn = (msg: string, data?: Record<string, unknown>) => {
        log.push({ msg, data });
    };
    rt.logger.debug = (msg: string, data?: Record<string, unknown>) => {
        log.push({ msg, data });
    };
    return rt;
}

/** Recording scheduler adapter; `register` captures cron + action per entry. */
function recordingScheduler(order?: string[]) {
    const registered: Array<{ cron: string; action: ScheduledAction }> = [];
    return {
        registered,
        adapter: {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {
                order?.push('scheduler.start');
            },
            stop: async () => {
                order?.push('scheduler.stop');
            },
        } as unknown as ServerScheduler,
    };
}

/** A no-op FileSystem fake — startServer threads it into the context only. */
const fakeFs = {
    resolve: (...segments: string[]) => segments.join('/'),
    exists: async () => false,
    readDir: async () => [],
    writeFile: async () => {},
    readFile: async () => '',
    stat: async () => null,
    ensureDir: async () => {},
} as unknown as FileSystem;

/** Healthy fetch handler standing in for a real Hono app. */
function fakeApp() {
    return {
        fetch: (_req: Request) =>
            new Response(JSON.stringify({ status: 'ok', uptime_seconds: 0, memory_rss_mb: 0, memory_heap_mb: 0 }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    };
}

/** Build a StartServerDeps with sensible fakes; override per test. */
/**
 * Hermetic project root for every `startServer` test that does not declare its own `cwd`.
 *
 * `startServer` resolves its project root from `options.cwd ?? process.cwd()` and loads
 * `.spur/config.yaml` from it (`apps/server/src/serve.ts:653,790`). The repository's own config
 * declares `agent.fleet.enabled: true` (ff8aea341), so a test that omitted `cwd` materialized the
 * real fleet against its stub context and failed (`ctx.getDb is not a function`, 20 tests). These
 * tests own their inputs: a temp root whose `.spur/` holds no config keeps them independent of the
 * checkout's config. A caller that passes an explicit `cwd` keeps it.
 *
 * WHY not `process.chdir`: the file's tests also resolve module/tooling paths through the process
 * cwd, so only the server's project root is hermetic — not the whole test process.
 */
const HERMETIC_ROOT = mkdtempSync(join(tmpdir(), 'spur-serve-root-'));
mkdirSync(join(HERMETIC_ROOT, '.spur'), { recursive: true });
process.on('exit', () => {
    try {
        rmSync(HERMETIC_ROOT, { recursive: true, force: true });
    } catch {
        // best-effort temp cleanup; a leaked temp dir must never fail the suite
    }
});

/** `startServer` with the hermetic project root injected when the caller declares none. */
function startServer(options: StartServerOptions, deps: StartServerDeps = defaultDeps): Promise<void> {
    return startServerRaw({ cwd: HERMETIC_ROOT, ...options }, deps);
}

function makeDeps(overrides: Partial<StartServerDeps> = {}): StartServerDeps {
    return {
        assertProjectServerAvailable: async () => {},
        acquireProjectServerOwner: () => ({ release() {} }),
        serverBootstrapConfig: () => ({
            logging: { enabled: false, level: 'info' as const, console: false },
            telemetry: { enabled: false },
            events: { enabled: true, diagnostic: false },
            jobqueue: { enabled: false },
            scheduler: { enabled: false },
        }),
        runNodeApplication: (async (opts: {
            config: unknown;
            configLoader?: { configFile: string; bootstrapSection: string };
            start: (rt: ApplicationRuntime) => Promise<void>;
        }) => {
            const rt = fakeRuntime();
            await opts.start(rt);
            return rt;
        }) as unknown as StartServerDeps['runNodeApplication'],
        createApp: (() => fakeApp()) as unknown as StartServerDeps['createApp'],
        createNodeFileSystem: () => fakeFs,
        createServerContext: (() => ({}) as never) as unknown as StartServerDeps['createServerContext'],
        openUrl: async () => {},
        resolveConfigFile: () => undefined,
        ...overrides,
    };
}

/**
 * WHY this harness exists (CI SIGTERM / truncated suite):
 * `startServer` always registers real SIGINT/SIGTERM handlers that async-call
 * `process.exit(0)`. Tests that invoke those handlers fire-and-forget the async
 * shutdown; if `afterEach` restores the real `process.exit` before shutdown
 * finishes, the whole bun test process dies mid-suite (no summary, remaining
 * files never run). On CI that often surfaces as exit 143 (SIGTERM).
 *
 * Rules for every `startServer` test:
 * 1. Install process mocks BEFORE startServer (never leave real handlers).
 * 2. When exercising shutdown, await `exitCalled` so the mock is still in place.
 * 3. afterEach strips any leaked SIGINT/SIGTERM listeners and restores globals.
 */
type SigHandler = (message?: unknown) => void | Promise<void>;

describe('startServer', () => {
    let origServe: typeof Bun.serve | undefined;
    let origExit: typeof process.exit | undefined;
    let origOn: typeof process.on | undefined;
    let origOff: typeof process.off | undefined;

    function installProcessMocks(): {
        sigHandlers: Record<string, SigHandler>;
        exitCodes: number[];
        /** Resolves when the mocked process.exit is first invoked. */
        exitCalled: Promise<number>;
    } {
        if (!origServe) {
            origServe = Bun.serve;
            Bun.serve = ((opts?: { port?: number }) => ({
                port: opts?.port ?? 3000,
                stop: () => {},
                ref: () => {},
                unref: () => {},
            })) as unknown as typeof Bun.serve;
        }
        if (!origExit) origExit = process.exit;
        if (!origOn) origOn = process.on;
        if (!origOff) origOff = process.off;

        const sigHandlers: Record<string, SigHandler> = {};
        process.on = ((event: string, handler: SigHandler) => {
            sigHandlers[event] = handler;
            return process;
        }) as typeof process.on;
        // process.off must not touch real listeners while process.on is mocked.
        process.off = ((event: string, handler: SigHandler) => {
            if (sigHandlers[event] === handler) delete sigHandlers[event];
            return process;
        }) as typeof process.off;

        const exitCodes: number[] = [];
        let resolveExit!: (code: number) => void;
        const exitCalled = new Promise<number>((resolve) => {
            resolveExit = resolve;
        });
        process.exit = ((code?: number) => {
            const c = code ?? 0;
            exitCodes.push(c);
            resolveExit(c);
        }) as typeof process.exit;

        return { sigHandlers, exitCodes, exitCalled };
    }

    afterEach(() => {
        // Drop any real handlers a test accidentally registered, then restore.
        process.removeAllListeners('SIGINT');
        process.removeAllListeners('SIGTERM');
        if (origServe) {
            Bun.serve = origServe;
            origServe = undefined;
        }
        if (origExit) {
            process.exit = origExit;
            origExit = undefined;
        }
        if (origOn) {
            process.on = origOn;
            origOn = undefined;
        }
        if (origOff) {
            process.off = origOff;
            origOff = undefined;
        }
    });

    test('1555 R3: serve boot visibly refuses doctor synthesis when liveness refresh fails', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const originalCwd = process.cwd();
        const root = mkdtempSync(join(tmpdir(), 'spur-boot-doctor-'));
        const oldRegistry = getEnvVar('SPUR_PROJECTS_FILE');
        const oldSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        const logs: Array<{ msg: string; data?: Record<string, unknown> }> = [];
        const runtime = capturingRuntime(logs);
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const registered: string[] = [];
        const probe = spyOn(DoctorRunner.prototype, 'runAll').mockRejectedValue(
            new Error('fixture boot doctor offline'),
        );
        try {
            mkdirSync(join(root, '.spur'));
            writeFileSync(
                join(root, '.spur', 'config.yaml'),
                'agent:\n  executors:\n    - name: fixture-writer\n      agent: claude\n      disabled: false\n  fleet:\n    enabled: true\n    autoSynthesizeFromDoctor: true\n    members: []\n',
            );
            setEnvVar('SPUR_PROJECTS_FILE', join(root, '.spur', 'registry.json'));
            setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
            process.chdir(root);
            await startServer(
                { cwd: root, port: 5009, host: '127.0.0.1', openBrowser: false, keepAlive: false },
                makeDeps({
                    createNodeFileSystem,
                    runNodeApplication: runNodeApplicationWith(() => runtime),
                    createServerContext: (() => ({
                        cwd: root,
                        logger: runtime.logger,
                        getDb: async () => db,
                        eventBus: () => bus,
                        taskService: () => ({ list: async () => [] }),
                        supervisor: () => ({
                            stopAll: async () => {},
                            registerAgentSpecs: (specs: readonly { id: string }[]) => {
                                registered.push(...specs.map((spec) => spec.id));
                            },
                            startAutostart: async () => {},
                        }),
                    })) as unknown as StartServerDeps['createServerContext'],
                }),
            );
            expect(probe).toHaveBeenCalled();
            expect(registered).toEqual([]);
            expect(logs.some((entry) => entry.msg.includes('fixture boot doctor offline'))).toBe(true);
            await sigHandlers.SIGINT?.();
            await exitCalled;
        } finally {
            process.chdir(originalCwd);
            probe.mockRestore();
            if (oldRegistry === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', oldRegistry);
            if (oldSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', oldSkipGlobal);
            db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('0848 + G72 R2: derives the fleet roster before serving and preserves its registered mailbox prefix', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const originalCwd = process.cwd();
        const originalRegistry = getEnvVar('SPUR_PROJECTS_FILE');
        const originalSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        const root = mkdtempSync(join(tmpdir(), 'spur-fleet-start-'));
        const project = join(root, 'project');
        mkdirSync(join(project, '.spur'), { recursive: true });
        setEnvVar('SPUR_PROJECTS_FILE', join(root, 'registry.json'));
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        // 0858 R4/AC3: every enabled member id reaches startAutostart — captured, not inferred.
        const autostarted: string[] = [];
        const registered: string[] = [];
        try {
            process.chdir(project);
            await new ProjectRegistry().upsert({ path: project, name: 'legacy' });
            writeFileSync(
                join(project, '.spur', 'config.yaml'),
                'agent:\n  executors:\n    - name: worker\n      agent: claude\n      tier: standard\n  fleet:\n    enabled: true\n    members:\n      - id: coder\n        role: coder\n',
            );
            // G72 R2 (ADR-086 A3): the roster is DERIVED from agent.fleet — nothing is
            // materialized into `.spur/agents/` — so the supervisor is handed the specs.
            const specPath = join(project, '.spur', 'agents', 'legacy-coder.yaml');
            const deps = makeDeps({
                createNodeFileSystem,
                createServerContext: (() => ({
                    cwd: project,
                    getDb: async () => db,
                    eventBus: () => bus,
                    // 0859 R2: the boot-time strategy reconcile reads the task seam
                    // through the same StrategyRuntime the board routes build.
                    taskService: () => ({ list: async () => [] }),
                    supervisor: () => ({
                        stopAll: async () => {},
                        registerAgentSpecs: (specs: readonly { id: string }[]) => {
                            registered.push(...specs.map((s) => s.id));
                        },
                        startAutostart: async (ids: readonly string[]) => {
                            autostarted.push(...ids);
                        },
                    }),
                })) as unknown as StartServerDeps['createServerContext'],
                createApp: (() => {
                    expect(registered).toEqual(['legacy-coder']);
                    return fakeApp();
                }) as unknown as StartServerDeps['createApp'],
            });
            await startServer(
                { port: 5009, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: project },
                deps,
            );
            expect(existsSync(specPath)).toBe(false);
            expect(registered).toEqual(['legacy-coder']);
            expect(autostarted).toEqual(['legacy-coder']);
            expect((await new ProjectRegistry().getByPath(project))?.name).toBe('legacy');
            sigHandlers.SIGINT?.();
            await exitCalled;
            writeFileSync(
                join(project, '.spur', 'config.yaml'),
                'agent:\n  fleet:\n    enabled: true\n    strategy: turbo\n',
            );
            await expect(
                startServer(
                    { port: 5009, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: project },
                    deps,
                ),
            ).rejects.toThrow('agent.fleet.strategy');
        } finally {
            process.chdir(originalCwd);
            if (originalRegistry === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', originalRegistry);
            if (originalSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobal);
            db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('0858 R4: agent.fleet.enabled false materializes and autostarts nothing', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const originalCwd = process.cwd();
        const originalRegistry = getEnvVar('SPUR_PROJECTS_FILE');
        const originalSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        const root = mkdtempSync(join(tmpdir(), 'spur-fleet-disabled-'));
        const project = join(root, 'project');
        mkdirSync(join(project, '.spur'), { recursive: true });
        setEnvVar('SPUR_PROJECTS_FILE', join(root, 'registry.json'));
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const autostarted: string[] = [];
        try {
            process.chdir(project);
            await new ProjectRegistry().upsert({ path: project, name: 'legacy' });
            // The roster is declared, but the switch is off — the declaration alone
            // must never start processes (R4).
            writeFileSync(
                join(project, '.spur', 'config.yaml'),
                'agent:\n  fleet:\n    members:\n      - id: coder\n        role: coder\n',
            );
            const deps = makeDeps({
                createNodeFileSystem,
                createServerContext: (() => ({
                    cwd: project,
                    getDb: async () => db,
                    eventBus: () => new EventBus<Record<string, (event: unknown) => void>>(),
                    // 0859 R2: the boot-time strategy reconcile reads the task seam
                    // through the same StrategyRuntime the board routes build.
                    taskService: () => ({ list: async () => [] }),
                    supervisor: () => ({
                        stopAll: async () => {},
                        startAutostart: async (ids: readonly string[]) => {
                            autostarted.push(...ids);
                        },
                    }),
                })) as unknown as StartServerDeps['createServerContext'],
            });
            await startServer(
                { port: 5010, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: project },
                deps,
            );
            expect(existsSync(join(project, '.spur', 'agents', 'legacy-coder.yaml'))).toBe(false);
            expect(autostarted).toEqual([]);
            sigHandlers.SIGINT?.();
            await exitCalled;
        } finally {
            process.chdir(originalCwd);
            if (originalRegistry === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', originalRegistry);
            if (originalSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobal);
            db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('0859 R2/R3: the declared agent.fleet.strategy reconciles into project_strategy once, silently on restart', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const originalCwd = process.cwd();
        const originalRegistry = getEnvVar('SPUR_PROJECTS_FILE');
        const originalSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        const root = mkdtempSync(join(tmpdir(), 'spur-strategy-reconcile-'));
        // The projects must exist BEFORE normalization: `normalizeProjectPath` realpaths an
        // existing directory, and the runtime keys its rows by that normalized path.
        for (const project of [join(root, 'declared'), join(root, 'undeclared')]) {
            mkdirSync(join(project, '.spur'), { recursive: true });
        }
        const declared = normalizeProjectPath(join(root, 'declared'));
        const undeclared = normalizeProjectPath(join(root, 'undeclared'));
        setEnvVar('SPUR_PROJECTS_FILE', join(root, 'registry.json'));
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const strategies = new ProjectStrategyDao(db);
        const changed = () => new SystemEventDao(db).query({ names: ['strategy.changed'], limit: 10 });
        const config = 'agent:\n  fleet:\n    strategy: gtd\n    members:\n      - id: coder\n        role: coder\n';
        const bootLogs: { msg: string; data?: Record<string, unknown> }[] = [];
        const deps = makeDeps({
            createNodeFileSystem,
            runNodeApplication: runNodeApplicationWith(() => capturingRuntime(bootLogs)),
            createServerContext: (() => ({
                getDb: async () => db,
                eventBus: () => new EventBus<Record<string, (event: unknown) => void>>(),
                taskService: () => ({ list: async () => [] }),
                supervisor: () => ({ stopAll: async () => {}, startAutostart: async () => {} }),
            })) as unknown as StartServerDeps['createServerContext'],
        });
        try {
            for (const project of [declared, undeclared]) {
                await new ProjectRegistry().upsert({ path: project, name: basename(project) });
            }
            writeFileSync(join(declared, '.spur', 'config.yaml'), config);

            // AC1: the row starts at rest; the declared gtd reconciles into it once.
            await strategies.set(declared, 'rest');
            process.chdir(declared);
            await startServer(
                { port: 5011, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: declared },
                deps,
            );
            expect(bootLogs.some((l) => l.msg === 'agent.fleet.strategy reconciled to gtd')).toBe(true);
            const reconciled = await strategies.get(declared);
            expect(reconciled?.strategy).toBe('gtd');
            expect(reconciled?.strategyVersion).toBe(2); // rest v1 → gtd v2, exactly one bump
            expect(await changed()).toHaveLength(1);
            sigHandlers.SIGINT?.();
            await exitCalled;

            // AC2: the same declaration on restart changes neither the version nor the ledger.
            await startServer(
                { port: 5012, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: declared },
                deps,
            );
            expect(
                bootLogs.some((l) => l.msg === 'agent.fleet.strategy gtd already active — nothing to reconcile'),
            ).toBe(true);
            const restarted = await strategies.get(declared);
            expect(restarted?.strategy).toBe('gtd');
            expect(restarted?.strategyVersion).toBe(2);
            expect(await changed()).toHaveLength(1);

            // AC3: a project with no agent.fleet is never written to.
            process.chdir(undeclared);
            await startServer(
                { port: 5013, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: undeclared },
                deps,
            );
            expect(await strategies.get(undeclared)).toBeNull();
            sigHandlers.SIGINT?.();
        } finally {
            process.chdir(originalCwd);
            if (originalRegistry === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', originalRegistry);
            if (originalSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobal);
            db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('StartServerOptions shape validates at type level', () => {
        const opts = { port: 3000, host: 'localhost', openBrowser: false, keepAlive: false } as const;
        expect(opts.port).toBe(3000);
    });

    test('no scheduler entries are registered when the runtime reports it disabled', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {} })) as unknown as typeof Bun.serve;
        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];
        const { registered, adapter } = recordingScheduler();

        // `bootstrap.scheduler.enabled: false` — the adapter exists on the runtime
        // but startServer must leave it untouched (no entries, no lifecycle call).
        await startServer(
            { port: 4001, host: '127.0.0.1', openBrowser: false, keepAlive: false },
            makeDeps({
                runNodeApplication: runNodeApplicationWith(() => fakeRuntime(logMessages, { enabled: false, adapter })),
            }),
        );

        expect(registered).toHaveLength(0);
        expect(logMessages.some((m) => m.msg === 'Scheduler entries registered')).toBe(false);
    });

    test('start callback wires Bun.serve and serves health', async () => {
        installProcessMocks();
        let capturedFetch: ((req: Request) => Response | Promise<Response>) | undefined;
        Bun.serve = ((opts: { fetch: (req: Request) => Response | Promise<Response> }) => {
            capturedFetch = opts.fetch;
            return { stop: () => {}, ref: () => {}, unref: () => {} };
        }) as unknown as typeof Bun.serve;

        await startServer({ port: 4000, host: '127.0.0.1', openBrowser: false, keepAlive: false }, makeDeps());

        if (!capturedFetch) throw new Error('capturedFetch not set');
        const res = await capturedFetch(new Request('http://127.0.0.1:4000/api/health'));
        expect(res.status).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.status).toBe('ok');
    });

    test('refuses an external bind when an enabled MCP surface has no operator token (1656 R1)', async () => {
        installProcessMocks();
        let bound = 0;
        Bun.serve = (() => {
            bound++;
            return { stop: () => {}, ref: () => {}, unref: () => {} };
        }) as unknown as typeof Bun.serve;
        setEnvVar('SPUR_MCP_ENABLED', 'true');
        setEnvVar('SPUR_AUTH_TOKEN_ENV', 'SPUR_TEST_MCP_TOKEN');
        removeEnvVar('SPUR_TEST_MCP_TOKEN');
        try {
            await expect(
                startServer(
                    { port: 4002, host: '0.0.0.0', openBrowser: false, keepAlive: false },
                    makeDeps({ serverBootstrapConfig: (env, cfg) => serverBootstrapConfig(env, cfg) }),
                ),
            ).rejects.toThrow(/refusing external listener.*server\.auth\.tokenEnv/);
            expect(bound).toBe(0);

            // With the unified operator token set, the external bind goes through.
            setEnvVar('SPUR_TEST_MCP_TOKEN', 'operator-token');
            await startServer(
                { port: 4003, host: '0.0.0.0', openBrowser: false, keepAlive: false },
                makeDeps({ serverBootstrapConfig: (env, cfg) => serverBootstrapConfig(env, cfg) }),
            );
            expect(bound).toBe(1);
        } finally {
            removeEnvVar('SPUR_MCP_ENABLED');
            removeEnvVar('SPUR_AUTH_TOKEN_ENV');
            removeEnvVar('SPUR_TEST_MCP_TOKEN');
        }
    });

    test('accepts the unified server.auth.tokenEnv token on an external bind', async () => {
        installProcessMocks();
        let bound = 0;
        Bun.serve = (() => {
            bound++;
            return { stop: () => {}, ref: () => {}, unref: () => {} };
        }) as unknown as typeof Bun.serve;
        const prevSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        setEnvVar('SPUR_MCP_ENABLED', 'true');
        setEnvVar('SPUR_AUTH_TOKEN_ENV', 'SPUR_TEST_UNIFIED_TOKEN');
        setEnvVar('SPUR_TEST_UNIFIED_TOKEN', 'unified-operator-token');
        try {
            await startServer(
                { port: 4005, host: '0.0.0.0', openBrowser: false, keepAlive: false },
                makeDeps({
                    serverBootstrapConfig: (env, cfg) => serverBootstrapConfig(env, cfg),
                }),
            );
            expect(bound).toBe(1);
        } finally {
            removeEnvVar('SPUR_MCP_ENABLED');
            removeEnvVar('SPUR_AUTH_TOKEN_ENV');
            removeEnvVar('SPUR_TEST_UNIFIED_TOKEN');
            if (prevSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', prevSkipGlobal);
        }
    });

    test('threads the bound --host into the server context for listener classification (1704 P3)', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;
        const prevSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        let listenerHost: string | undefined;
        try {
            await startServer(
                { port: 4006, host: '0.0.0.0', openBrowser: false, keepAlive: false },
                makeDeps({
                    serverBootstrapConfig: () => ({
                        logging: { enabled: false, level: 'info' as const, console: false },
                        telemetry: { enabled: false },
                        events: { enabled: true, diagnostic: false },
                        jobqueue: { enabled: false },
                        scheduler: { enabled: false },
                    }),
                    createServerContext: ((_rt: ApplicationRuntime, options: CreateServerContextOptions) => {
                        listenerHost = options.listenerHost;
                        return {};
                    }) as unknown as StartServerDeps['createServerContext'],
                }),
            );
            expect(listenerHost).toBe('0.0.0.0');
        } finally {
            if (prevSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', prevSkipGlobal);
        }
    });

    test('startServer passes idleTimeout: 0 to Bun.serve so idle SSE streams are not reset at 10s', async () => {
        installProcessMocks();
        let capturedIdleTimeout: number | undefined;
        Bun.serve = ((opts: { idleTimeout?: number }) => {
            capturedIdleTimeout = opts.idleTimeout;
            return { stop: () => {}, ref: () => {}, unref: () => {} };
        }) as unknown as typeof Bun.serve;

        await startServer({ port: 4000, host: '127.0.0.1', openBrowser: false, keepAlive: false }, makeDeps());

        expect(capturedIdleTimeout).toBe(0);
    });

    test('opens the browser to /board when openBrowser is true and web dist exists', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const webDistPath = mkdtempSync(join(tmpdir(), 'spur-web-dist-open-'));
        writeFileSync(join(webDistPath, 'index.html'), '<html>board</html>');

        let openedUrl: string | undefined;
        await startServer(
            { port: 4100, host: 'localhost', openBrowser: true, webDistPath, keepAlive: false },
            makeDeps({
                openUrl: async (url: string) => {
                    openedUrl = url;
                },
            }),
        );

        expect(openedUrl).toBe(`http://localhost:3000/${slugifyProjectName(basename(HERMETIC_ROOT))}/board`);
    });

    test('opens /api/health when openBrowser is true but board assets are missing', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        let openedUrl: string | undefined;
        await startServer(
            {
                port: 4101,
                host: 'localhost',
                openBrowser: true,
                webDistPath: join(tmpdir(), 'spur-web-dist-absent-open'),
                keepAlive: false,
            },
            makeDeps({
                openUrl: async (url: string) => {
                    openedUrl = url;
                },
            }),
        );

        expect(openedUrl).toBe('http://localhost:4101/api/health');
    });

    test('invokes onListening callback with bound url and boardUrl once server is started', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const webDistPath = mkdtempSync(join(tmpdir(), 'spur-web-dist-listening-'));
        writeFileSync(join(webDistPath, 'index.html'), '<html>board</html>');

        let listeningInfo: { port: number; host: string; url: string; boardUrl: string | null } | undefined;
        await startServer(
            {
                port: 4102,
                host: 'localhost',
                openBrowser: false,
                webDistPath,
                keepAlive: false,
                onListening: (info) => {
                    listeningInfo = info;
                },
            },
            makeDeps(),
        );

        expect(listeningInfo).toEqual({
            port: 4102,
            host: 'localhost',
            url: 'http://localhost:4102',
            boardUrl: `http://localhost:3000/${slugifyProjectName(basename(HERMETIC_ROOT))}/board`,
        });
    });

    test('invokes onListening callback with boardUrl: null when board assets are missing', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        let listeningInfo: { port: number; host: string; url: string; boardUrl: string | null } | undefined;
        await startServer(
            {
                port: 4103,
                host: 'localhost',
                openBrowser: false,
                webDistPath: join(tmpdir(), 'spur-web-dist-absent-listening'),
                keepAlive: false,
                onListening: (info) => {
                    listeningInfo = info;
                },
            },
            makeDeps(),
        );

        expect(listeningInfo).toEqual({
            port: 4103,
            host: 'localhost',
            url: 'http://localhost:4103',
            boardUrl: null,
        });
    });

    test('passes resolved webDistPath into ServerContext for static board serving', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const webDistPath = mkdtempSync(join(tmpdir(), 'spur-web-dist-'));
        writeFileSync(join(webDistPath, 'index.html'), '<html>board</html>');

        let capturedOptions: CreateServerContextOptions | undefined;
        await startServer(
            { port: 4300, host: 'localhost', openBrowser: false, webDistPath, keepAlive: false },
            makeDeps({
                createServerContext: ((_rt: ApplicationRuntime, options: CreateServerContextOptions) => {
                    capturedOptions = options;
                    return {};
                }) as unknown as StartServerDeps['createServerContext'],
            }),
        );

        expect(capturedOptions?.webDistPath).toBe(webDistPath);
    });

    test('passes dbUrl into ServerContext and ensures its parent directory', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const dbDir = mkdtempSync(join(tmpdir(), 'spur-server-db-'));
        const dbUrl = join(dbDir, 'nested', 'spur.db');
        const ensured: string[] = [];
        let capturedOptions: CreateServerContextOptions | undefined;

        await startServer(
            { port: 4302, host: 'localhost', openBrowser: false, dbUrl, keepAlive: false },
            makeDeps({
                createNodeFileSystem: () =>
                    ({
                        ...fakeFs,
                        ensureDir: async (path: string) => {
                            ensured.push(path);
                        },
                    }) as unknown as FileSystem,
                createServerContext: ((_rt: ApplicationRuntime, options: CreateServerContextOptions) => {
                    capturedOptions = options;
                    return {};
                }) as unknown as StartServerDeps['createServerContext'],
            }),
        );

        expect(ensured).toEqual([join(dbDir, 'nested')]);
        expect(capturedOptions?.dbUrl).toBe(dbUrl);
    });

    test('falls back to undefined webDistPath when configured static board path is missing', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        let capturedOptions: CreateServerContextOptions | undefined;
        await startServer(
            {
                port: 4301,
                host: 'localhost',
                openBrowser: false,
                webDistPath: join(tmpdir(), 'spur-web-dist-missing'),
                keepAlive: false,
            },
            makeDeps({
                createServerContext: ((_rt: ApplicationRuntime, options: CreateServerContextOptions) => {
                    capturedOptions = options;
                    return {};
                }) as unknown as StartServerDeps['createServerContext'],
            }),
        );

        expect(capturedOptions?.webDistPath).toBeUndefined();
    });

    test('resolveWebDistPath returns configured absolute path when index.html exists', async () => {
        const webDistPath = mkdtempSync(join(tmpdir(), 'spur-web-dist-resolve-'));
        writeFileSync(join(webDistPath, 'index.html'), '<html>board</html>');
        expect(await resolveWebDistPath(webDistPath)).toBe(webDistPath);
    });

    test('resolveWebDistPath returns undefined when configured path is missing', async () => {
        expect(await resolveWebDistPath(join(tmpdir(), 'spur-web-dist-nope'))).toBeUndefined();
    });

    test('does not open the browser when openBrowser is false (--no-open)', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        let opened = false;
        await startServer(
            { port: 4200, host: 'localhost', openBrowser: false, keepAlive: false },
            makeDeps({
                openUrl: async () => {
                    opened = true;
                },
            }),
        );

        expect(opened).toBe(false);
    });

    test('registers against the runtime scheduler and never owns its lifecycle (task 0734)', async () => {
        const { sigHandlers, exitCodes, exitCalled } = installProcessMocks();

        let serverStopped = false;
        const lifecycle: string[] = [];
        const stopReasons: ApplicationStopReason[] = [];
        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];

        Bun.serve = (() => ({
            stop: (drain: boolean) => {
                expect(drain).toBe(true);
                serverStopped = true;
            },
        })) as unknown as typeof Bun.serve;

        const { registered, adapter } = recordingScheduler(lifecycle);
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: true, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: true },
            }),
            runNodeApplication: runNodeApplicationWith(() => {
                const rt = fakeRuntime(logMessages, { enabled: true, adapter });
                rt.stop = (async (reason: ApplicationStopReason) => {
                    stopReasons.push(reason);
                }) as ApplicationRuntime['stop'];
                return rt;
            }),
            createServerContext: (() =>
                ({
                    jobQueue: async () => ({ enqueue: async () => 'id' }),
                    eventBus: () => ({ emit: () => {} }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
        });

        await startServer({ port: 5000, host: '127.0.0.1', openBrowser: false, keepAlive: false }, deps);

        // Entries land on the runtime's adapter, and startServer never starts it —
        // the ts-infra scheduler plugin owns the single start after this callback.
        // Only the two built-ins are asserted: startServer reads the real project config
        // from process.cwd(), so a repo-root run also registers the opt-in history refresh.
        // Exact full lists are covered by the registerSchedulerEntries unit tests below.
        expect(registered.map((r) => r.cron).slice(0, 2)).toEqual(['300000', '600000']);
        expect(lifecycle).toEqual([]);
        expect(logMessages.some((m) => m.msg === 'Scheduler entries registered')).toBe(true);

        const sigint = sigHandlers.SIGINT;
        if (!sigint) throw new Error('SIGINT handler not registered');
        sigint();
        // Await full async shutdown so process.exit mock is still installed.
        await exitCalled;
        expect(serverStopped).toBe(true);
        // Shutdown delegates to appRt.stop(), which owns the single scheduler stop.
        expect(lifecycle).toEqual([]);
        expect(stopReasons).toEqual(['shutdown']);
        expect(exitCodes).toEqual([0]);
        expect(logMessages.some((m) => m.msg === 'Shutting down server')).toBe(true);
    });

    test('quota update consumer starts before autostart and final-drains on shutdown (0799 R5)', async () => {
        const { sigHandlers, exitCodes, exitCalled } = installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const projectRoot = mkdtempSync(join(tmpdir(), 'quota-consumer-serve-'));
        mkdirSync(join(projectRoot, '.spur'), { recursive: true });
        writeFileSync(
            join(projectRoot, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', '      model: gpt-5', ''].join('\n'),
        );
        const quotaDb = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(quotaDb);
        const quotaWarnings: string[] = [];

        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createServerContext: (() =>
                ({
                    eventBus: () => bus,
                    getDb: () => quotaDb,
                    cwd: projectRoot,
                    supervisor: () => ({ stopAll: async () => {}, startAutostart: async () => {} }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: (async (opts: {
                config: unknown;
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                const rt = fakeRuntime();
                rt.logger.warn = (msg: string) => {
                    quotaWarnings.push(msg);
                };
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });

        try {
            await startServer({ port: 5001, host: '127.0.0.1', openBrowser: false, keepAlive: false }, deps);

            // The server was offline when this exhaustion happened: recording while
            // running must persist a pending row (R5 start-before-autostart wiring).
            bus.emit('agent.quota.exhausted', {
                observationId: 'obs-serve-1',
                observedAt: '2026-02-01T10:00:00.000Z',
                evidenceSource: 'buffered-error',
                reason: 'usage_limit_reached',
                attribution: { projectId: projectRoot, executor: 'alpha', agent: 'omp', model: 'gpt-5' },
                correlation: { runId: 'run-serve' },
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(await new AgentExecutorUpdateDao(quotaDb).pendingUpdates()).toHaveLength(1);

            // A rejected (unattributed) event must surface through the runtime
            // logger and never persist — the consumer owns rejection surfacing.
            bus.emit('agent.quota.exhausted', { observationId: 'obs-serve-bad' });
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(quotaWarnings.some((w) => w.includes('rejected'))).toBe(true);
            expect(await new AgentExecutorUpdateDao(quotaDb).pendingUpdates()).toHaveLength(1);

            const sigint = sigHandlers.SIGINT;
            if (!sigint) throw new Error('SIGINT handler not registered');
            sigint();
            await exitCalled;
            expect(exitCodes).toEqual([0]);

            // The shutdown final drain applied the pending observation to the YAML
            // (0890 R2: automatic writers persist the object form). The pending
            // quota observation's owner marker proves the applied disable.
            const yaml = readFileSync(join(projectRoot, '.spur', 'config.yaml'), 'utf8');
            expect(yaml).toContain('owner: quota');
        } finally {
            quotaDb.close();
            rmSync(projectRoot, { recursive: true, force: true });
        }
    });

    test('0805 R2: options.cwd threads the project root into context, config, fs and project work', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const b = mkdtempSync(join(tmpdir(), 'spur-0805-r2-b-'));
        mkdirSync(join(b, '.spur'), { recursive: true });
        writeFileSync(
            join(b, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', '      model: gpt-5', ''].join('\n'),
        );

        const captured: {
            fsRoot?: string;
            ctxCwd?: string;
            configFileRoot?: string;
            spurConfigExecutor?: string;
        } = {};
        // Isolate from the host global config layer so B's config is the ONLY layer:
        // the loaded spurConfig executor must come from B, never the host.
        const prevSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createNodeFileSystem: (root: string) => {
                captured.fsRoot = root;
                return fakeFs;
            },
            createServerContext: ((_rt: ApplicationRuntime, options: CreateServerContextOptions) => {
                captured.ctxCwd = options.cwd;
                captured.spurConfigExecutor = options.spurConfig?.agent?.executors?.[0]?.name;
                return {};
            }) as unknown as StartServerDeps['createServerContext'],
            resolveConfigFile: (root?: string) => {
                captured.configFileRoot = root;
                return undefined;
            },
        });

        try {
            await startServer({ port: 5004, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: b }, deps);
        } finally {
            if (prevSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', prevSkipGlobal);
            rmSync(b, { recursive: true, force: true });
        }

        expect(captured.fsRoot).toBe(b);
        expect(captured.ctxCwd).toBe(b);
        expect(captured.configFileRoot).toBe(b);
        // The merged config was loaded from B (executor alpha), not the invocation dir.
        expect(captured.spurConfigExecutor).toBe('alpha');
    });

    test('0805 R3: startup drain applies a persisted quota disable before the first workflow launch', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const projectRoot = mkdtempSync(join(tmpdir(), 'spur-0805-r3-'));
        mkdirSync(join(projectRoot, '.spur'), { recursive: true });
        writeFileSync(
            join(projectRoot, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', '      model: gpt-5', ''].join('\n'),
        );
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ctx = createServerContext((await import('./middleware/helpers')).mockRuntime(), {
            cwd: projectRoot,
            fs: createNodeFileSystem(projectRoot),
            dbUrl: ':memory:',
            eventsBus: bus,
        });
        const quotaDb = await ctx.getDb();
        const dao = new AgentExecutorUpdateDao(quotaDb);
        // Persisted while the server was offline: a pending disable observation.
        await dao.recordObservation({
            project_id: projectRoot,
            executor_name: 'alpha',
            observation_id: 'obs-0805-r3',
            observed_at: '2026-02-01T10:00:00.000Z',
            agent: 'omp',
            model: 'gpt-5',
            disabled: true,
        });
        expect(await dao.pendingUpdates()).toHaveLength(1);
        expect(readFileSync(join(projectRoot, '.spur', 'config.yaml'), 'utf8')).not.toContain('disabled: true');

        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];
        const prevProjectsFile = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', join(projectRoot, 'projects.json'));
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createServerContext: () => ctx,
            runNodeApplication: (async (opts: {
                config: unknown;
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                const rt = capturingRuntime(logMessages);
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });

        try {
            await startServer(
                { port: 5005, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: projectRoot },
                deps,
            );

            // The startup drain applied the disable synchronously — the consumer's
            // 30s poll tick cannot have fired inside startServer's composition, so
            // this is the awaited initial drain, not a poll. 0890 R2: the quota
            // disable persists as the classified object form.
            expect(readFileSync(join(projectRoot, '.spur', 'config.yaml'), 'utf8')).toContain('owner: quota');
            expect(await dao.pendingUpdates()).toHaveLength(0);
            const drainLog = logMessages.find((m) => m.msg === 'Agent quota update startup drain complete');
            expect(drainLog?.data?.applied).toBe(1);

            // First workflow dispatch executor-resolution boundary: the workflow
            // launch path (context.ts reloadAgentConfig) reloads the merged config
            // — a fresh load observes the disable without waiting for a poll tick.
            const { loadSpurConfig } = await import('@gobing-ai/spur-config/loader');
            const reloaded = await loadSpurConfig(projectRoot);
            // 0890 R1/R2: read through the single availability reader — the quota
            // disable persists as the classified object form (owner quota).
            expect(
                normalizeExecutorAvailability(reloaded.agent?.executors?.find((e) => e.name === 'alpha')?.disabled),
            ).toEqual({
                disabled: true,
                owner: 'quota',
                since: '2026-02-01T10:00:00.000Z',
                reason: 'agent.quota.exhausted alpha',
            });

            // Exercise the real workflow-launch boundary (createEngineService →
            // reloadAgentConfig → loadSpurConfig) through the server context: a
            // first dispatch admission after the drain resolves cleanly and the
            // reloaded config carries the persisted disable.
            const workflow = ctx.workflowService();
            const paused = await workflow.latestPausedRun();
            expect(paused).toBeNull(); // empty DB, no paused runs — boundary ran once
        } finally {
            if (prevProjectsFile === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', prevProjectsFile);
            quotaDb.close();
            rmSync(projectRoot, { recursive: true, force: true });
        }
    });

    test('0805 R3: an empty pending queue proceeds once (one pass, no startup retry)', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const projectRoot = mkdtempSync(join(tmpdir(), 'spur-0805-r3-empty-'));
        mkdirSync(join(projectRoot, '.spur'), { recursive: true });
        writeFileSync(
            join(projectRoot, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', '      model: gpt-5', ''].join('\n'),
        );
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ctx = createServerContext((await import('./middleware/helpers')).mockRuntime(), {
            cwd: projectRoot,
            fs: createNodeFileSystem(projectRoot),
            dbUrl: ':memory:',
            eventsBus: bus,
        });
        const quotaDb = await ctx.getDb();
        expect(await new AgentExecutorUpdateDao(quotaDb).pendingUpdates()).toHaveLength(0);

        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];
        const prevProjectsFile = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', join(projectRoot, 'projects.json'));
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createServerContext: () => ctx,
            runNodeApplication: (async (opts: {
                config: unknown;
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                const rt = capturingRuntime(logMessages);
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });

        try {
            await startServer(
                { port: 5006, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: projectRoot },
                deps,
            );

            // Empty queue: the single startup pass resolved immediately (no retry
            // loop, no failure), and the server started normally.
            const drainLog = logMessages.find((m) => m.msg === 'Agent quota update startup drain complete');
            expect(drainLog?.data?.applied).toBe(0);
            expect(drainLog?.data?.failed).toBe(0);
            expect(logMessages.some((m) => m.msg === 'Agent quota update startup drain failed')).toBe(false);
        } finally {
            if (prevProjectsFile === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', prevProjectsFile);
            quotaDb.close();
            rmSync(projectRoot, { recursive: true, force: true });
        }
    });

    test('0805 R3: drain failure/deferred is reported and retained without false ack or startup retry', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const projectRoot = mkdtempSync(join(tmpdir(), 'spur-0805-r3-fail-'));
        mkdirSync(join(projectRoot, '.spur'), { recursive: true });
        const configPath = join(projectRoot, '.spur', 'config.yaml');
        writeFileSync(
            configPath,
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', '      model: gpt-5', ''].join('\n'),
        );
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ctx = createServerContext((await import('./middleware/helpers')).mockRuntime(), {
            cwd: projectRoot,
            fs: createNodeFileSystem(projectRoot),
            dbUrl: ':memory:',
            eventsBus: bus,
        });
        const quotaDb = await ctx.getDb();
        const dao = new AgentExecutorUpdateDao(quotaDb);
        await dao.recordObservation({
            project_id: projectRoot,
            executor_name: 'alpha',
            observation_id: 'obs-0805-r3-fail',
            observed_at: '2026-02-01T10:00:00.000Z',
            agent: 'omp',
            model: 'gpt-5',
            disabled: true,
        });
        // Block ONLY the updater's atomic temp write: a directory squatting on the
        // `.config.yaml.tmp-<pid>` path makes the updater fail fast while the real
        // config still loads (same trick as the app-level drain tests).
        const tmpBlocker = join(projectRoot, '.spur', `.${basename(configPath)}.tmp-${process.pid}`);
        mkdirSync(tmpBlocker);

        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];
        const prevProjectsFile = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', join(projectRoot, 'projects.json'));
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createServerContext: () => ctx,
            runNodeApplication: (async (opts: {
                config: unknown;
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                const rt = capturingRuntime(logMessages);
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });

        try {
            // Nonfatal: the server still starts even though the disable apply failed.
            await startServer(
                { port: 5007, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: projectRoot },
                deps,
            );

            const drainLog = logMessages.find((m) => m.msg === 'Agent quota update startup drain complete');
            expect(drainLog?.data?.applied).toBe(0);
            expect(drainLog?.data?.failed).toBe(1);
            expect(drainLog?.data?.deferred).toBe(1);
            // No false ack: the row stays pending, never acknowledged.
            expect(await dao.pendingUpdates()).toHaveLength(1);
            const row = await dao.getUpdate(projectRoot, 'alpha');
            expect(row?.applied_observation_id).toBeNull();
            expect(row?.attempts).toBe(3);
            expect(row?.last_error).toContain('failed to commit config update');
        } finally {
            if (prevProjectsFile === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', prevProjectsFile);
            quotaDb.close();
            rmSync(projectRoot, { recursive: true, force: true });
        }
    });

    test('0805 R3: a thrown startup drain failure is reported and the server still starts', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;

        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: false },
                scheduler: { enabled: false },
            }),
            createServerContext: (() =>
                ({
                    eventBus: () => ({ on: () => {}, off: () => {}, emit: () => {} }),
                    getDb: async () => {
                        throw new Error('db unavailable');
                    },
                    cwd: '/tmp/project-root',
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: (async (opts: {
                config: unknown;
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                const rt = capturingRuntime(logMessages);
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });

        await startServer({ port: 5008, host: '127.0.0.1', openBrowser: false, keepAlive: false }, deps);

        // The thrown drain failure is reported, and the nonfatal policy still lets
        // the server start (no infinite startup retry).
        expect(logMessages.some((m) => m.msg === 'Agent quota update startup drain failed')).toBe(true);
        expect(logMessages.some((m) => m.msg === 'agent quota update consumer started')).toBe(true);
    });

    test('duplicate project check runs before runtime/database boot and reports to the owned parent', async () => {
        let booted = false;
        const originalConnected = Object.getOwnPropertyDescriptor(process, 'connected');
        const originalSend = Object.getOwnPropertyDescriptor(process, 'send');
        const messages: unknown[] = [];
        Object.defineProperty(process, 'connected', { configurable: true, value: true });
        Object.defineProperty(process, 'send', {
            configurable: true,
            value: (message: unknown) => {
                messages.push(message);
                return true;
            },
        });
        try {
            await expect(
                startServer(
                    { port: 5002, host: '127.0.0.1', openBrowser: false, cwd: '/tmp/project' },
                    makeDeps({
                        assertProjectServerAvailable: async (cwd) => {
                            expect(cwd).toBe('/tmp/project');
                            throw new Error('already has a live server');
                        },
                        serverBootstrapConfig: () => {
                            booted = true;
                            throw new Error('must not boot');
                        },
                    }),
                ),
            ).rejects.toThrow('already has a live server');
            expect(booted).toBe(false);
            expect(messages).toEqual([{ type: 'spur.desktop.startup-error', message: 'already has a live server' }]);
        } finally {
            if (originalConnected) Object.defineProperty(process, 'connected', originalConnected);
            else Reflect.deleteProperty(process, 'connected');
            if (originalSend) Object.defineProperty(process, 'send', originalSend);
            else Reflect.deleteProperty(process, 'send');
        }
    });

    for (const event of ['message', 'disconnect'] as const) {
        for (const phase of ['claim', 'runtime', 'callback', 'plugins'] as const) {
            test(`early parent ${event} during ${phase} closes runtime before releasing ownership`, async () => {
                const connected = Object.getOwnPropertyDescriptor(process, 'connected');
                const send = Object.getOwnPropertyDescriptor(process, 'send');
                Object.defineProperty(process, 'connected', { configurable: true, value: true });
                Object.defineProperty(process, 'send', { configurable: true, value: () => true });
                const { sigHandlers } = installProcessMocks();
                const order: string[] = [];
                const cancel = () => sigHandlers[event]?.({ type: 'spur.desktop.shutdown' });
                try {
                    await startServer(
                        { port: 5002, host: '127.0.0.1', openBrowser: false, keepAlive: false },
                        makeDeps({
                            acquireProjectServerOwner: () => ({
                                release() {
                                    order.push('release');
                                },
                            }),
                            assertProjectServerAvailable: async () => {
                                if (phase === 'claim') cancel();
                            },
                            runNodeApplication: (async (opts: { start: (rt: ApplicationRuntime) => Promise<void> }) => {
                                const rt = fakeRuntime();
                                rt.stop = async () => {
                                    order.push('stop');
                                };
                                if (phase === 'runtime') cancel();
                                try {
                                    await opts.start(rt);
                                } catch (error) {
                                    await rt.stop('error');
                                    throw error;
                                }
                                order.push('plugins-complete');
                                if (phase === 'plugins') cancel();
                                return rt;
                            }) as unknown as StartServerDeps['runNodeApplication'],
                            createServerContext: (() => ({
                                cwd: '/tmp/project',
                                closeDb: async () => {
                                    order.push('context-close');
                                },
                                eventBus: () => new EventBus(),
                                getDb: async () => {
                                    if (phase === 'callback') cancel();
                                    throw new Error('empty test DB');
                                },
                                supervisor: () => ({
                                    stopAll: async () => {
                                        order.push('services-stop');
                                    },
                                }),
                            })) as unknown as StartServerDeps['createServerContext'],
                        }),
                    );
                    expect(order).toEqual(
                        phase === 'claim'
                            ? ['release']
                            : phase === 'runtime'
                              ? ['stop', 'release']
                              : phase === 'callback'
                                ? ['services-stop', 'stop', 'context-close', 'release']
                                : ['plugins-complete', 'services-stop', 'stop', 'context-close', 'release'],
                    );
                    expect(sigHandlers.message).toBeUndefined();
                    expect(sigHandlers.disconnect).toBeUndefined();
                } finally {
                    if (connected) Object.defineProperty(process, 'connected', connected);
                    else Reflect.deleteProperty(process, 'connected');
                    if (send) Object.defineProperty(process, 'send', send);
                    else Reflect.deleteProperty(process, 'send');
                }
            });
        }
    }

    test('writes are refused while services drain, reads still answer', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        let handler: ((req: Request) => Response | Promise<Response>) | undefined;
        Bun.serve = ((opts: { fetch: typeof handler }) => {
            handler = opts.fetch;
            return { stop: () => {} };
        }) as unknown as typeof Bun.serve;
        const send = async (method: string) =>
            (await handler?.(new Request('http://127.0.0.1:5003/api/health', { method })))?.status;
        const drained: Array<number | undefined> = [];
        await startServer(
            { port: 5003, host: '127.0.0.1', openBrowser: false, keepAlive: false },
            makeDeps({
                createServerContext: (() => ({
                    cwd: '/tmp/project',
                    eventBus: () => new EventBus(),
                    supervisor: () => ({
                        stopAll: async () => {
                            drained.push(await send('POST'), await send('GET'));
                        },
                    }),
                })) as unknown as StartServerDeps['createServerContext'],
            }),
        );
        const before = [await send('POST'), await send('GET')];
        sigHandlers.SIGTERM?.();
        await exitCalled;
        expect(before[0]).not.toBe(503);
        expect(drained).toEqual([503, before[1]]);
    });

    test('a later runtime plugin failure drains callback services before releasing ownership', async () => {
        const { sigHandlers } = installProcessMocks();
        const order: string[] = [];
        const failure = new Error('scheduler startup failed');
        Bun.serve = (() => ({ stop: () => order.push('listener-stop') })) as unknown as typeof Bun.serve;
        const lookup = spyOn(ProjectRegistry.prototype, 'getByPath').mockResolvedValue(undefined);
        const register = spyOn(ProjectRegistry.prototype, 'upsert').mockImplementation(async (entry) => {
            order.push('registry-upsert');
            return { ...entry, port: entry.port ?? 0 };
        });
        const clear = spyOn(ProjectRegistry.prototype, 'setPort').mockImplementation(async (_cwd, port) => {
            expect(port).toBe(0);
            order.push('registry-clear');
            return true;
        });
        try {
            await expect(
                startServer(
                    { port: 5002, host: '127.0.0.1', openBrowser: false, keepAlive: false },
                    makeDeps({
                        acquireProjectServerOwner: () => ({ release: () => order.push('owner-release') }),
                        runNodeApplication: (async (opts: { start: (rt: ApplicationRuntime) => Promise<void> }) => {
                            const rt = fakeRuntime();
                            rt.stop = async () => {
                                order.push('runtime-stop');
                            };
                            await opts.start(rt);
                            // The upstream scheduler starts after the user callback and
                            // tears down its plugins before a fail-fast rejection.
                            order.push('scheduler-failure');
                            await rt.stop('error');
                            throw failure;
                        }) as unknown as StartServerDeps['runNodeApplication'],
                        createServerContext: (() => ({
                            cwd: '/tmp/project',
                            eventBus: () => {
                                throw new Error('events disabled in fixture');
                            },
                            closeDb: async () => {
                                order.push('context-close');
                            },
                            supervisor: () => ({
                                stopAll: async () => {
                                    order.push('supervisor-stop');
                                },
                            }),
                        })) as unknown as StartServerDeps['createServerContext'],
                    }),
                ),
            ).rejects.toBe(failure);
            expect(order).toEqual([
                'registry-upsert',
                'scheduler-failure',
                'runtime-stop',
                'registry-clear',
                'supervisor-stop',
                'listener-stop',
                'context-close',
                'owner-release',
            ]);
            expect(sigHandlers.SIGINT).toBeUndefined();
            expect(sigHandlers.SIGTERM).toBeUndefined();
        } finally {
            lookup.mockRestore();
            register.mockRestore();
            clear.mockRestore();
        }
    });

    test('an already disconnected IPC parent cancels before claiming or booting', async () => {
        const connected = Object.getOwnPropertyDescriptor(process, 'connected');
        const send = Object.getOwnPropertyDescriptor(process, 'send');
        Object.defineProperty(process, 'connected', { configurable: true, value: false });
        Object.defineProperty(process, 'send', { configurable: true, value: () => true });
        const { sigHandlers } = installProcessMocks();
        try {
            await startServer(
                { port: 5002, host: '127.0.0.1', openBrowser: false },
                makeDeps({
                    acquireProjectServerOwner: () => {
                        throw new Error('must not claim');
                    },
                }),
            );
            expect(sigHandlers.message).toBeUndefined();
            expect(sigHandlers.disconnect).toBeUndefined();
        } finally {
            if (connected) Object.defineProperty(process, 'connected', connected);
            else Reflect.deleteProperty(process, 'connected');
            if (send) Object.defineProperty(process, 'send', send);
            else Reflect.deleteProperty(process, 'send');
        }
    });

    test('owned parent IPC shuts down gracefully and ignores other messages', async () => {
        const original = Object.getOwnPropertyDescriptor(process, 'connected');
        const originalSend = Object.getOwnPropertyDescriptor(process, 'send');
        Object.defineProperty(process, 'send', { configurable: true, value: () => true });
        Object.defineProperty(process, 'connected', { configurable: true, value: true });
        try {
            const { sigHandlers, exitCodes, exitCalled } = installProcessMocks();
            let drained = false;
            const logs: { msg: string; data?: Record<string, unknown> }[] = [];
            await startServer(
                { port: 5002, host: '127.0.0.1', openBrowser: false, keepAlive: false },
                makeDeps({
                    runNodeApplication: runNodeApplicationWith(() => fakeRuntime(logs)),
                    createServerContext: (() => ({
                        supervisor: () => ({
                            stopAll: async () => {
                                drained = true;
                            },
                        }),
                    })) as unknown as StartServerDeps['createServerContext'],
                }),
            );
            expect(sigHandlers.message).toBeDefined();
            sigHandlers.message?.(null);
            sigHandlers.message?.({ type: 'unrecognized' });
            expect(exitCodes).toEqual([]);
            sigHandlers.message?.({ type: 'spur.desktop.shutdown' });
            await exitCalled;
            expect(drained).toBe(true);
            expect(exitCodes).toEqual([0]);
            expect(sigHandlers.message).toBeUndefined();
            expect(logs.some((row) => row.data?.signal === 'desktop-ipc')).toBe(true);
        } finally {
            if (original) Object.defineProperty(process, 'connected', original);
            else Reflect.deleteProperty(process, 'connected');
            if (originalSend) Object.defineProperty(process, 'send', originalSend);
            else Reflect.deleteProperty(process, 'send');
        }
    });

    test('SIGTERM shutdown path and concurrent double-signal latch', async () => {
        // WHY: onSigTerm was unhit (line 446); concurrent second signal must hit
        // the shuttingDown early-return so process.exit runs only once.
        const { sigHandlers, exitCodes, exitCalled } = installProcessMocks();
        let stopAllCalls = 0;
        const logMessages: { msg: string; data?: Record<string, unknown> }[] = [];

        Bun.serve = (() => ({
            stop: () => {},
            port: 5002,
        })) as unknown as typeof Bun.serve;

        const runtimeWithWarn = (): ApplicationRuntime => {
            const rt = fakeRuntime(logMessages);
            rt.logger.warn = (msg: string, data?: Record<string, unknown>) => {
                logMessages.push({ msg, data });
            };
            return rt;
        };

        await startServer(
            { port: 5002, host: '127.0.0.1', openBrowser: false, keepAlive: false },
            makeDeps({
                runNodeApplication: (async (opts: {
                    config: unknown;
                    start: (rt: ApplicationRuntime) => Promise<void>;
                }) => {
                    const rt = runtimeWithWarn();
                    await opts.start(rt);
                    return rt;
                }) as unknown as StartServerDeps['runNodeApplication'],
                createServerContext: (() =>
                    ({
                        supervisor: () => ({
                            stopAll: async () => {
                                stopAllCalls += 1;
                                throw new Error('supervisor already drained');
                            },
                        }),
                    }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            }),
        );

        const sigterm = sigHandlers.SIGTERM;
        const sigint = sigHandlers.SIGINT;
        if (!sigterm || !sigint) throw new Error('signal handlers not registered');

        // Fire both synchronously: first starts shutdown (sets latch), second
        // exercises the early return without a second process.exit.
        sigterm();
        sigint();
        await exitCalled;

        expect(exitCodes).toEqual([0]);
        expect(stopAllCalls).toBe(1);
        expect(logMessages.some((m) => m.msg === 'Shutting down server' && m.data?.signal === 'SIGTERM')).toBe(true);
        expect(logMessages.some((m) => m.msg === 'Supervisor shutdown error')).toBe(true);
    });

    test('runTaskActionJob / runFeatureActionJob use ctx.agentService when default factory is kept', async () => {
        // Hits the default-createAgentService branch (ctx.agentService()) and the
        // production output write/error sinks (invoked via a custom factory).
        let agentRunCalls = 0;
        const ctx = {
            cwd: '/tmp/spur-workspace',
            eventBus: () => ({ emit: () => {}, on: () => {}, off: () => {} }),
            agentService: () => ({
                run: async () => {
                    agentRunCalls += 1;
                    return 0;
                },
            }),
        } as unknown as ServerContext;

        await runTaskActionJob(ctx, {}, { wbs: '0001', action: 'run', command: '/sp:dev-run 0001' });
        await runFeatureActionJob(
            ctx,
            {},
            {
                featureId: 'F1',
                action: 'plan',
                command: '/sp:dev-plan "Plan existing feature F1" --feature F1 --auto',
            },
        );
        expect(agentRunCalls).toBe(2);

        const writes: string[] = [];
        const errors: string[] = [];
        await runTaskActionJob(
            { cwd: '/tmp/w', eventBus: () => ({ emit: () => {} }) } as unknown as ServerContext,
            {},
            { wbs: '0003', action: 'run', command: '/sp:dev-run 0003' },
            (options) => ({
                run: async () => {
                    // Call the production empty sinks passed into createAgentService.
                    options.output.write('out');
                    options.output.error('err');
                    writes.push('out');
                    errors.push('err');
                    return 0;
                },
            }),
        );
        expect(writes).toEqual(['out']);
        expect(errors).toEqual(['err']);
    });

    test('starts the queue worker when jobqueue is enabled and stops it before server close', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const order: string[] = [];
        const artifact = join(HERMETIC_ROOT, 'queued-command-proof.txt');
        const command = `printf queue-proof > ${$.escape(artifact)}`;
        const queueEvents: Array<{ name: string; payload: unknown }> = [];

        Bun.serve = (() => ({
            stop: () => {
                order.push('server.stop');
            },
        })) as unknown as typeof Bun.serve;

        const registeredHandlers: Record<string, (payload?: unknown) => Promise<void>> = {};
        let pruneCallCount: number | undefined;
        const pollDb = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(pollDb);
        const queueConsumer = {
            register: (type: string, handler: (payload?: unknown) => Promise<void>) => {
                registeredHandlers[type] = handler;
            },
            start: async () => {
                order.push('worker.start');
            },
            stop: async () => {
                order.push('worker.stop');
            },
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };

        const dao = new RunDao(pollDb);
        const capacity = await dao.open({ status: 'paused' });
        const payload = { runId: capacity.id, state: 'verify', generation: 1, owner: null, probeIndex: 1 };
        await dao.mergeMetadata(capacity.id, {
            resourcePreflight: {
                state: payload.state,
                generation: 1,
                probes: 1,
                status: 'waiting',
                dueAt: new Date(0).toISOString(),
            },
        });
        const resumes: unknown[] = [];

        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: true },
            }),
            createServerContext: (() =>
                ({
                    cwd: HERMETIC_ROOT,
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => pollDb,
                    workflowService: () => ({
                        continuePaused: async (runId: string, options: unknown) => {
                            resumes.push({ runId, options });
                        },
                    }),
                    systemEventDao: async () => ({
                        pruneQuotas: async () => {
                            pruneCallCount = 10_000;
                        },
                    }),
                    eventBus: () => ({
                        emit: (name: string, payload: unknown) => queueEvents.push({ name, payload }),
                        on: () => {},
                        off: () => {},
                    }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() => {
                const rt = fakeRuntime(undefined, {
                    enabled: true,
                    adapter: recordingScheduler(order).adapter,
                    jobs: [{ name: 'queue-proof', command, intervalMinutes: 5, timeoutMs: 5_000 }],
                });
                rt.stop = (async () => {
                    order.push('runtime.stop');
                }) as ApplicationRuntime['stop'];
                return rt;
            }),
        });

        await startServer(
            {
                port: 5001,
                host: '127.0.0.1',
                openBrowser: false,
                keepAlive: false,
                jobWorkerStartDelayMs: 0,
                spurInvocation: ['bun', 'spur.ts'],
            },
            deps,
        );
        // Deferred start (Sep 2026): the worker start is armed on a post-listen
        // timer; with delay 0 the next macrotask runs it.
        await new Promise((resolve) => setTimeout(resolve, 20));

        // Scheduler start/stop are absent: the upstream runtime owns both (0734 R4).
        expect(order).toEqual(['worker.start']);
        await registeredHandlers['system-events-prune']?.();
        await registeredHandlers.smoke?.();
        expect(pruneCallCount).toBe(10_000);
        expect(registeredHandlers[TASK_ACTION_JOB]).toBeDefined();
        await expect(registeredHandlers[TASK_ACTION_JOB]?.({ wbs: '0001', action: 'run' })).rejects.toThrow(
            'Invalid task-action payload: missing command',
        );
        expect(registeredHandlers[FEATURE_ACTION_JOB]).toBeDefined();
        await expect(registeredHandlers[FEATURE_ACTION_JOB]?.({})).rejects.toThrow();
        expect(registeredHandlers[HISTORY_REFRESH_JOB]).toBeDefined();
        // Recover a persisted wait on startup and deliver its wake twice.
        expect(
            await pollDb.queryFirst<{ count: number }>('SELECT COUNT(*) AS count FROM queue_jobs WHERE type = ?', [
                RESOURCE_PREFLIGHT_WAKE_JOB,
            ]),
        ).toEqual({ count: 1 });
        const capacityWake = registeredHandlers[RESOURCE_PREFLIGHT_WAKE_JOB];
        await capacityWake?.({ payload: {} });
        await Promise.all([capacityWake?.({ payload }), capacityWake?.({ payload })]);
        expect(resumes).toEqual([
            { runId: capacity.id, options: { expectedPreflight: { generation: 1, owner: expect.any(String) } } },
        ]);
        // Stale poll deliveries must complete harmlessly after a run disappears.
        const poll = registeredHandlers[EXTERNAL_JOB_POLL_JOB];
        expect(poll).toBeDefined();
        await expect(poll?.({ payload: {} })).resolves.toBeUndefined();
        await expect(
            poll?.({ payload: { runId: 'missing-run', key: 'missing-job', pollIndex: 0 } }),
        ).resolves.toBeUndefined();
        const run = await new RunDao(pollDb).open({ status: 'paused' });
        const store = new ExternalJobStore(async () => pollDb);
        await store.put(run.id, {
            node: 'render',
            id: 'job',
            attempt: 1,
            provider: 'test',
            jobId: 'j-1',
            key: 'render:job',
            submittedAt: new Date().toISOString(),
            state: 'running',
            progress: null,
            message: null,
            lastPolledAt: null,
            terminalAt: null,
            cancel: null,
            commandTimeoutMs: 1000,
            wait: 'daemon',
            status: { argv: ['test-job', 'status', '{jobId}'] },
            poll: {
                intervalMs: 10,
                backoff: 2,
                maxIntervalMs: 40,
                deadlineMs: 60000,
                commandTimeoutMs: 1000,
                outputKeys: {},
            },
        });
        const execute = spyOn(NodeProcessExecutor.prototype, 'run').mockResolvedValue({
            command: 'test-job',
            args: [],
            durationMs: 1,
            exitCode: 0,
            stdout: '{"state":"running"}',
            stderr: '',
        });
        try {
            // A quota wake with no matching wait record (manual continue, malformed row) starts nothing.
            const wake = registeredHandlers[QUOTA_WAIT_JOB];
            await expect(wake?.({ payload: {} })).resolves.toBeUndefined();
            await expect(
                wake?.({ payload: { runId: 'gone-run', state: 'implement', until: '2026-01-01T00:00:00.000Z' } }),
            ).resolves.toBeUndefined();
            expect(execute).not.toHaveBeenCalled();
            await poll?.({ payload: { runId: run.id, key: 'render:job', pollIndex: 0 } });
            expect(await store.get(run.id, 'render:job')).toMatchObject({ state: 'running' });
            expect(
                await pollDb.queryFirst<{ count: number }>('SELECT COUNT(*) AS count FROM queue_jobs WHERE type = ?', [
                    EXTERNAL_JOB_POLL_JOB,
                ]),
            ).toEqual({ count: 1 });
            execute.mockResolvedValue({
                command: 'test-job',
                args: [],
                durationMs: 1,
                exitCode: 0,
                stdout: '{"state":"succeeded"}',
                stderr: '',
            });
            await poll?.({ payload: { runId: run.id, key: 'render:job', pollIndex: 1 } });
            expect(await store.get(run.id, 'render:job')).toMatchObject({ state: 'succeeded' });
            expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({
                command: 'bun',
                // `--answer yes` clears the headless-continue guard; without it the child exits 2 unresumed.
                args: ['spur.ts', 'workflow', 'continue', run.id, '--async', '--yes', '--answer', 'yes', '--json'],
            });

            // A child resume that exits nonzero fails the row loudly instead of stranding the run.
            const stranded = await new RunDao(pollDb).open({ status: 'paused' });
            const record = await store.get(run.id, 'render:job');
            if (record === null || record === undefined) throw new Error('render:job record missing');
            await store.put(stranded.id, { ...record, state: 'running' });
            execute.mockImplementation(async (options) => ({
                command: options.command,
                args: options.args ?? [],
                durationMs: 1,
                exitCode: options.args?.includes('continue') === true ? 2 : 0,
                stdout: '{"state":"succeeded"}',
                stderr: options.args?.includes('continue') === true ? 'refused' : '',
            }));
            await expect(poll?.({ payload: { runId: stranded.id, key: 'render:job', pollIndex: 1 } })).rejects.toThrow(
                'refused',
            );
            // The queue retries it: still an error, never a clean completion that hides the stranded run.
            await expect(poll?.({ payload: { runId: stranded.id, key: 'render:job', pollIndex: 1 } })).rejects.toThrow(
                'was not resumed',
            );
        } finally {
            execute.mockRestore();
        }
        // Task 0734: the configured-job handler runs commands in the worker, not
        // the scheduler tick, so it must be registered alongside the built-ins.
        expect(registeredHandlers[SCHEDULER_CUSTOM_JOB]).toBeDefined();
        // The registry hands the whole Job through, so the payload is nested.
        await expect(registeredHandlers[SCHEDULER_CUSTOM_JOB]?.({ payload: { name: 'x' } })).rejects.toThrow(
            'scheduler.custom payload for "x" must carry a non-empty command string',
        );
        await registeredHandlers[SCHEDULER_CUSTOM_JOB]?.({
            id: 'queue-proof-job',
            type: SCHEDULER_CUSTOM_JOB,
            payload: { name: 'queue-proof', command },
        });
        expect(readFileSync(artifact, 'utf8')).toBe('queue-proof');
        expect(queueEvents).toContainEqual({
            name: 'queue.job.started',
            payload: {
                jobId: 'queue-proof-job',
                type: SCHEDULER_CUSTOM_JOB,
                entityId: 'queue-proof-job',
                name: 'queue-proof',
                severity: 'info',
            },
        });
        const sigint = sigHandlers.SIGINT;
        if (!sigint) throw new Error('SIGINT handler not registered');
        sigint();
        await exitCalled;
        expect(order).toEqual(['worker.start', 'worker.stop', 'server.stop', 'runtime.stop']);
        await pollDb.close();
    });

    test('job worker never runs during boot: shutdown before the start delay skips it entirely (Sep 2026)', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const order: string[] = [];

        Bun.serve = (() => ({
            stop: () => {
                order.push('server.stop');
            },
        })) as unknown as typeof Bun.serve;

        const queueConsumer = {
            register: () => {},
            start: async () => {
                order.push('worker.start');
            },
            stop: async () => {
                order.push('worker.stop');
            },
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };

        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: false },
            }),
            createServerContext: (() =>
                ({
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => {
                        throw new Error('boot must not touch the DB for the jobqueue');
                    },
                    eventBus: () => ({ emit: () => {}, on: () => {}, off: () => {} }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() => {
                const rt = fakeRuntime();
                rt.stop = (async () => {
                    order.push('runtime.stop');
                }) as ApplicationRuntime['stop'];
                return rt;
            }),
        });

        // No jobWorkerStartDelayMs: the production default (30s) applies. The
        // worker — and its startup orphan sweep with its SQLite writes — must
        // never run before the delay elapses, and shutdown must disarm the timer.
        await startServer({ port: 5001, host: '127.0.0.1', openBrowser: false, keepAlive: false }, deps);
        expect(order).toEqual([]);
        const sigint = sigHandlers.SIGINT;
        if (!sigint) throw new Error('SIGINT handler not registered');
        sigint();
        await exitCalled;
        // Only listener + runtime teardown ran: no worker.start/stop, no sweep.
        expect(order).toEqual(['server.stop', 'runtime.stop']);
    });

    test('registerSchedulerEntries enqueues built-in prune and smoke jobs and emits scheduler events', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown) => {
                    enqueued.push({ type, payload });
                    return `${type}-id`;
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;

        registerSchedulerEntries(scheduler, ctx);
        // 1134 R5: the observation-refresh entry is registered last (after configured jobs).
        expect(registered).toHaveLength(3);
        expect(registered[2]?.cron).toBe('0 * * * *');
        await registered[0]?.action(tickCtx);
        await registered[1]?.action(tickCtx);

        expect(enqueued.map((job) => job.type)).toEqual(['system-events-prune', 'smoke']);
        expect(emitted).toHaveLength(2);
        expect(emitted.every((e) => e.name === 'scheduler.job.executed')).toBe(true);
        // SchedulerJobExecutedDetail contract: { name, durationMs, error? } —
        // built-in entries additionally carry the registration-stamped action label.
        const successPayload = emitted[0]?.payload as Record<string, unknown>;
        expect(successPayload).toMatchObject({
            name: 'system-events-prune',
            action: 'prune system_events to retention quotas',
        });
        expect(successPayload).not.toHaveProperty('kind');
        expect(successPayload).not.toHaveProperty('cron');
        expect(successPayload).not.toHaveProperty('error');
        expect(typeof successPayload.durationMs).toBe('number');
        const smokePayload = emitted[1]?.payload as Record<string, unknown>;
        expect(smokePayload).toMatchObject({
            name: 'smoke',
            action: 'scheduler/worker pipeline heartbeat',
        });
    });

    test('the observation-refresh entry drains, reports and makes zero provider calls (1134 R5)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const cwd = mkdtempSync(join(tmpdir(), 'spur-1134-serve-'));
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        writeFileSync(
            join(cwd, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: omp', ''].join('\n'),
        );
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const ctx = {
                getDb: async () => db,
                cwd,
                spurConfig: null,
                eventBus: () => ({
                    emit: (name: string, payload: unknown) => {
                        emitted.push({ name, payload });
                    },
                }),
                jobQueue: async () => ({ enqueue: async () => 'id' }),
            } as unknown as ServerContext;
            registerSchedulerEntries(scheduler, ctx);
            const refresh = registered.at(-1);
            expect(refresh?.cron).toBe('0 * * * *');

            await refresh?.action(tickCtx);

            const payload = emitted
                .map((entry) => entry.payload as { name: string; summary?: Record<string, unknown> })
                .find((entry) => entry.summary !== undefined);
            expect(emitted.map((entry) => entry.name)).toContain('scheduler.job.executed');
            expect(payload?.name).toBe('observation-refresh');
            expect(payload?.summary).toMatchObject({ applied: 0, expired: 0, failed: 0, providerRequests: 0 });
            // Zero provider requests is structural: the job holds no provider seam at all.
            expect(Object.keys(payload?.summary ?? {})).not.toContain('providers');
        } finally {
            removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('registerSchedulerEntries registers no built-in history refresh entry (task 0750)', () => {
        // The interval refresh is no longer a built-in gated by
        // `history.refresh.schedule_minutes`; periodic execution is declared as a
        // `bootstrap.scheduler.jobs` entry like any other. Built-ins are the prune,
        // smoke and (task 1134) observation-refresh entries, regardless of project config.
        const registered: Array<{ cron: string }> = [];
        const scheduler = {
            register: (cron: string) => {
                registered.push({ cron });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            jobQueue: async () => ({ enqueue: async () => 'id' }),
            eventBus: () => ({ emit: async () => {} }),
        } as unknown as ServerContext;

        registerSchedulerEntries(scheduler, ctx);
        expect(registered.map((r) => r.cron)).toEqual(['300000', '600000', '0 * * * *']);
    });

    test('registerSchedulerEntries leaves built-ins alone for an empty configured jobs list (task 0734)', () => {
        const registered: Array<{ cron: string }> = [];
        const scheduler = {
            register: (cron: string) => {
                registered.push({ cron });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            jobQueue: async () => ({ enqueue: async () => 'id' }),
            eventBus: () => ({ emit: async () => {} }),
        } as unknown as ServerContext;

        registerSchedulerEntries(scheduler, ctx, []);
        expect(registered.map((r) => r.cron)).toEqual(['300000', '600000', '0 * * * *']);
    });

    test('registerSchedulerEntries registers configured jobs with exact schedules, names and payloads (task 0734)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown) => {
                    enqueued.push({ type, payload });
                    return `${type}-id`;
                },
            }),
            getDb: async () => ({
                queryFirst: async () => undefined,
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;
        const jobs: readonly SchedulerJobConfig[] = [
            { name: 'nightly-import', command: 'bun run load-history', cron: '30 2 * * *' },
            { name: 'hourly-analyze', command: 'spur history analyze', intervalMinutes: 60 },
        ];

        registerSchedulerEntries(scheduler, ctx, jobs);

        // Cron passes through verbatim; the interval form converts to milliseconds.
        expect(registered.map((r) => r.cron)).toEqual(['300000', '600000', '30 2 * * *', '3600000', '0 * * * *']);

        await registered[2]?.action(tickCtx);
        await registered[3]?.action(tickCtx);

        // The tick only enqueues — the command itself never runs in the scheduler.
        expect(enqueued).toEqual([
            { type: SCHEDULER_CUSTOM_JOB, payload: { name: 'nightly-import', command: 'bun run load-history' } },
            { type: SCHEDULER_CUSTOM_JOB, payload: { name: 'hourly-analyze', command: 'spur history analyze' } },
        ]);
        expect(emitted.map((e) => e.name)).toEqual(['scheduler.job.executed', 'scheduler.job.executed']);
        expect(emitted.map((e) => (e.payload as { name: string }).name)).toEqual([
            `${SCHEDULER_CUSTOM_JOB}:nightly-import`,
            `${SCHEDULER_CUSTOM_JOB}:hourly-analyze`,
        ]);
    });

    test('registerSchedulerEntries captures error on failure and re-throws after emitting', async () => {
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const handlers: Array<ScheduledAction> = [];
        const ctxFailing = {
            jobQueue: async () => ({
                enqueue: async () => {
                    throw new Error('timeout');
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;
        registerSchedulerEntries(
            {
                register: (_cron: string, action: ScheduledAction) => handlers.push(action),
                start: async () => {},
                stop: async () => {},
            } as never,
            ctxFailing,
        );

        // The first registered handler is the prune job; it enqueues, which throws.
        await expect(handlers[0]?.(tickCtx)).rejects.toThrow('timeout');
        expect(emitted).toHaveLength(1);
        const failPayload = emitted[0]?.payload as Record<string, unknown>;
        expect(failPayload.name).toBe('system-events-prune');
        expect(failPayload.error).toContain('timeout');
        expect(typeof failPayload.durationMs).toBe('number');
    });

    test('registerSchedulerEntries skips enqueue when a same-named job is still active (single-flight)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        // Task 0863: the single-flight is the queue_jobs unique index, so the fake
        // queue models the constraint — the active row makes the INSERT fail.
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown) => {
                    if ((payload as { name?: string }).name === 'history-refresh') {
                        throw schedulerCustomActiveConflict('history-refresh');
                    }
                    enqueued.push({ type, payload });
                    return `${type}-id`;
                },
            }),
            // Only the conflict path reads the active row.
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'history-refresh') {
                        return { id: 'existing-active-1' };
                    }
                    return undefined;
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;
        const jobs: readonly SchedulerJobConfig[] = [
            { name: 'history-refresh', cron: '*/15 7-23 * * *', command: 'bun apps/cli/src/index.ts history daily' },
            { name: 'nightly-import', command: 'bun run load-history', cron: '30 2 * * *' },
        ];

        registerSchedulerEntries(scheduler, ctx, jobs);
        // Registered after the two built-ins.
        await registered[2]?.action(tickCtx); // history-refresh → skipped
        await registered[3]?.action(tickCtx); // nightly-import → enqueued

        expect(enqueued).toEqual([
            { type: SCHEDULER_CUSTOM_JOB, payload: { name: 'nightly-import', command: 'bun run load-history' } },
        ]);
        const skipPayload = emitted.map((e) => e.payload as Record<string, unknown>).find((p) => p.skipped === true);
        expect(skipPayload?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:history-refresh`);
        expect(String(skipPayload?.reason)).toContain('existing-active-1');
    });

    test('registerSchedulerEntries sweeps a stale processing row and re-enqueues with maxRetries 1 (task 0803 R3/R4)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown; options?: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const updates: Array<{ sql: string; params: unknown[] }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        // The active row makes the tick's INSERT conflict; the sweep clears it so the
        // same tick's retry can enqueue (task 0863 + 0803 R4).
        let activeRow = true;
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown, options?: unknown) => {
                    if (activeRow) throw schedulerCustomActiveConflict('history-refresh');
                    enqueued.push({ type, payload, options });
                    return `${type}-id`;
                },
            }),
            // A processing row whose activity is far older than the 60000ms threshold.
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'history-refresh') {
                        return { id: 'stale-1', status: 'processing', processing_at: 1000, updated_at: 1000 };
                    }
                    if (sql.includes('changes()')) return { n: 1 };
                    return undefined;
                },
                run: async (sql: string, ...params: unknown[]) => {
                    updates.push({ sql, params });
                    if (sql.includes('processing_at = NULL')) activeRow = false;
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;

        registerSchedulerEntries(
            scheduler,
            ctx,
            [{ name: 'history-refresh', cron: '*/15 7-23 * * *', command: 'bun apps/cli/src/index.ts history daily' }],
            { timeoutMs: 60_000 },
        );
        await registered[2]?.action(tickCtx);

        // The stale row was failed in place with the watchdog reason. The sweep threshold is the
        // job's 60000ms budget plus the 5000ms default kill grace (task 0806 R3), so a watchdog
        // kill still inside its escalation window is not double-swept by the same tick.
        expect(updates).toHaveLength(1);
        expect(String(updates[0]?.params[0])).toContain('age-sweep: processing exceeded 65000ms');
        expect(updates[0]?.sql).toContain('processing_at = NULL');
        // The same tick enqueues a fresh job, with ONE attempt — not the default retry policy.
        expect(enqueued).toEqual([
            {
                type: SCHEDULER_CUSTOM_JOB,
                // Task 0806 R6: the re-enqueued configured history job carries the exclusive
                // producer key so an overlapping configured importer fails its own attempt.
                payload: {
                    name: 'history-refresh',
                    command: 'bun apps/cli/src/index.ts history daily',
                    exclusiveKey: 'history-daily',
                },
                options: { maxRetries: 1 },
            },
        ]);
        const swept = emitted.map((e) => e.payload as Record<string, unknown>).find((p) => p.swept === true);
        expect(swept?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:history-refresh`);
        expect(swept?.severity).toBe('info');
        expect(String(swept?.reason)).toContain('age-sweep');
    });

    test('a declared job timeoutMs (not only the env override) drives the sweep threshold', async () => {
        // The declared policy must reach the CHILD side, not just the tick. Without the
        // declared layer the global 600000ms default would put the sweep at 605000ms —
        // 7.5x the deadline the operator declared for this job.
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const updates: Array<{ sql: string; params: unknown[] }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            // The conflict is what routes the tick into the sweep path.
            jobQueue: async () => ({
                enqueue: async () => {
                    throw schedulerCustomActiveConflict('history-refresh');
                },
            }),
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'history-refresh') {
                        return { id: 'stale-1', status: 'processing', processing_at: 1000, updated_at: 1000 };
                    }
                    if (sql.includes('changes()')) return { n: 1 };
                    return undefined;
                },
                run: async (sql: string, ...params: unknown[]) => {
                    updates.push({ sql, params });
                },
            }),
            eventBus: () => ({ emit: () => {} }),
        } as unknown as ServerContext;

        registerSchedulerEntries(
            scheduler,
            ctx,
            [
                {
                    name: 'history-refresh',
                    cron: '*/15 7-23 * * *',
                    command: 'bun apps/cli/src/index.ts history daily',
                    timeoutMs: 60_000,
                },
            ],
            // No deps override: the 600000ms global default is the fallback layer.
        );
        await registered[2]?.action(tickCtx);

        expect(updates).toHaveLength(1);
        expect(String(updates[0]?.params[0])).toContain('age-sweep: processing exceeded 65000ms');
    });

    test('registerSchedulerEntries tolerates a post-sweep enqueue conflict from a concurrent tick (task 0863)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const updates: Array<{ sql: string; params: unknown[] }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        // Every enqueue conflicts — even after the sweep, a third daemon wins the fresh
        // insert. The tick must settle as swept + skipped, never throw.
        const ctx = {
            jobQueue: async () => ({
                enqueue: async () => {
                    throw schedulerCustomActiveConflict('history-refresh');
                },
            }),
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'history-refresh') {
                        return { id: 'stale-1', status: 'processing', processing_at: 1000, updated_at: 1000 };
                    }
                    if (sql.includes('changes()')) return { n: 1 };
                    return undefined;
                },
                run: async (sql: string, ...params: unknown[]) => {
                    updates.push({ sql, params });
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;

        registerSchedulerEntries(
            scheduler,
            ctx,
            [{ name: 'history-refresh', cron: '*/15 7-23 * * *', command: 'bun apps/cli/src/index.ts history daily' }],
            { timeoutMs: 60_000 },
        );
        await registered[2]?.action(tickCtx);

        expect(updates).toHaveLength(1);
        const payloads = emitted.map((e) => e.payload as Record<string, unknown>);
        expect(payloads.find((p) => p.swept === true)?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:history-refresh`);
        const skipped = payloads.find((p) => p.skipped === true);
        expect(skipped?.severity).toBe('info');
        expect(String(skipped?.reason)).toContain('post-sweep');
    });

    test('registerSchedulerEntries never age-sweeps an explicit-unlimited job (task 0813 R2)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown; options?: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const updates: Array<{ sql: string; params: unknown[] }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown, options?: unknown) => {
                    if ((payload as { name?: string }).name === 'slow-unlimited') {
                        throw schedulerCustomActiveConflict('slow-unlimited');
                    }
                    enqueued.push({ type, payload, options });
                    return `${type}-id`;
                },
            }),
            // A processing row far older than any finite threshold would be.
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'slow-unlimited') {
                        return { id: 'stale-2', status: 'processing', processing_at: 1000, updated_at: 1000 };
                    }
                    if (sql.includes('changes()')) return { n: 1 };
                    return undefined;
                },
                run: async (sql: string, ...params: unknown[]) => {
                    updates.push({ sql, params });
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;

        registerSchedulerEntries(
            scheduler,
            ctx,
            [{ name: 'slow-unlimited', cron: '*/15 7-23 * * *', command: 'bun apps/cli/src/index.ts slow' }],
            // Explicit `null` = unlimited (0813 R2): must survive the option chain
            // (`!== undefined`, never `??`) and disable age sweeping entirely.
            { timeoutMs: null },
        );
        await registered[2]?.action(tickCtx);

        // No sweep update, no re-enqueue — the unlimited row keeps the single-flight skip.
        expect(updates).toEqual([]);
        expect(enqueued).toEqual([]);
        const skipped = emitted.map((e) => e.payload as Record<string, unknown>).find((p) => p.skipped === true);
        expect(skipped?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:slow-unlimited`);
    });

    test('registerSchedulerEntries keeps the single-flight skip for a young processing row (task 0803 R4)', async () => {
        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const enqueued: Array<{ type: string; payload: unknown; options?: unknown }> = [];
        const emitted: Array<{ name: string; payload: unknown }> = [];
        const updates: Array<{ sql: string; params: unknown[] }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };
        const now = Date.now();
        const ctx = {
            jobQueue: async () => ({
                enqueue: async (type: string, payload: unknown, options?: unknown) => {
                    if ((payload as { name?: string }).name === 'history-refresh') {
                        throw schedulerCustomActiveConflict('history-refresh');
                    }
                    enqueued.push({ type, payload, options });
                    return `${type}-id`;
                },
            }),
            getDb: async () => ({
                queryFirst: async (sql: string, ...params: unknown[]) => {
                    if (sql.includes('scheduler.custom') && params[0] === 'history-refresh') {
                        return { id: 'live-1', status: 'processing', processing_at: now, updated_at: now };
                    }
                    if (sql.includes('changes()')) return { n: 1 };
                    return undefined;
                },
                run: async (sql: string, ...params: unknown[]) => {
                    updates.push({ sql, params });
                },
            }),
            eventBus: () => ({
                emit: (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as ServerContext;

        registerSchedulerEntries(
            scheduler,
            ctx,
            [{ name: 'history-refresh', cron: '*/15 7-23 * * *', command: 'bun apps/cli/src/index.ts history daily' }],
            { timeoutMs: 60_000 },
        );
        await registered[2]?.action(tickCtx);

        expect(updates).toEqual([]); // no sweep — the row is younger than the threshold
        expect(enqueued).toEqual([]); // and single-flight still suppresses the enqueue
        const skipPayload = emitted.map((e) => e.payload as Record<string, unknown>).find((p) => p.skipped === true);
        expect(String(skipPayload?.reason)).toContain('live-1');
    });

    test('bootstrap.options timeouts resolve once at boot and bound both child handlers (task 0803 R1)', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const order: string[] = [];

        Bun.serve = (() => ({
            stop: () => {
                order.push('server.stop');
            },
        })) as unknown as typeof Bun.serve;

        const registeredHandlers: Record<string, (payload?: unknown) => Promise<void>> = {};
        const queueConsumer = {
            register: (type: string, handler: (payload?: unknown) => Promise<void>) => {
                registeredHandlers[type] = handler;
            },
            start: async () => {
                order.push('worker.start');
            },
            stop: async () => {
                order.push('worker.stop');
            },
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };

        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: true },
            }),
            createServerContext: (() =>
                ({
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => ({
                        queryFirst: async () => undefined,
                        run: async () => {},
                    }),
                    systemEventDao: async () => ({
                        pruneQuotas: async () => {},
                    }),
                    eventBus: () => ({ emit: () => {}, on: () => {}, off: () => {} }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() => {
                const rt = fakeRuntime(undefined, { enabled: true, adapter: recordingScheduler(order).adapter });
                rt.stop = (async () => {
                    order.push('runtime.stop');
                }) as ApplicationRuntime['stop'];
                return rt;
            }),
        });

        // Task 0806 R3: the history refresh watchdog is decoupled from the scheduler budget —
        // each handler is bounded by its own bootstrap option (task 0902: env names retired).
        const configDir = mkdtempSync(join(tmpdir(), 'spur-0803-'));
        mkdirSync(join(configDir, '.spur'), { recursive: true });
        writeFileSync(
            join(configDir, '.spur/config.yaml'),
            'bootstrap:\n  options:\n    schedulerCustomTimeoutMs: 300\n    historyRefreshTimeoutMs: 300\n',
        );
        // A hermetic long-running script for the history handler: the handler appends
        // `--no-logo history daily` to the invocation, and macOS BSD `sleep` rejects
        // unknown args, so idle in bun instead (ignores argv, runs until the kill).
        const sleeper = join(tmpdir(), `spur-0803-idle-${process.pid}.ts`);
        writeFileSync(sleeper, 'setTimeout(() => {}, 60_000);\n');
        // Assigned inside try AFTER startServer but BEFORE any child spawns: NodeProcessExecutor
        // registers its own signal forwarders through the mocked process.on and would otherwise
        // overwrite the serve.ts SIGINT entry in `sigHandlers`.
        let shutdownSigint: SigHandler | undefined;
        try {
            await startServer(
                {
                    cwd: configDir,
                    port: 5003,
                    host: '127.0.0.1',
                    openBrowser: false,
                    keepAlive: false,
                    spurInvocation: `bun ${sleeper}`,
                    jobWorkerStartDelayMs: 0,
                },
                deps,
            );
            // Deferred start (Sep 2026): handlers register on the post-listen timer.
            await new Promise((resolve) => setTimeout(resolve, 20));
            shutdownSigint = sigHandlers.SIGINT;
            await expect(
                registeredHandlers[SCHEDULER_CUSTOM_JOB]?.({ payload: { name: 'slow', command: 'sleep 5' } }),
            ).rejects.toThrow(/scheduler job "slow" timed out after 300ms \(killed after \d+ms elapsed/);
            await expect(
                registeredHandlers[HISTORY_REFRESH_JOB]?.({
                    payload: { trigger: 'task-done', triggerId: '0803', windowStart: 1, windowEnd: 2 },
                }),
            ).rejects.toThrow(/history refresh child timed out after 300ms \(killed after \d+ms elapsed/);
        } finally {
            rmSync(sleeper, { force: true });
            rmSync(configDir, { recursive: true, force: true });
            // The captured pre-spawn reference — sigHandlers.SIGINT may now hold an
            // executor-registered forwarder, and invoking that would re-raise a real SIGINT.
            shutdownSigint?.();
            await exitCalled;
        }
        expect(order).toEqual(['worker.start', 'worker.stop', 'server.stop', 'runtime.stop']);
    }, 20_000);

    test('a duplicate claim for a running job name is suppressed and audited, not failed (task 0863 R3)', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        Bun.serve = (() => ({ stop: () => {} })) as unknown as typeof Bun.serve;

        // The audit hook emits through the server context's bus — capture it here.
        const emitted: Array<{ name: string; payload: Record<string, unknown> }> = [];
        const registeredHandlers: Record<string, (payload?: unknown) => Promise<void>> = {};
        const queueConsumer = {
            register: (type: string, handler: (payload?: unknown) => Promise<void>) => {
                registeredHandlers[type] = handler;
            },
            start: async () => {},
            stop: async () => {},
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: true },
            }),
            createServerContext: (() =>
                ({
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => ({
                        queryFirst: async () => undefined,
                        run: async () => {},
                    }),
                    systemEventDao: async () => ({ pruneQuotas: async () => {} }),
                    eventBus: () => ({
                        emit: (name: string, payload: Record<string, unknown>) => {
                            emitted.push({ name, payload });
                        },
                        on: () => {},
                        off: () => {},
                    }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() =>
                fakeRuntime(undefined, { enabled: true, adapter: recordingScheduler([]).adapter }),
            ),
        });

        let shutdownSigint: SigHandler | undefined;
        try {
            await startServer(
                { port: 5004, host: '127.0.0.1', openBrowser: false, keepAlive: false, jobWorkerStartDelayMs: 0 },
                deps,
            );
            // Deferred start (Sep 2026): handlers register on the post-listen timer.
            await new Promise((resolve) => setTimeout(resolve, 20));
            shutdownSigint = sigHandlers.SIGINT;
            const handler = registeredHandlers[SCHEDULER_CUSTOM_JOB];
            expect(handler).toBeDefined();

            // The first attempt holds the job name while its child runs (`sleep 5`).
            const running = handler?.({
                payload: { name: 'duplicate-job', command: 'sleep 5', exclusiveKey: 'test-corpus' },
            });
            // The same-name guard is synchronous before the handler's first await, so the
            // second attempt is suppressed and RESOLVES — it is not a failed attempt.
            // `shutdownSigint` below terminates the still-running child.
            void running?.catch(() => {});
            await handler?.({ payload: { name: 'duplicate-job', command: 'sleep 5' } });
            // A different job sharing the held resource is skipped for the resource, not the name.
            await handler?.({ payload: { name: 'sibling-job', command: 'sleep 5', exclusiveKey: 'test-corpus' } });
        } finally {
            shutdownSigint?.();
            await exitCalled;
        }

        const audit = emitted
            .filter((e) => e.name === 'scheduler.job.executed')
            .map((e) => e.payload)
            .find((p) => p.skipped === true);
        expect(audit?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:duplicate-job`);
        expect(String(audit?.reason)).toContain('duplicate execution suppressed');
        expect(audit?.severity).toBe('info');
        const collision = emitted.find((e) => e.payload.name === `${SCHEDULER_CUSTOM_JOB}:sibling-job`);
        expect(collision?.payload).toMatchObject({ skipped: true, severity: 'info' });
        expect(String(collision?.payload.reason)).toContain('producer "test-corpus" is already running');
    }, 20_000);

    test('a child killed by server shutdown is abandoned and audited, never reported as a failure (Sep 2026)', async () => {
        // The incident: a `spur self serve` restart mid-`history import` SIGTERMs the job child,
        // which the queue recorded as an error-severity `queue.job.failed` — the exact
        // alert text (“terminated before a normal exit (Termination) after 50335ms”) the
        // operator chased. The attempt must settle as abandoned instead.
        const { sigHandlers, exitCalled } = installProcessMocks();
        Bun.serve = (() => ({ stop: () => {} })) as unknown as typeof Bun.serve;

        const emitted: Array<{ name: string; payload: Record<string, unknown> }> = [];
        const registeredHandlers: Record<string, (payload?: unknown) => Promise<void>> = {};
        const queueConsumer = {
            register: (type: string, handler: (payload?: unknown) => Promise<void>) => {
                registeredHandlers[type] = handler;
            },
            start: async () => {},
            stop: async () => {},
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: true },
            }),
            createServerContext: (() =>
                ({
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => ({
                        queryFirst: async () => undefined,
                        run: async () => {},
                    }),
                    systemEventDao: async () => ({ pruneQuotas: async () => {} }),
                    eventBus: () => ({
                        emit: (name: string, payload: Record<string, unknown>) => {
                            emitted.push({ name, payload });
                        },
                        on: () => {},
                        off: () => {},
                    }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() =>
                fakeRuntime(undefined, { enabled: true, adapter: recordingScheduler([]).adapter }),
            ),
        });

        let shutdownSigint: SigHandler | undefined;
        let running: Promise<void> | undefined;
        try {
            await startServer(
                { port: 5005, host: '127.0.0.1', openBrowser: false, keepAlive: false, jobWorkerStartDelayMs: 0 },
                deps,
            );
            await new Promise((resolve) => setTimeout(resolve, 20));
            shutdownSigint = sigHandlers.SIGINT;
            const handler = registeredHandlers[SCHEDULER_CUSTOM_JOB];
            expect(handler).toBeDefined();

            // A long child still running when shutdown lands.
            running = handler?.({ payload: { name: 'history-refresh', command: 'sleep 30' } });
            // Let the spawn register its pid with the server's process registry — that
            // registry is what shutdown signals.
            await new Promise((resolve) => setTimeout(resolve, 300));
        } finally {
            shutdownSigint?.();
            await exitCalled;
        }

        // Abandoned, not failed: the handler resolves, so the queue completes the row.
        await expect(running).resolves.toBeUndefined();

        const audit = emitted
            .filter((e) => e.name === 'scheduler.job.executed')
            .map((e) => e.payload)
            .find((p) => p.skipped === true && p.reason !== undefined);
        expect(audit?.name).toBe(`${SCHEDULER_CUSTOM_JOB}:history-refresh`);
        expect(String(audit?.reason)).toContain('abandoned by server shutdown');
    }, 20_000);

    test('the startup orphan sweep exempts a job declared explicitly unlimited (jobs[].timeoutMs: null)', async () => {
        // Task 0813 R2's ceremony at the other end: an unlimited job's row is
        // legitimately in flight, so a restart must not fail it while its detached
        // child keeps running — the next tick would then execute the job twice.
        const { sigHandlers, exitCalled } = installProcessMocks();
        Bun.serve = (() => ({ stop: () => {} })) as unknown as typeof Bun.serve;

        const sweepCalls: Array<{ sql: string; params: unknown[] }> = [];
        const queueConsumer = {
            register: () => {},
            start: async () => {},
            stop: async () => {},
            stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0 }),
            processOnce: async () => 0,
        };
        const deps = makeDeps({
            serverBootstrapConfig: () => ({
                logging: { enabled: false, level: 'info' as const, console: false },
                telemetry: { enabled: false },
                events: { enabled: false, diagnostic: false },
                jobqueue: { enabled: true },
                scheduler: { enabled: true },
            }),
            createServerContext: (() =>
                ({
                    queueConsumer: async () => queueConsumer,
                    getDb: async () => ({
                        queryFirst: async (sql: string, ...params: unknown[]) => {
                            sweepCalls.push({ sql, params });
                            return { cnt: 0 };
                        },
                        run: async () => {},
                    }),
                    systemEventDao: async () => ({ pruneQuotas: async () => {} }),
                    eventBus: () => ({ emit: () => {}, on: () => {}, off: () => {} }),
                }) as unknown as ServerContext) as unknown as StartServerDeps['createServerContext'],
            runNodeApplication: runNodeApplicationWith(() =>
                fakeRuntime(undefined, {
                    enabled: true,
                    adapter: recordingScheduler([]).adapter,
                    jobs: [
                        { name: 'always-on', command: 'exit 0', intervalMinutes: 5, timeoutMs: null },
                        { name: 'bounded', command: 'exit 0', intervalMinutes: 5, timeoutMs: 60_000 },
                    ],
                }),
            ),
        });

        try {
            await startServer(
                { port: 5006, host: '127.0.0.1', openBrowser: false, keepAlive: false, jobWorkerStartDelayMs: 0 },
                deps,
            );
            await new Promise((resolve) => setTimeout(resolve, 30));
        } finally {
            sigHandlers.SIGINT?.();
            await exitCalled;
        }

        const sweep = sweepCalls.find((c) => c.sql.includes("status = 'processing'"));
        expect(sweep).toBeDefined();
        expect(sweep?.params).toEqual(['always-on']);
        expect(String(sweep?.sql)).toContain("NOT (type = 'scheduler.custom'");
    }, 20_000);

    test('parseTaskActionJob validates payload shape and preserves optional routing fields', () => {
        expect(() => parseTaskActionJob(null)).toThrow('Invalid task-action payload: expected object');
        expect(() => parseTaskActionJob({ wbs: '0001' })).toThrow('Invalid task-action payload: missing wbs/action');
        expect(() => parseTaskActionJob({ wbs: '0001', action: 'run', command: '   ' })).toThrow(
            'Invalid task-action payload: missing command',
        );

        expect(parseTaskActionJob({ wbs: '0001', action: 'run', command: '/sp:dev-run 0001 --auto' })).toEqual({
            wbs: '0001',
            action: 'run',
            command: '/sp:dev-run 0001 --auto',
            channel: undefined,
            skipDeps: undefined,
        });
        expect(
            parseTaskActionJob({
                wbs: '0001',
                action: 'run',
                command: '/sp:dev-run 0001 --auto',
                channel: 'codex',
                skipDeps: true,
            }),
        ).toEqual({
            wbs: '0001',
            action: 'run',
            command: '/sp:dev-run 0001 --auto',
            channel: 'codex',
            skipDeps: true,
        });
    });

    test('runTaskActionJob dispatches the mapped command through AgentService and reports nonzero exits', async () => {
        const calls: Array<{ prompt: string; flags: Record<string, string | boolean> }> = [];
        const outputCalls: string[] = [];
        const ctx = {
            cwd: '/tmp/spur-workspace',
            eventBus: () =>
                ({ emit: () => {}, on: () => {}, off: () => {} }) as unknown as ReturnType<ServerContext['eventBus']>,
        } as unknown as ServerContext;

        const createAgentService: Parameters<typeof runTaskActionJob>[3] = (options) => ({
            run: async (prompt: string, flags: Record<string, string | boolean>) => {
                options.output.write('stdout');
                options.output.error('stderr');
                outputCalls.push(`${options.cwd}:${options.env.SPUR_TEST ?? ''}`);
                calls.push({ prompt, flags });
                return 0;
            },
        });
        await runTaskActionJob(
            ctx,
            { SPUR_TEST: '1' },
            { wbs: '0001', action: 'run', command: '/sp:dev-run 0001 --auto', channel: 'codex' },
            createAgentService,
        );

        expect(calls).toEqual([
            {
                prompt: '/sp:dev-run 0001 --auto',
                flags: { cwd: '/tmp/spur-workspace', json: true, agent: 'codex' },
            },
        ]);
        expect(outputCalls).toEqual(['/tmp/spur-workspace:1']);

        const failingAgentService: Parameters<typeof runTaskActionJob>[3] = () => ({
            run: async () => 2,
        });
        await expect(
            runTaskActionJob(
                ctx,
                {},
                { wbs: '0001', action: 'verify', command: '/sp:dev-verify 0001 --auto' },
                failingAgentService,
            ),
        ).rejects.toThrow('Task action verify for 0001 failed with exit code 2');
    });

    test('parseFeatureActionJob validates feature action payload shape', () => {
        expect(FEATURE_ACTION_JOB).toBe('feature-action');
        expect(
            parseFeatureActionJob({
                featureId: 'F3',
                action: 'brainstorm',
                command: '/sp:dev-brainstorm "Improve existing feature F3" --skip-discovery',
                channel: 'claude',
            }),
        ).toEqual({
            featureId: 'F3',
            action: 'brainstorm',
            command: '/sp:dev-brainstorm "Improve existing feature F3" --skip-discovery',
            channel: 'claude',
            skipDeps: undefined,
        });

        expect(() => parseFeatureActionJob(null)).toThrow('expected object');
        expect(() => parseFeatureActionJob({ action: 'brainstorm' })).toThrow('missing featureId/action');
        expect(() => parseFeatureActionJob({ featureId: 'F3', action: 'brainstorm', command: '  ' })).toThrow(
            'missing command',
        );
    });

    test('runFeatureActionJob executes feature action agent runner', async () => {
        const calls: { prompt: string; flags: Record<string, unknown> }[] = [];
        const createAgentService: Parameters<typeof runFeatureActionJob>[3] = () => ({
            run: async (prompt: string, flags?: Record<string, string | boolean>) => {
                calls.push({ prompt, flags: (flags ?? {}) as Record<string, unknown> });
                return 0;
            },
        });
        const ctx = {
            cwd: '/tmp/spur-workspace',
            eventBus: () => ({ emit: () => {} }),
        } as unknown as ServerContext;

        await runFeatureActionJob(
            ctx,
            {},
            {
                featureId: 'F3',
                action: 'brainstorm',
                command: '/sp:dev-brainstorm "Improve existing feature F3" --skip-discovery',
                channel: 'claude',
            },
            createAgentService,
        );

        expect(calls).toEqual([
            {
                prompt: '/sp:dev-brainstorm "Improve existing feature F3" --skip-discovery',
                flags: { cwd: '/tmp/spur-workspace', json: true, agent: 'claude' },
            },
        ]);

        const failingAgentService: Parameters<typeof runFeatureActionJob>[3] = () => ({
            run: async () => 1,
        });
        await expect(
            runFeatureActionJob(
                ctx,
                {},
                {
                    featureId: 'F3',
                    action: 'plan',
                    command: '/sp:dev-plan "Plan existing feature F3" --feature F3 --auto',
                },
                failingAgentService,
            ),
        ).rejects.toThrow('Feature action plan for F3 failed with exit code 1');
    });

    test('handleTaskActionJob and handleFeatureActionJob execute job runners', async () => {
        const ctx = {
            cwd: '/tmp/spur-workspace',
            eventBus: () => ({ emit: () => {} }),
        } as unknown as ServerContext;

        await expect(handleTaskActionJob(ctx, {}, { wbs: '0001', action: 'verify', command: '  ' })).rejects.toThrow(
            'missing command',
        );

        await expect(
            handleFeatureActionJob(ctx, {}, { featureId: 'F1', action: 'plan', command: '  ' }),
        ).rejects.toThrow('missing command');
    });

    test('registers listening port in ProjectRegistry and resets to 0 on SIGINT', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();

        const tempDir = mkdtempSync(join(tmpdir(), 'spur-serve-registry-'));
        // The registry keys rows by the resolved project root, so the test declares its own root
        // instead of registering whatever checkout happens to host the run.
        const projectDir = join(tempDir, 'project');
        mkdirSync(join(projectDir, '.spur'), { recursive: true });
        const projectsFile = join(tempDir, 'projects.json');
        const prevProjectsFile = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);

        const listenPort = 5555;
        Bun.serve = (() => ({
            port: listenPort,
            stop: () => {},
        })) as unknown as typeof Bun.serve;

        try {
            await startServer(
                { port: listenPort, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: projectDir },
                makeDeps(),
            );

            // Allow the async upsert to settle if needed
            await new Promise((r) => setTimeout(r, 20));

            expect(existsSync(projectsFile)).toBe(true);
            const registered = JSON.parse(readFileSync(projectsFile, 'utf8')) as {
                projects: Array<{ path: string; port: number; name: string }>;
            };
            const cwdEntry = registered.projects.find((p) => p.name === basename(projectDir));
            expect(cwdEntry).toBeDefined();
            expect(cwdEntry?.port).toBe(listenPort);

            const sigint = sigHandlers.SIGINT;
            if (!sigint) throw new Error('SIGINT handler not registered');
            sigint();
            await exitCalled;

            const afterStop = JSON.parse(readFileSync(projectsFile, 'utf8')) as {
                projects: Array<{ path: string; port: number; name: string }>;
            };
            const stopped = afterStop.projects.find((p) => p.name === basename(projectDir));
            expect(stopped?.port).toBe(0);
        } finally {
            if (prevProjectsFile === undefined) {
                removeEnvVar('SPUR_PROJECTS_FILE');
            } else {
                setEnvVar('SPUR_PROJECTS_FILE', prevProjectsFile);
            }
            rmSync(tempDir, { recursive: true, force: true });
        }
    });

    test('skips auto-registering ephemeral cwd when SPUR_PROJECTS_FILE is unset', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();

        const tempHome = mkdtempSync(join(tmpdir(), 'spur-serve-ephemeral-home-'));
        const projectDir = mkdtempSync(join(tmpdir(), 'kk-ephemeral-project-'));
        mkdirSync(join(projectDir, '.spur'), { recursive: true });
        const prevProjectsFile = getEnvVar('SPUR_PROJECTS_FILE');
        const prevHome = getEnvVar('HOME');
        removeEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('HOME', tempHome);

        const listenPort = 5557;
        Bun.serve = (() => ({
            port: listenPort,
            stop: () => {},
        })) as unknown as typeof Bun.serve;

        try {
            await startServer(
                { port: listenPort, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: projectDir },
                makeDeps(),
            );
            await new Promise((r) => setTimeout(r, 20));

            expect(existsSync(join(tempHome, '.config', 'spur', 'projects.json'))).toBe(false);

            const sigint = sigHandlers.SIGINT;
            if (!sigint) throw new Error('SIGINT handler not registered');
            sigint();
            await exitCalled;

            expect(existsSync(join(tempHome, '.config', 'spur', 'projects.json'))).toBe(false);
        } finally {
            if (prevHome === undefined) {
                removeEnvVar('HOME');
            } else {
                setEnvVar('HOME', prevHome);
            }
            if (prevProjectsFile === undefined) {
                removeEnvVar('SPUR_PROJECTS_FILE');
            } else {
                setEnvVar('SPUR_PROJECTS_FILE', prevProjectsFile);
            }
            rmSync(projectDir, { recursive: true, force: true });
            rmSync(tempHome, { recursive: true, force: true });
        }
    });

    test('createTaskActionAgentService builds the real task action runner facade', () => {
        const service = createTaskActionAgentService({
            cwd: process.cwd(),
            env: {},
            output: { write: () => {}, error: () => {} },
        });
        expect(typeof service.run).toBe('function');
    });

    test('handles ProjectRegistry.upsert and setPort failures gracefully without throwing', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();

        Bun.serve = (() => ({
            port: 5556,
            stop: () => {},
        })) as unknown as typeof Bun.serve;

        const { ProjectRegistry } = await import('@gobing-ai/spur-app');
        const origUpsert = ProjectRegistry.prototype.upsert;
        const origSetPort = ProjectRegistry.prototype.setPort;

        ProjectRegistry.prototype.upsert = async () => {
            throw new Error('Disk full');
        };
        ProjectRegistry.prototype.setPort = async () => {
            throw new Error('Lock failed');
        };

        try {
            await startServer({ port: 5556, host: '127.0.0.1', openBrowser: false, keepAlive: false }, makeDeps());

            const sigint = sigHandlers.SIGINT;
            if (!sigint) throw new Error('SIGINT handler not registered');
            sigint();
            await exitCalled;
        } finally {
            ProjectRegistry.prototype.upsert = origUpsert;
            ProjectRegistry.prototype.setPort = origSetPort;
        }
    });

    test('keepAlive parks the server after the start callback resolves', async () => {
        installProcessMocks();
        Bun.serve = (() => ({ stop: () => {}, ref: () => {}, unref: () => {} })) as unknown as typeof Bun.serve;
        let settleStart!: () => void;
        const startSettled = new Promise<void>((resolve) => {
            settleStart = resolve;
        });
        const deps = makeDeps({
            runNodeApplication: (async (opts: { start: (rt: ApplicationRuntime) => Promise<void> }) => {
                const inner = opts.start(fakeRuntime());
                void inner.then(() => {
                    settleStart();
                });
                await inner;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });
        // The user callback must settle so the runtime plugin chain can reach the
        // scheduler plugin (task 0734); the keep-alive parks startServer itself.
        const running = startServer({ port: 4402, host: '127.0.0.1', openBrowser: false, keepAlive: true }, deps);
        await startSettled;
        const raced = await Promise.race([
            running.then(() => 'resolved' as const),
            new Promise((resolve) => setTimeout(() => resolve('pending' as const), 1)),
        ]);
        expect(raced).toBe('pending');
    });

    test('history refresh job handler is registered (consumed by the queue worker)', async () => {
        const { handleHistoryRefreshJob } = await import('@gobing-ai/spur-app');
        expect(typeof handleHistoryRefreshJob).toBe('function');
    });

    test('defaultDeps exports standard collaborators and no scheduler factory (task 0734)', () => {
        expect(typeof defaultDeps.serverBootstrapConfig).toBe('function');
        expect(typeof defaultDeps.runNodeApplication).toBe('function');
        expect(typeof defaultDeps.createApp).toBe('function');
        expect(typeof defaultDeps.createNodeFileSystem).toBe('function');
        expect(typeof defaultDeps.createServerContext).toBe('function');
        expect(typeof defaultDeps.openUrl).toBe('function');
        expect(typeof defaultDeps.resolveConfigFile).toBe('function');
        // The adapter now arrives on the ApplicationRuntime, so serve.ts must not
        // keep a second construction path that could start a rival scheduler.
        expect(defaultDeps).not.toHaveProperty('createScheduler');
    });

    test('1449 R1: a broken project config is logged and carried as configDiagnostic, never silently swallowed', async () => {
        const { sigHandlers, exitCalled } = installProcessMocks();
        const root = mkdtempSync(join(tmpdir(), 'spur-serve-config-diagnostic-'));
        mkdirSync(join(root, '.spur'), { recursive: true });
        // A schema violation: tolerated (env-only boot) but it must be NAMED, not degraded to "all off".
        writeFileSync(join(root, '.spur', 'config.yaml'), 'server:\n  mcp:\n    enabled: yes-please\n');
        const logs: { msg: string; data?: Record<string, unknown> }[] = [];
        let captured: { configDiagnostic?: string } = {};
        const deps = makeDeps({
            serverBootstrapConfig,
            runNodeApplication: (async (opts: {
                config: { configDiagnostic?: string };
                start: (rt: ApplicationRuntime) => Promise<void>;
            }) => {
                captured = opts.config;
                const rt = capturingRuntime(logs);
                await opts.start(rt);
                return rt;
            }) as unknown as StartServerDeps['runNodeApplication'],
        });
        try {
            await startServerRaw(
                { port: 5099, host: '127.0.0.1', openBrowser: false, keepAlive: false, cwd: root },
                deps,
            );
            expect(captured.configDiagnostic ?? '').toContain('mcp');
            expect(logs.some((entry) => entry.msg.includes('project config could not be loaded'))).toBe(true);
            sigHandlers.SIGINT?.();
            await exitCalled;
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('serverBootstrapConfig bootstrap.options parsing (task 0902)', () => {
    test('reads eventRetentionDefault as the default quota', () => {
        const config = serverBootstrapConfig(
            { NODE_ENV: 'test' },
            {
                bootstrap: { options: { eventRetentionDefault: 5000 } },
            },
        );
        expect(config.events.retention?.default).toBe(5000);
    });

    test('reads eventRetentionPrefixes overrides, lowercasing the keys', () => {
        const config = serverBootstrapConfig(
            { NODE_ENV: 'test' },
            {
                bootstrap: { options: { eventRetentionPrefixes: { TASK: 2000, Feature: 3000 } } },
            },
        );
        expect(config.events.retention?.prefixes).toEqual({ task: 2000, feature: 3000 });
    });

    test('rejects malformed option values instead of silently dropping them', () => {
        expect(() =>
            serverBootstrapConfig({ NODE_ENV: 'test' }, { bootstrap: { options: { eventRetentionDefault: 'abc' } } }),
        ).toThrow(/eventRetentionDefault/);
        expect(() =>
            serverBootstrapConfig(
                { NODE_ENV: 'test' },
                { bootstrap: { options: { eventRetentionPrefixes: { task: -5 } } } },
            ),
        ).toThrow(/eventRetentionPrefixes\.task/);
        expect(() =>
            serverBootstrapConfig({ NODE_ENV: 'test' }, { bootstrap: { options: { diagnosticEvents: 'yes' } } }),
        ).toThrow(/diagnosticEvents/);
    });

    test('omits retention fields entirely when no options are set', () => {
        const config = serverBootstrapConfig({ NODE_ENV: 'test' });
        expect(config.events.retention).toEqual({});
        expect(config.events.diagnostic).toBe(false);
    });

    test('diagnosticEvents option enables diagnostic-tier persistence', () => {
        const config = serverBootstrapConfig(
            { NODE_ENV: 'test' },
            { bootstrap: { options: { diagnosticEvents: true } } },
        );
        expect(config.events.diagnostic).toBe(true);
    });
});

/**
 * Task 0734 end-to-end: a configured `bootstrap.scheduler.jobs` tick enqueues a
 * real `scheduler.custom` job, the real queue consumer runs it through the real
 * handler in a child process, and the resulting lifecycle events land in the
 * `system_events` ledger. Uses the production wiring (real context, real queue,
 * real tap) rather than spies, because the claim under test is that the
 * scheduler only *enqueues* and the queue owns command execution and retries.
 */
describe('configured scheduler jobs round-trip through the real queue (task 0734)', () => {
    test('a successful tick completes and a failing tick goes terminal, both persisted (task 0803 R3)', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-0734-'));
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ctx = createServerContext((await import('./middleware/helpers')).mockRuntime(), {
            cwd,
            fs: createNodeFileSystem(cwd),
            dbUrl: ':memory:',
            jobQueueEnabled: true,
            eventsBus: bus,
        });
        const db = await ctx.getDb();
        const dao = new SystemEventDao(db);
        // Promoted to default tier: the round-trip must persist without the
        // diagnostic toggle (D62 regression guard).
        const tap = registerSystemEventTap(bus as never, dao, { warn: () => {}, debug: () => {} });

        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };

        try {
            registerSchedulerEntries(scheduler, ctx, [
                { name: 'ok-job', command: 'exit 0', intervalMinutes: 5 },
                { name: 'bad-job', command: 'exit 3', intervalMinutes: 5, enabled: true },
                { name: 'disabled-interval', command: 'exit 0', intervalMinutes: 5, enabled: false },
                { name: 'disabled-cron', command: 'exit 0', cron: '0 3 * * *', enabled: false },
            ]);
            expect(registered).toHaveLength(7);
            // Built-ins occupy 0 and 1; the configured jobs follow in order.
            await registered[2]?.action(tickCtx);
            await registered[3]?.action(tickCtx);
            // Disabled jobs stay registered so the Board can switch them on; their ticks do nothing.
            await registered[4]?.action(tickCtx);
            await registered[5]?.action(tickCtx);

            const consumer = await ctx.queueConsumer();
            const executor = new NodeProcessExecutor();
            consumer.register(SCHEDULER_CUSTOM_JOB, (job) => handleSchedulerCustomJob({ cwd, executor }, job));
            expect(await consumer.processOnce()).toBe(2);

            interface QueueRow {
                type: string;
                status: string;
                attempts: number;
                payload: string;
            }
            const rows = await db.queryAll<QueueRow>(
                'SELECT type, status, attempts, payload FROM queue_jobs ORDER BY created_at, id',
            );
            const byName = new Map(rows.map((r) => [(JSON.parse(r.payload) as { name: string }).name, r] as const));
            expect(rows.every((r) => r.type === SCHEDULER_CUSTOM_JOB)).toBe(true);
            expect(byName.has('disabled-interval')).toBe(false);
            expect(byName.has('disabled-cron')).toBe(false);
            expect(byName.get('ok-job')?.status).toBe('completed');
            // Task 0803 R3: the tick enqueue carries maxRetries 1 — a failed attempt goes
            // terminal instead of re-pending, because a `pending` row counts as active in
            // the single-flight lookup and would suppress later ticks. The next tick is
            // the retry for an idempotent periodic command.
            expect(byName.get('bad-job')?.status).toBe('failed');
            expect(byName.get('bad-job')?.attempts).toBe(1);

            await tap.flush();
            const events = await dao.query({ limit: 100 });
            // The tap wraps producer detail under `data` (schemaVersion 2 envelope).
            const data = (row?: { payload_json?: string | null }): Record<string, unknown> =>
                (JSON.parse(row?.payload_json ?? '{}') as { data?: Record<string, unknown> }).data ?? {};
            const named = (name: string) => events.filter((e) => e.event_name === name);
            expect(
                named('scheduler.job.executed')
                    .map((e) => data(e).name)
                    .sort(),
            ).toEqual([`${SCHEDULER_CUSTOM_JOB}:bad-job`, `${SCHEDULER_CUSTOM_JOB}:ok-job`]);
            expect(named('queue.job.completed')).toHaveLength(1);
            // No retry under the R3 bounded policy — the row went terminal above.
            const retrying = named('queue.job.retrying');
            expect(retrying).toHaveLength(0);
        } finally {
            tap.unsubscribe();
            db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('two ticks of one occurrence admit ONE row, and the loser is skipped rather than failed (task 0863 R1/R2)', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-0863-'));
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ctx = createServerContext((await import('./middleware/helpers')).mockRuntime(), {
            cwd,
            fs: createNodeFileSystem(cwd),
            dbUrl: ':memory:',
            jobQueueEnabled: true,
            eventsBus: bus,
        });
        const db = await ctx.getDb();
        const schedulerEvents: Array<Record<string, unknown>> = [];
        bus.on('scheduler.job.executed', (payload: unknown) => {
            schedulerEvents.push(payload as Record<string, unknown>);
        });

        const registered: Array<{ cron: string; action: ScheduledAction }> = [];
        const scheduler = {
            register: (cron: string, action: ScheduledAction) => {
                registered.push({ cron, action });
            },
            start: async () => {},
            stop: async () => {},
        };

        try {
            // Two ticks model two `spur self serve` daemons sharing this project database,
            // each running the same cron over the same occurrence.
            registerSchedulerEntries(scheduler, ctx, [{ name: 'ok-job', command: 'exit 0', intervalMinutes: 5 }]);
            await registered[2]?.action(tickCtx);
            await registered[2]?.action(tickCtx);

            const active = await db.queryAll<{ id: string }>(
                "SELECT id FROM queue_jobs WHERE type = ? AND status IN ('pending','processing')",
                SCHEDULER_CUSTOM_JOB,
            );
            expect(active).toHaveLength(1);
            const skipped = schedulerEvents.filter((e) => e.skipped === true);
            expect(skipped).toHaveLength(1);
            expect(String(skipped[0]?.reason)).toContain(String(active[0]?.id));

            // The row runs; a later occurrence is admitted again (terminal rows are
            // invisible to the active-name index).
            const consumer = await ctx.queueConsumer();
            consumer.register(SCHEDULER_CUSTOM_JOB, (job) =>
                handleSchedulerCustomJob({ cwd, executor: new NodeProcessExecutor() }, job),
            );
            expect(await consumer.processOnce()).toBe(1);
            await registered[2]?.action(tickCtx);

            const statuses = await db.queryAll<{ status: string }>(
                'SELECT status FROM queue_jobs WHERE type = ? ORDER BY created_at, id',
                SCHEDULER_CUSTOM_JOB,
            );
            expect(statuses.map((r) => r.status)).toEqual(['completed', 'pending']);
        } finally {
            db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});

describe('reconcileSchedulerMisfires (task 1616)', () => {
    const DAILY = 'daily-improvement-review';
    const ORPHAN_MARKER = 'Process terminated: server restarted while job was in flight';
    const local = (y: number, mo: number, d: number, h: number, mi: number, s = 0): number =>
        new Date(y, mo - 1, d, h, mi, s).getTime();

    const dailyJob = (cron = '3 5 * * *'): SchedulerJobConfig =>
        ({ name: DAILY, command: 'echo ok', cron }) as SchedulerJobConfig;

    async function setup() {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const misfires: Array<Record<string, unknown>> = [];
        bus.on('scheduler.job.misfire', (event) => {
            misfires.push(event as Record<string, unknown>);
        });
        const queue = await createJobQueue(db, bus);
        const ctx = {
            getDb: async () => db,
            jobQueue: async () => queue,
            eventBus: () => bus,
        } as never;
        return { db, bus, queue, ctx, misfires };
    }

    const insertRow = (
        db: Awaited<ReturnType<typeof createDbAdapter>>,
        id: string,
        status: string,
        createdAt: number,
        lastError: string | null = null,
    ) =>
        db.run(
            `INSERT INTO queue_jobs (id, type, payload, status, attempts, max_retries, created_at, updated_at, next_retry_at, processing_at, last_error)
             VALUES (?, 'scheduler.custom', ?, ?, 0, 3, ?, ?, NULL, NULL, ?)`,
            id,
            JSON.stringify({ name: DAILY, command: 'echo ok' }),
            status,
            createdAt,
            createdAt,
            lastError,
        );

    const jobRows = async (db: Awaited<ReturnType<typeof createDbAdapter>>) =>
        db.queryAll<{ id: string; status: string; payload: string }>(
            `SELECT id, status, payload FROM queue_jobs WHERE type = 'scheduler.custom' ORDER BY created_at, id`,
        );

    test('catches up one missed daily occurrence after an overnight boot and emits scheduler.job.misfire', async () => {
        const { db, ctx, misfires } = await setup();
        try {
            const now = local(2026, 12, 18, 8, 30);
            const scheduledFor = local(2026, 12, 18, 5, 3);
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: now,
            });

            expect(report.enqueued.map((row) => row.name)).toEqual([DAILY]);
            const rows = await jobRows(db);
            expect(rows.length).toBe(1);
            const row = rows[0];
            expect(row === undefined ? null : JSON.parse(row.payload)).toEqual({ name: DAILY, command: 'echo ok' });
            expect(misfires.length).toBe(1);
            expect(misfires[0]).toMatchObject({
                name: DAILY,
                scheduledFor,
                delayMs: now - scheduledFor,
                misfireWindowMs: 12 * 60 * 60_000,
                jobId: row?.id,
            });
        } finally {
            db.close();
        }
    });

    test('the current minute is inclusive at the boundary: 05:00:15 catches the 05:00 tick', async () => {
        const { db, ctx } = await setup();
        try {
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob('0 5 * * *')],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 5, 0, 15),
            });
            expect(report.enqueued.length).toBe(1);
            expect(report.enqueued[0]?.scheduledFor).toBe(local(2026, 12, 18, 5, 0));
        } finally {
            db.close();
        }
    });

    test('a second reconciliation on the same occurrence never duplicates the enqueue', async () => {
        const { db, ctx, misfires } = await setup();
        try {
            const now = local(2026, 12, 18, 8, 30);
            const opts = {
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: now,
            };
            await reconcileSchedulerMisfires(opts);
            const second = await reconcileSchedulerMisfires(opts);
            expect(second.enqueued).toEqual([]);
            expect((await jobRows(db)).length).toBe(1);
            expect(misfires.length).toBe(1);
        } finally {
            db.close();
        }
    });

    test('skips when a completed row already exists inside the window', async () => {
        const { db, ctx, misfires } = await setup();
        try {
            const now = local(2026, 12, 18, 8, 30);
            await insertRow(db, 'done-1', 'completed', local(2026, 12, 18, 5, 4));
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: now,
            });
            expect(report.enqueued).toEqual([]);
            expect(report.skipped).toEqual([DAILY]);
            expect((await jobRows(db)).length).toBe(1);
            expect(misfires.length).toBe(0);
        } finally {
            db.close();
        }
    });

    test('skips a deterministic failure inside the window (no restart retry storm)', async () => {
        const { db, ctx } = await setup();
        try {
            await insertRow(db, 'failed-1', 'failed', local(2026, 12, 18, 5, 4), 'command exited 1');
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(report.enqueued).toEqual([]);
            expect((await jobRows(db)).length).toBe(1);
        } finally {
            db.close();
        }
    });

    test('recovers an occurrence interrupted by a server restart (orphan-terminated failed row)', async () => {
        const { db, ctx } = await setup();
        try {
            await insertRow(db, 'orphan-1', 'failed', local(2026, 12, 18, 5, 4), ORPHAN_MARKER);
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(report.enqueued.length).toBe(1);
        } finally {
            db.close();
        }
    });

    test('a DB-level active-row conflict is a clean skip, not a failure', async () => {
        const { db, bus, misfires } = await setup();
        try {
            let calls = 0;
            const conflictCtx = {
                getDb: async () => db,
                jobQueue: async () => ({
                    enqueue: async () => {
                        calls += 1;
                        throw Object.assign(
                            new Error("UNIQUE constraint failed: index 'queue_jobs_scheduler_custom_active_unique'"),
                            {
                                code: 'SQLITE_CONSTRAINT_UNIQUE',
                            },
                        );
                    },
                }),
                eventBus: () => bus,
            } as never;
            const report = await reconcileSchedulerMisfires({
                ctx: conflictCtx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(calls).toBe(1);
            expect(report.enqueued).toEqual([]);
            expect(report.skipped).toEqual([DAILY]);
            expect(misfires.length).toBe(0);
        } finally {
            db.close();
        }
    });

    test('disabled jobs, intervalMinutes jobs and jobs without a misfireWindowMs are skipped', async () => {
        const { db, ctx } = await setup();
        try {
            const intervalJob = {
                name: 'history-refresh',
                command: 'echo ok',
                intervalMinutes: 20,
            } as SchedulerJobConfig;
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [intervalJob, dailyJob(), { ...dailyJob(), name: 'disabled-daily', enabled: false }],
                configuredJobs: [
                    { name: 'history-refresh', misfireWindowMs: 12 * 60 * 60_000 },
                    { name: DAILY },
                    { name: 'disabled-daily', misfireWindowMs: 12 * 60 * 60_000 },
                ],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(report.enqueued).toEqual([]);
            expect((await jobRows(db)).length).toBe(0);
        } finally {
            db.close();
        }
    });

    test('multiple missed occurrences collapse to a single catch-up enqueue', async () => {
        const { db, ctx } = await setup();
        try {
            const hourly = { name: 'hourly-job', command: 'echo ok', cron: '0 * * * *' } as SchedulerJobConfig;
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [hourly],
                configuredJobs: [{ name: 'hourly-job', misfireWindowMs: 12 * 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(report.enqueued.length).toBe(1);
            expect(report.enqueued[0]?.scheduledFor).toBe(local(2026, 12, 18, 8, 0));
            expect((await jobRows(db)).length).toBe(1);
        } finally {
            db.close();
        }
    });

    test('does nothing when the last occurrence falls outside the configured window', async () => {
        const { db, ctx } = await setup();
        try {
            const report = await reconcileSchedulerMisfires({
                ctx,
                jobs: [dailyJob()],
                configuredJobs: [{ name: DAILY, misfireWindowMs: 60 * 60_000 }],
                nowMs: local(2026, 12, 18, 8, 30),
            });
            expect(report.enqueued).toEqual([]);
            expect((await jobRows(db)).length).toBe(0);
        } finally {
            db.close();
        }
    });
});
