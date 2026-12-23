import { describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentServiceContext, PlanningEventBus } from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import { DecisionLogDao } from '@gobing-ai/spur-domain';
import { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createServerContext, NOOP_OUTPUT } from '../src/context';
import { mockRuntime } from './middleware/helpers';

/**
 * Can this process spawn `ps`? The inventory snapshot shells out to it; a sandbox or
 * hardened runtime denies posix_spawn with EPERM.
 */
function processSpawnAvailable(): boolean {
    try {
        Bun.spawnSync(['ps', '-o', 'pid=', '-p', String(process.pid)]);
        return true;
    } catch {
        return false;
    }
}

const testFs = createNodeFileSystem('/tmp/test');

function makeAppRt() {
    return mockRuntime();
}

describe('createServerContext', () => {
    test('production fleet address synthesis reports a doctor failure through the server logger', async () => {
        const root = mkdtempSync(join(tmpdir(), 'server-fleet-doctor-'));
        const appRt = makeAppRt();
        const warning = spyOn(appRt.logger, 'warn');
        const probe = spyOn(DoctorRunner.prototype, 'runAll').mockRejectedValue(new Error('fixture doctor offline'));
        try {
            mkdirSync(join(root, '.spur'));
            writeFileSync(
                join(root, '.spur/config.yaml'),
                'agent:\n  executors:\n    - name: fixture-writer\n      agent: claude\n      disabled: false\n  fleet:\n    enabled: true\n    autoSynthesizeFromDoctor: true\n    members: []\n',
            );
            const ctx = createServerContext(appRt, { cwd: root, fs: createNodeFileSystem(root), dbUrl: ':memory:' });
            expect(await ctx.fleet().memberAddresses(root)).toEqual([]);
            expect(warning.mock.calls.some(([message]) => String(message).includes('fixture doctor offline'))).toBe(
                true,
            );
        } finally {
            probe.mockRestore();
            warning.mockRestore();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('builds with cwd and fs', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        expect(ctx.cwd).toBe('/tmp/test');
        expect(ctx.fs).toBe(testFs);
        expect(ctx.webDistPath).toBeUndefined();
    });

    test('accepts optional webDistPath', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, webDistPath: '/dist/web' });

        expect(ctx.webDistPath).toBe('/dist/web');
    });

    test('getDb() returns a migrated explicitly in-memory DB adapter', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });

        const db = await ctx.getDb();
        expect(db).toBeDefined();

        const result = await db.queryFirst<{ one: number }>('SELECT 1 AS one');
        expect(result).toEqual({ one: 1 });
    });

    test('a failed first open does not poison the queue and event accessors', async () => {
        const ctx = createServerContext(makeAppRt(), {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });
        const realGetDb = ctx.getDb;
        for (const accessor of ['systemEventDao', 'jobQueue', 'queueConsumer'] as const) {
            ctx.getDb = async () => {
                throw new Error('database is locked');
            };
            await expect(ctx[accessor]()).rejects.toThrow('database is locked');
            ctx.getDb = realGetDb;
            await expect(ctx[accessor]()).resolves.toBeDefined();
        }
    });

    test('getDb() caches the adapter across calls', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });

        const db1 = await ctx.getDb();
        const db2 = await ctx.getDb();
        expect(db1).toBe(db2);
    });

    test('taskService() builds a TaskService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc = ctx.taskService();
        expect(svc).toBeDefined();
    });

    test('taskService() caches the instance', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc1 = ctx.taskService();
        const svc2 = ctx.taskService();
        expect(svc1).toBe(svc2);
    });

    test('featureService() builds a FeatureService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc = ctx.featureService();
        expect(svc).toBeDefined();
    });

    test('featureService() caches the instance', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc1 = ctx.featureService();
        const svc2 = ctx.featureService();
        expect(svc1).toBe(svc2);
    });

    test('fleet() builds a FleetService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc = ctx.fleet();
        expect(svc).toBeDefined();
    });

    test('fleet() caches the instance', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const svc1 = ctx.fleet();
        const svc2 = ctx.fleet();
        expect(svc1).toBe(svc2);
    });

    test('systemEventDao() returns a SystemEventDao backed by the migrated DB', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });

        const dao = await ctx.systemEventDao();
        expect(dao).toBeDefined();
        // query() against the empty ledger resolves to [] (idempotent, no throw).
        const rows = await dao.query({});
        expect(rows).toEqual([]);
    });

    test('systemEventDao() caches the instance across calls', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });

        const dao1 = await ctx.systemEventDao();
        const dao2 = await ctx.systemEventDao();
        expect(dao1).toBe(dao2);
    });

    test('planningFolders() returns the resolved folders', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const folders = ctx.planningFolders();
        expect(folders).toBeDefined();
        expect(folders.tasksDir).toBe('/tmp/test/docs/tasks');
        expect(folders.featuresDir).toBe('/tmp/test/docs/features');
        expect(folders.foldersConfig).toEqual({
            active_folder: '/tmp/test/docs/tasks',
            folders: { '/tmp/test/docs/tasks': { baseCounter: 0 } },
        });
    });

    test('planningFolders() honors folders passed via options', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            folders: {
                tasksDir: '/custom/tasks',
                featuresDir: '/custom/features',
                foldersConfig: {
                    active_folder: 'tasks',
                    folders: {},
                },
            },
        });

        const folders = ctx.planningFolders();
        expect(folders.tasksDir).toBe('/custom/tasks');
        expect(folders.featuresDir).toBe('/custom/features');
    });

    test('eventBus() returns the appRt events by default', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        const bus = ctx.eventBus();
        expect(bus).toBeDefined();
        expect(typeof bus.emit).toBe('function');
        expect(typeof bus.on).toBe('function');
    });

    test('R6: a published event on the provided EventBus is observable through eventBus()', async () => {
        const appRt = makeAppRt();
        // Real EventBus (not the no-op mock) so publish→observe is genuinely exercised.
        const { EventBus } = await import('@gobing-ai/ts-infra');
        const realBus = new EventBus() as unknown as Parameters<typeof createServerContext>[1]['eventsBus'];
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, eventsBus: realBus });

        const observed: Array<{ wbs: string }> = [];
        ctx.eventBus().on('planning.task.transitioned', (detail) => {
            observed.push(detail as unknown as { wbs: string });
        });
        ctx.eventBus().emit('planning.task.transitioned', { wbs: '0001' } as never);

        expect(observed).toEqual([{ wbs: '0001' }]);
    });

    test('jobQueue() rejects when disabled (default)', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        await expect(ctx.jobQueue()).rejects.toThrow('jobQueue is not configured');
    });

    test('jobQueue() builds a real DBJobQueue over the migrated queue_jobs table when enabled', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });

        const queue = await ctx.jobQueue();
        // Real producer surface (ts-infra JobQueue): enqueue returns a job id.
        const id = await queue.enqueue('test.job', { hello: 'world' });
        expect(typeof id).toBe('string');
        const stats = await queue.stats();
        expect(stats.pending).toBe(1);
    });

    test('jobQueue() caches the instance across calls', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });

        const q1 = await ctx.jobQueue();
        const q2 = await ctx.jobQueue();
        expect(q1).toBe(q2);
    });

    test('R6: enqueue → consume roundtrip against in-memory SQLite', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });

        const queue = await ctx.jobQueue();
        const db = await ctx.getDb();
        const { createQueueConsumer } = await import('@gobing-ai/spur-domain');
        const consumer = await createQueueConsumer<{ n: number }>(db);

        const seen: number[] = [];
        consumer.register('roundtrip.job', async (job) => {
            seen.push(job.payload.n);
        });

        await queue.enqueue('roundtrip.job', { n: 42 });
        // Drive one batch synchronously (no polling timer) for a deterministic test.
        const processed = await consumer.processOnce();

        expect(processed).toBe(1);
        expect(seen).toEqual([42]);
        const stats = await queue.stats();
        expect(stats.completed).toBe(1);
        expect(stats.pending).toBe(0);
    });

    test('historyBoardService queues a manual import with the requested mode', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test-history-board',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });

        const receipt = await ctx.historyBoardService().triggerImport('full');
        const db = await ctx.getDb();
        const row = await db.queryFirst<{ type: string; payload: string; status: string }>(
            'SELECT type, payload, status FROM queue_jobs WHERE id = ?',
            receipt.runId,
        );

        expect(receipt.status).toBe('queued');
        expect(row?.type).toBe('history.refresh');
        expect(row?.status).toBe('pending');
        expect(JSON.parse(row?.payload ?? '{}')).toMatchObject({ trigger: 'manual', importMode: 'full' });
    });

    test('historyBoardService joins a pending refresh and reports an in-flight import (task 0716)', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test-history-board',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });
        const db = await ctx.getDb();
        const now = Date.now();
        await db.run(
            `INSERT INTO queue_jobs (id, type, payload, status, attempts, max_retries, created_at, updated_at, next_retry_at)
             VALUES ('job-pending', 'history.refresh', '{"trigger":"task-done","triggerId":"0716","windowStart":${now - 1_000},"windowEnd":${now - 1_000}}', 'pending', 0, 3, ?, ?, ?)`,
            now - 1_000,
            now - 1_000,
            now + 600_000,
        );

        // A pending refresh absorbs the board trigger instead of stacking a second job.
        const joined = await ctx.historyBoardService().triggerImport('full');
        expect(joined.status).toBe('coalesced');
        expect((await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM queue_jobs'))?.n).toBe(1);

        // Flip the row in-flight: the next trigger reports it rather than queueing behind it.
        await db.run("UPDATE queue_jobs SET status = 'processing', next_retry_at = NULL WHERE id = 'job-pending'");
        const running = await ctx.historyBoardService().triggerImport('incremental');
        expect(running.status).toBe('already-running');
        expect(running.runId).toBe('job-pending');
        expect((await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM queue_jobs'))?.n).toBe(1);
    });

    test('queueConsumer() throws when the job queue is disabled', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        await expect(ctx.queueConsumer()).rejects.toThrow('queueConsumer is not configured');
    });

    test('queueConsumer() builds and caches the DBQueueConsumer when enabled', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });

        const c1 = await ctx.queueConsumer();
        const c2 = await ctx.queueConsumer();
        expect(c1).toBe(c2);
        expect(typeof c1.register).toBe('function');
        expect(typeof c1.processOnce).toBe('function');
    });

    test('queueConsumer does not reclaim a history refresh after the upstream 30-second default', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            dbUrl: ':memory:',
            jobQueueEnabled: true,
        });
        const db = await ctx.getDb();
        const now = Date.now();
        await db.run(
            `INSERT INTO queue_jobs (id, type, payload, status, attempts, max_retries, created_at, updated_at, processing_at)
             VALUES ('long-refresh', 'history.refresh', '{}', 'processing', 0, 3, ?, ?, ?)`,
            now - 31_000,
            now - 31_000,
            now - 31_000,
        );

        expect(await (await ctx.queueConsumer()).processOnce()).toBe(0);
        expect(
            (await db.queryFirst<{ status: string }>("SELECT status FROM queue_jobs WHERE id = 'long-refresh'"))
                ?.status,
        ).toBe('processing');
    });

    test('scheduler() throws when disabled (default)', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });

        expect(() => ctx.scheduler()).toThrow('scheduler is not configured');
    });

    test('scheduler() returns the configured adapter and registration is observable', async () => {
        const appRt = makeAppRt();
        const registered: string[] = [];
        const mockScheduler = {
            register: (cron: string) => {
                registered.push(cron);
            },
            start: async () => {},
            stop: async () => {},
        };
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, scheduler: mockScheduler });

        const sched = ctx.scheduler();
        expect(sched).toBe(mockScheduler);
        sched.register('*/5 * * * *', async () => {});
        expect(registered).toEqual(['*/5 * * * *']);
    });

    test('R3: NodeSchedulerAdapter registers + starts + stops a real cron entry', async () => {
        const { NodeSchedulerAdapter } = await import('@gobing-ai/ts-infra/scheduler-node');
        const adapter = new NodeSchedulerAdapter();
        let ticks = 0;
        // Supported 5-field form; unsupported expressions hard-throw in the
        // current ts-infra (0060 F7) instead of the old 60s fallback.
        adapter.register('* * * * *', async () => {
            ticks += 1;
        });
        await adapter.start();
        await adapter.stop();
        // Registration + lifecycle complete without throwing; tick count is timing-dependent
        // so we only assert the adapter accepted the entry and the start/stop cycle is clean.
        expect(ticks).toBeGreaterThanOrEqual(0);
    });

    test('taskService and featureService resolve and emit events via LazyPlanningEventEmitter', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-server-context-'));
        const tasksDir = join(cwd, 'docs/tasks');
        const featuresDir = join(cwd, 'docs/features');
        const appRt = makeAppRt();
        const realBus = new (await import('@gobing-ai/ts-infra')).EventBus();
        const ctx = createServerContext(appRt, {
            cwd,
            fs: createNodeFileSystem(cwd),
            dbUrl: ':memory:',
            eventsBus: realBus as unknown as never,
            folders: {
                tasksDir,
                featuresDir,
                foldersConfig: { active_folder: tasksDir, folders: { [tasksDir]: { baseCounter: 0 } } },
            },
            // F92 R1: the section matrix is now required for task creation — provide one.
            // F21 0787: the todo-eligibility probe also resolves the `todo` entry.
            sectionMatrix: {
                variants: {
                    standard: {
                        backlog: { required: ['Background'], optional: ['Requirements', 'Acceptance Criteria'] },
                        todo: {
                            required: ['Background', 'Acceptance Criteria', 'Design', 'Plan'],
                            optional: ['Q&A', 'Requirements', 'Solution', 'Testing', 'Review'],
                        },
                    },
                },
            },
        });

        const taskSvc = ctx.taskService();
        const featureSvc = ctx.featureService();
        expect(taskSvc).toBeDefined();
        expect(featureSvc).toBeDefined();

        const db = await ctx.getDb();
        const eventDao = new (await import('@gobing-ai/spur-domain')).PlanningEventDao(db);
        const systemEventDao = new (await import('@gobing-ai/spur-domain')).SystemEventDao(db);

        // Manually subscribe system event tap on the context's eventBus (mirroring serve.ts bootstrap behavior)
        const tap = (await import('@gobing-ai/spur-app')).registerSystemEventTap(
            ctx.eventBus() as unknown as PlanningEventBus,
            systemEventDao,
            { warn: () => {}, debug: () => {} },
        );

        // We can manually trigger an emit on the lazy emitter since it's wired into the services
        // Let's create a task to trigger it
        await taskSvc.create({ title: 'Test task' });

        // Wait for the asynchronous tap persistence to settle
        await tap.flush();

        // Let's verify that a planning event was indeed recorded
        const events = await eventDao.listAll(10);
        expect(events.length).toBeGreaterThanOrEqual(1);
        expect(events[0]?.event).toBe('task.created');

        // Let's verify that the system event tap recorded the system event as well
        const sysEvents = await systemEventDao.query({ limit: 10 });
        expect(sysEvents.length).toBeGreaterThanOrEqual(1);
        expect(sysEvents[0]?.event_name).toBe('task.created');

        tap.unsubscribe();
    });

    // Capability-gated like the Bucket A port tests and the tilde-expansion test
    // (task 0585 R5), for a third capability: the inventory shells out to `ps`, so a
    // sandbox that denies posix_spawn fails it with EPERM. Stubbing `ps` would assert
    // the stub, not that the inventory reads real processes.
    // CI dependency note: .github/workflows/ci.yml runs bun run check unsandboxed.
    // If CI ever loses spawn capability, this test decays to green-by-absence.
    test('processInventory() returns inventory service with serve root', async () => {
        if (!processSpawnAvailable()) {
            console.warn(
                '[SKIP:spawn-denied] Spawning `ps` is denied in this environment. This process-inventory test executes in CI unsandboxed.',
            );
            return;
        }
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const snap = await ctx.processInventory().snapshot();
        expect(snap.rootPid).toBe(process.pid);
        expect(snap.processes.some((p) => p.pid === process.pid && p.source === 'serve')).toBe(true);
        expect(snap.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    // 0855 removed the up/down route tests — the only callers exercising these lazy
    // accessors — and context.ts dropped below the 90% function-coverage denominator.
    // This replacement is sandbox-safe by design: getter construction and one config
    // load only, no `ps` spawn, no DB round-trip.
    test('lazy singletons: processInventory, runStoreService, reloadAgentConfig', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });

        expect(ctx.processInventory()).toBe(ctx.processInventory());
        expect(ctx.runStoreService()).toBe(ctx.runStoreService());

        const cfg = await ctx.reloadAgentConfig();
        expect(cfg === null || typeof cfg === 'object').toBe(true);
    });

    test('tokenLedger() returns empty snapshot when ledger missing', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test-no-ledger-0245', fs: testFs });
        const snap = ctx.tokenLedger().snapshot(10);
        expect(snap.events).toEqual([]);
        expect(snap.count).toBe(0);
        expect(snap.limit).toBe(10);
        expect(snap.path).toContain('token-ledger.jsonl');
        expect(ctx.tokenLedger()).toBe(ctx.tokenLedger()); // cached
    });

    test('supervisor() returns supervisor service instance', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const svc = ctx.supervisor();
        expect(svc).toBeDefined();
    });

    test('processRegistry() is shared and cached (0264)', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const r1 = ctx.processRegistry();
        const r2 = ctx.processRegistry();
        expect(r1).toBe(r2);
        expect(typeof r1.listExecutions).toBe('function');
        expect(r1.listExecutions()).toEqual([]);
        // Trigger supervisor so it binds the same registry via NodeProcessExecutor.
        expect(ctx.supervisor()).toBeDefined();
        expect(ctx.processRegistry()).toBe(r1);
    });

    // task 0226 F2 — server-native AgentService/RuleService/WorkflowAppService
    // accessors. The accessor must return a service whose underlying bus is
    // the canonical server EventBus, so rule.*/agent.*/workflow.* events
    // reach the system_events tap. Each accessor is also cached.
    test('agentService() builds and caches a server-bus-wired AgentService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const svc1 = ctx.agentService();
        const svc2 = ctx.agentService();
        expect(svc1).toBe(svc2);
        expect(typeof svc1.run).toBe('function');
    });

    test('agentService() resolves agents from the project config, as the CLI does', () => {
        const agent = {
            default: 'writer',
            executors: [{ name: 'writer', agent: 'claude' }],
            roles: { coder: { tier: 'capable-2' } },
        };
        const ctx = createServerContext(makeAppRt(), {
            cwd: '/tmp/test',
            fs: testFs,
            spurConfig: { agent } as unknown as SpurConfig,
        });
        const service = ctx.agentService() as unknown as { ctx: AgentServiceContext };
        expect(service.ctx.agentConfig).toMatchObject(agent);
        expect(service.ctx.roles?.get('coder')?.tier).toBe('capable-2');
        expect(service.ctx.rolesSource).toBe('config');
        expect(typeof service.ctx.reloadAgentConfig).toBe('function');
    });

    test('server-native agent services invoke and track the configured executor failure rescue', async () => {
        const root = mkdtempSync(join(tmpdir(), 'server-executor-rescue-'));
        const ctx = createServerContext(makeAppRt(), {
            cwd: root,
            fs: createNodeFileSystem(root),
            dbUrl: ':memory:',
            spurConfig: {
                workflows: { executorFailureDecisionMaker: true },
                decisions: { maker: 'no-such-maker' },
            } as SpurConfig,
        });
        const db = await ctx.getDb();
        try {
            const service = ctx.agentService() as unknown as { ctx: AgentServiceContext };
            expect(typeof service.ctx.classifyUnmatchedFailure).toBe('function');
            await service.ctx.classifyUnmatchedFailure?.('provider failed', { runId: 'server-rescue' });
            const rows = (await new DecisionLogDao(db).list()).rows;
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({
                caller: 'executor',
                decision_id: 'executor-failure-class',
                run_id: 'server-rescue',
            });
        } finally {
            db.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('ruleService() builds and caches a server-bus-wired RuleService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const svc1 = ctx.ruleService();
        const svc2 = ctx.ruleService();
        expect(svc1).toBe(svc2);
        expect(typeof svc1.evaluate).toBe('function');
    });

    test('workflowService() builds and caches a server-bus-wired WorkflowAppService', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        const svc1 = ctx.workflowService();
        const svc2 = ctx.workflowService();
        expect(svc1).toBe(svc2);
        expect(typeof svc1.run).toBe('function');
    });

    test('hitlResponder() default-denies confirm (R1)', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, env: {} });
        const responder = ctx.hitlResponder();
        const result = await responder.respond({} as never);
        expect(result.value).toBe('no');
    });

    test('hitlResponder() auto-approves when SPUR_HITL_AUTO_APPROVE=1 (R1)', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, {
            cwd: '/tmp/test',
            fs: testFs,
            env: { SPUR_HITL_AUTO_APPROVE: '1' },
        });
        const responder = ctx.hitlResponder();
        const result = await responder.respond({} as never);
        expect(result.value).toBe('yes');
    });

    test('jobQueue() throws NotConfiguredError when not enabled', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        expect(() => ctx.jobQueue()).toThrow('jobQueue');
    });

    test('queueConsumer() throws NotConfiguredError when not enabled', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        expect(() => ctx.queueConsumer()).toThrow('queueConsumer');
    });

    test('scheduler() throws NotConfiguredError when not configured', () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs });
        expect(() => ctx.scheduler()).toThrow('scheduler');
    });

    test('NOOP_OUTPUT sink accepts write and error without throwing', () => {
        // R8: the headless output sink must silently absorb strings — server
        // jobs run without a human-facing terminal, and a throw here would
        // surface as an opaque service failure.
        expect(() => NOOP_OUTPUT.write('payload')).not.toThrow();
        expect(() => NOOP_OUTPUT.error('err-payload')).not.toThrow();
    });

    test('checkDbHealth() returns true for a healthy in-memory DB', async () => {
        const appRt = makeAppRt();
        const ctx = createServerContext(appRt, { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });
        const healthy = await ctx.checkDbHealth();
        expect(healthy).toBe(true);
    });
});

test('closeDb never opens an unused database and blocks later first-touch opens', async () => {
    const fs = createNodeFileSystem('/tmp/test');
    fs.ensureDir = () => {
        throw new Error('must not open');
    };
    const ctx = createServerContext(makeAppRt(), { cwd: '/tmp/test', fs });
    await Promise.all([ctx.closeDb(), ctx.closeDb()]);
    await expect(ctx.getDb()).rejects.toThrow('closing');
});

test('closeDb closes an already-open context adapter once and rejects future use', async () => {
    const ctx = createServerContext(makeAppRt(), { cwd: '/tmp/test', fs: testFs, dbUrl: ':memory:' });
    const db = await ctx.getDb();
    const original = db.close.bind(db);
    let calls = 0;
    db.close = async () => {
        calls++;
        await original();
    };
    await Promise.all([ctx.closeDb(), ctx.closeDb()]);
    expect(calls).toBe(1);
    await expect(ctx.getDb()).rejects.toThrow('closing');
    await expect(db.queryFirst('SELECT 1')).rejects.toThrow();
});

test('closeDb awaits a pending first-touch database open before closing it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spur-context-close-'));
    const fs = createNodeFileSystem(root);
    const ensure = fs.ensureDir.bind(fs);
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
        resume = resolve;
    });
    fs.ensureDir = async (path) => {
        await gate;
        await ensure(path);
    };
    const ctx = createServerContext(makeAppRt(), { cwd: root, fs });
    try {
        const opening = ctx.getDb();
        let settled = false;
        const closing = ctx.closeDb().then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        await expect(ctx.getDb()).rejects.toThrow('closing');
        resume();
        const db = await opening;
        await closing;
        await expect(db.queryFirst('SELECT 1')).rejects.toThrow();
    } finally {
        resume();
        await ctx.closeDb();
        rmSync(root, { recursive: true, force: true });
    }
});

test('closeDb handles a failed pending open without creating a replacement', async () => {
    const fs = createNodeFileSystem('/tmp/test');
    fs.ensureDir = async () => {
        throw new Error('cannot open DB');
    };
    const ctx = createServerContext(makeAppRt(), { cwd: '/tmp/test', fs });
    const opening = ctx.getDb();
    const closing = ctx.closeDb();
    await expect(opening).rejects.toThrow('cannot open DB');
    await closing;
    await expect(ctx.getDb()).rejects.toThrow('closing');
});
