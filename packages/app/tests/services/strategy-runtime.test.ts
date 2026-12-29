import { describe, expect, spyOn, test, vi } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars, type SpurConfig, spurConfigSchema } from '@gobing-ai/spur-config';
import {
    CoordinationRunDao,
    type DbAdapter,
    ProjectClaimDao,
    ProjectStrategyDao,
    SystemEventDao,
    TaskClaimDao,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parse as yamlParse } from 'yaml';
import {
    type A2aSendMessage,
    type A2aSendOptions,
    type A2aTaskOutcome,
    A2aTaskService,
    DEFAULT_STRATEGY,
    FLEET_AUTO_TAG,
    FleetService,
    gtdStrategy,
    normalizeProjectPath,
    ProjectRegistry,
    restStrategy,
    type StrategyContext,
    type StrategyResult,
    StrategyRuntime,
    type StrategyRuntimeContext,
    type TaskSummary,
} from '../../src/index';
import { InboxService } from '../../src/services/inbox-service';
import { createMigratedDb } from '../helpers';

/**
 * Test fixture with the pre-G11 ts-db DAO surface, backed by {@link InboxService} (G11 R2
 * retired the ts-db `InboxMessageDao`; the rebuilt table has no `inject_*` columns). Seeds are
 * `kind: 'request'` and carry `task_id` so the strategy's attempt count reads the column.
 */
function legacyInbox(db: DbAdapter) {
    const service = new InboxService({ getDb: async () => db });
    const taskIdOf = (requestKey: string) => /^fleet:task:([^:]+):/.exec(requestKey)?.[1];
    return {
        async enqueue(fromId: string | null, toId: string, body: string) {
            return (await service.send({ from: fromId ?? 'operator', to: toId, body })).message.id;
        },
        async enqueueIdempotent(fromId: string | null, toId: string, body: string, requestKey: string) {
            const taskId = taskIdOf(requestKey);
            const { message, replayed } = await service.send({
                from: fromId ?? 'operator',
                to: toId,
                body,
                kind: 'request',
                requestKey,
                ...(taskId !== undefined ? { taskId } : {}),
            });
            return { id: message.id, replayed };
        },
        async drainPending(member: string) {
            return service.claim(member, 100);
        },
        async getById(id: string) {
            return service.get(id);
        },
        async inbox(member: string) {
            return service.list(member, 'in', { limit: 100 });
        },
    };
}

// ---------------------------------------------------------------------------
// Harness (mirrors write-slot-service.test.ts conventions)
// ---------------------------------------------------------------------------

const EXECUTORS_YAML = `agent:
  executors:
    - name: writer
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
    - name: readonly
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: unavailable
            provenance: native-known
`;

function parseConfig(yaml: string): SpurConfig {
    return spurConfigSchema.parse(yamlParse(yaml));
}

const FLEET = {
    members: [
        { id: 'orch', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
        { id: 'coder', executor: 'writer' },
        { id: 'reader', executor: 'readonly' },
    ],
    orchestrator: 'orch',
};

/**
 * The project's merged config carrying the fleet section — the 0858 carrier.
 * A declared roster runs only when `enabled` is true, which is the state these
 * dispatch rigs assert (an absent or disabled fleet starts nothing).
 */
function fleetConfig(extra?: Record<string, unknown>): SpurConfig {
    const base = parseConfig(EXECUTORS_YAML);
    return spurConfigSchema.parse({
        ...base,
        agent: { ...base.agent, fleet: { enabled: true, ...FLEET, ...extra } },
    });
}

/** A todo candidate with frontmatter knobs; `tags`/`priority` opt it in or out. */
function task(
    wbs: string,
    opts?: { status?: string; tags?: string[]; priority?: string; assignee?: string },
): Pick<TaskSummary, 'wbs' | 'name' | 'status' | 'filePath' | 'dependencies' | 'feature_id' | 'frontmatter'> {
    const frontmatter: Record<string, unknown> = {};
    if (opts?.tags !== undefined) frontmatter.tags = opts.tags;
    if (opts?.priority !== undefined) frontmatter.priority = opts.priority;
    if (opts?.assignee !== undefined) frontmatter.assignee = opts.assignee;
    // TaskSummary now promotes the graph and the feature link (session review); a fixture row
    // carries them explicitly so it matches the service's real shape.
    return {
        wbs,
        name: `task ${wbs}`,
        status: opts?.status ?? 'todo',
        filePath: `/x/${wbs}_t.md`,
        dependencies: [],
        feature_id: (frontmatter.feature_id as string | undefined) ?? null,
        frontmatter,
    };
}

async function makeProject(): Promise<{ project: string; cleanup: () => Promise<void> }> {
    const base = await mkdtemp(join(tmpdir(), 'spur-strategy-'));
    await mkdir(join(base, 'proj', '.spur'), { recursive: true });
    const project = normalizeProjectPath(join(base, 'proj'));
    return {
        project,
        cleanup: async () => {
            await rm(base, { recursive: true, force: true });
        },
    };
}

/** One recorded dispatch, synthesized from the dispatch service's send call. */
interface RecordedDispatch {
    member: string;
    fromId: string;
    body: string;
    requestKey?: string;
    taskId?: string;
    parentRunId?: string;
}

interface Rig {
    project: string;
    db: DbAdapter;
    dao: ProjectStrategyDao;
    claims: ProjectClaimDao;
    runtime: StrategyRuntime;
    /** Every request the runtime sent through the real dispatch service. */
    enqueued: RecordedDispatch[];
    candidates: ReturnType<typeof task>[];
    blocked: Record<string, string | null>;
    cleanup: () => Promise<void>;
}

/**
 * Temp project + fleet declaration + migrated DB + wired StrategyRuntime.
 *
 * `noFleet` builds the rig WITHOUT the `agent.fleet` section — the 0858 carrier's
 * "no declaration" state (the retired `.spur/fleet.json` file no longer models it).
 */
async function makeRig(opts?: {
    strategy?: string;
    noFleet?: boolean;
    fleet?: Record<string, unknown>;
    diskDb?: boolean;
}): Promise<Rig> {
    const { project, cleanup } = await makeProject();
    // Lane mode runs `git worktree list` against the project, so a lane-bearing rig needs a repo.
    if (opts?.fleet?.maxWriters !== undefined) {
        // Lane mode opens a real `git worktree`, which needs at least one commit to branch from.
        execFileSync('git', ['init', '-q'], { cwd: project });
        execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'rig'], {
            cwd: project,
            env: {
                ...getEnvVars(),
                GIT_AUTHOR_NAME: 'rig',
                GIT_AUTHOR_EMAIL: 'rig@example.com',
                GIT_COMMITTER_NAME: 'rig',
                GIT_COMMITTER_EMAIL: 'rig@example.com',
            },
        });
    }
    const db = await createMigratedDb(opts?.diskDb ? join(project, '.spur', 'spur.db') : undefined);
    if (opts?.strategy !== undefined) {
        await new ProjectStrategyDao(db).set(project, opts.strategy);
    }
    const candidates = [
        task('0840', { tags: [FLEET_AUTO_TAG], priority: 'P1' }),
        task('0841', { tags: [FLEET_AUTO_TAG, 'other'], priority: 'P0' }),
        task('0842'),
        task('0843', { tags: [FLEET_AUTO_TAG], priority: 'P0' }),
    ];
    const blocked: Record<string, string | null> = {};
    const fleet = new FleetService({
        spurConfig: opts?.noFleet === true ? parseConfig(EXECUTORS_YAML) : fleetConfig(opts?.fleet),
        fs: createNodeFileSystem(project),
        registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
        openDb: async () => db,
    });
    // G71 R1 / G82 1545: the REAL dispatch service over the rig's db, wrapped only to record sends.
    const enqueued: RecordedDispatch[] = [];
    const inner = new A2aTaskService({
        getDb: async () => db,
        fs: createNodeFileSystem(project),
        runDir: join(project, '.spur', 'run'),
        cwd: project,
    });
    const dispatch = {
        send: async (member: { instanceId: string }, message: A2aSendMessage, options: A2aSendOptions = {}) => {
            const sent = await inner.send(member, message, options);
            if (sent.task !== undefined) {
                enqueued.push({
                    member: member.instanceId,
                    fromId: message.from,
                    body: message.body,
                    ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
                    ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
                    ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
                });
            }
            return sent;
        },
        get: (member: { instanceId: string }, taskId: string): Promise<A2aTaskOutcome | null> =>
            inner.get(member, taskId),
    };
    const ctx: StrategyRuntimeContext = {
        openDb: async () => db,
        tasks: { list: async () => candidates },
        ready: async () => true,
        fleet,
        dependencyBlocked: async (_projectPath, wbs) => blocked[wbs] ?? null,
        dispatch,
    };
    return {
        project,
        db,
        dao: new ProjectStrategyDao(db),
        claims: new ProjectClaimDao(db),
        runtime: new StrategyRuntime(ctx),
        enqueued,
        candidates,
        blocked,
        cleanup,
    };
}

// ---------------------------------------------------------------------------
// Pure strategy units — the frozen select() contracts over synthetic contexts
// ---------------------------------------------------------------------------

function pureCtx(overrides?: Partial<StrategyContext>): StrategyContext {
    return {
        projectPath: '/tmp/p',
        strategyVersion: 3,
        ownerEpoch: 2,
        candidates: [],
        idleInstances: [],
        dependencyBlocked: () => null,
        dispatchAttempts: new Map(),
        memberLifecycle: new Map(),
        ...overrides,
    };
}

describe('restStrategy.select (0838 R2)', () => {
    test('zero decisions, one rest-after-drain hold PER candidate', () => {
        const result = restStrategy.select(
            pureCtx({ candidates: [task('0840', { tags: [FLEET_AUTO_TAG] }), task('0841')] }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toEqual([
            { wbs: '0840', reason: 'rest-after-drain' },
            { wbs: '0841', reason: 'rest-after-drain' },
        ]);
    });
});

describe('gtdStrategy.select (0838 R3/R4)', () => {
    test('1579: an explicitly assigned remote writer needs a ready binding and a fresh reviewer', () => {
        const writer = {
            instanceId: 'remote-coder',
            a2a: 'http://peer.invalid',
            executor: '',
            enabled: true,
            writeCapable: false,
            capabilityState: 'unknown' as const,
        };
        const reviewer = {
            instanceId: 'reviewer',
            role: 'reviewer' as const,
            executor: 'reviewer-profile',
            enabled: true,
            writeCapable: false,
            capabilityState: 'unavailable' as const,
        };
        const context = pureCtx({
            candidates: [task('0801', { tags: [FLEET_AUTO_TAG], assignee: writer.instanceId })],
            idleInstances: [writer, reviewer],
            lanes: { maxWriters: 1, filesOf: () => [], inUse: [] },
        });
        expect(gtdStrategy.select(context).decisions).toEqual([]);
        expect(gtdStrategy.select({ ...context, remoteWriters: new Set([writer.instanceId]) }).decisions).toMatchObject(
            [{ instanceId: writer.instanceId, requiresWrite: true }],
        );
    });

    test('1581 R3: a hold names every eligible coder whose allowlist excludes task.run', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: ['coder-a', 'coder-b', 'reviewer'].map((instanceId) => ({
                    instanceId,
                    role: instanceId === 'reviewer' ? 'reviewer' : 'coder',
                    executor: 'writer',
                    enabled: true,
                    writeCapable: true,
                    capabilityState: 'available',
                    accepts: ['task.verify'],
                })),
            }),
        );
        expect(result.holds).toEqual([
            { wbs: '0801', reason: 'member-does-not-accept', detail: 'coder-a, coder-b exclude task.run' },
        ]);
    });
    test('priority chooses the work before a scarce idle instance is consumed', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [
                    task('0801', { tags: [FLEET_AUTO_TAG], priority: 'P3' }),
                    task('0802', { tags: [FLEET_AUTO_TAG], priority: 'P0' }),
                ],
                idleInstances: [
                    {
                        instanceId: 'writer',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
            }),
        );
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0802']);
        expect(result.holds).toEqual([{ wbs: '0801', reason: 'no-idle-instance' }]);
    });
    test('five-step precedence: every skip gets exactly one hold reason, first failure wins', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [
                    task('0801'), // no tags → unauthorized
                    // G71 R1: a WIP task is a candidate now (it is resumed work), so this
                    // step is exercised through the runtime's readiness gate instead — the
                    // same input the real selectNext hands the strategy.
                    task('0802', { tags: [FLEET_AUTO_TAG] }), // not-ready (ready() false)
                    task('0803', { tags: [FLEET_AUTO_TAG] }), // unmet-dependency (below)
                    task('0804', { tags: [FLEET_AUTO_TAG] }), // dispatches
                    task('0805', { tags: [FLEET_AUTO_TAG] }), // no idle instance left
                    task('0806', { tags: [FLEET_AUTO_TAG] }), // executor-unavailable pops the broken member
                    task('0807', { tags: [FLEET_AUTO_TAG] }), // then no idle again
                ],
                idleInstances: [
                    {
                        instanceId: 'proj-coder',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'proj-broken',
                        executor: '',
                        enabled: true,
                        writeCapable: false,
                        capabilityState: 'unknown',
                    },
                ],
                dependencyBlocked: (wbs) => (wbs === '0803' ? '0802' : null),
                ready: (wbs) => wbs !== '0802',
            }),
        );
        expect(result.holds).toEqual([
            { wbs: '0801', reason: 'unauthorized' },
            { wbs: '0802', reason: 'not-ready' },
            { wbs: '0803', reason: 'unmet-dependency', detail: '0802' },
            { wbs: '0805', reason: 'executor-unavailable' }, // pops the broken member
            { wbs: '0806', reason: 'no-idle-instance' },
            { wbs: '0807', reason: 'no-idle-instance' },
        ]);
        expect(result.decisions).toHaveLength(1);
        expect(result.decisions[0]).toEqual({
            projectPath: '/tmp/p',
            instanceId: 'proj-coder',
            ownerEpoch: 2,
            strategyVersion: 3,
            requiresWrite: true,
            taskId: '0804',
        });
    });

    test('G73 R3: a blocked member is unavailable, and the hold names it (task 1080)', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: [
                    {
                        instanceId: 'proj-blocked',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
                // The reported lifecycle, not the process state: the member's process is
                // alive and would otherwise be dispatched to.
                memberLifecycle: new Map([['proj-blocked', 'blocked' as const]]),
            }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toEqual([
            { wbs: '0801', reason: 'member-blocked', detail: 'proj-blocked reported blocked (waiting on a human)' },
        ]);
    });

    test('G73 R3: only the blocked member is held — an idle sibling still receives work', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: [
                    {
                        instanceId: 'proj-blocked',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'proj-idle',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
                memberLifecycle: new Map([
                    ['proj-blocked', 'blocked' as const],
                    ['proj-idle', 'idle' as const],
                ]),
            }),
        );
        expect(result.decisions.map((decision) => decision.instanceId)).toEqual(['proj-idle']);
        expect(result.holds).toEqual([]);
    });

    test('G73 R3: a member with no reported lifecycle stays available (absent never blocks)', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: [
                    {
                        instanceId: 'proj-quiet',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
            }),
        );
        expect(result.decisions.map((decision) => decision.instanceId)).toEqual(['proj-quiet']);
    });

    test('G71 R1: a wip fleet:auto candidate is dispatchable (interrupted work is still work)', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG], status: 'wip' })],
                idleInstances: [
                    {
                        instanceId: 'writer',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
            }),
        );
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0801']);
        expect(result.holds).toEqual([]);
    });

    test('survivors order by priority ascending then wbs; a missing priority sorts last (P9 sentinel)', () => {
        const result: StrategyResult = gtdStrategy.select(
            pureCtx({
                candidates: [
                    task('0805', { tags: [FLEET_AUTO_TAG] }), // no priority → last
                    task('0803', { tags: [FLEET_AUTO_TAG], priority: 'P1' }),
                    task('0802', { tags: [FLEET_AUTO_TAG], priority: 'P2' }),
                    task('0801', { tags: [FLEET_AUTO_TAG], priority: 'P0' }),
                    task('0804', { tags: [FLEET_AUTO_TAG], priority: 'P1' }),
                ],
                idleInstances: [
                    {
                        instanceId: 'i1',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'i2',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'i3',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'i4',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                    {
                        instanceId: 'i5',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
            }),
        );
        expect(result.holds).toEqual([]);
        expect(result.decisions.map((d) => d.taskId)).toEqual(['0801', '0803', '0804', '0802', '0805']);
    });

    test('a proven read-only member dispatches with requiresWrite false — the 0837 claim gate decides the rest', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: [
                    {
                        instanceId: 'proj-reader',
                        executor: 'readonly',
                        enabled: true,
                        writeCapable: false,
                        capabilityState: 'unavailable',
                    },
                ],
            }),
        );
        expect(result.decisions[0]?.requiresWrite).toBe(false);
    });

    test('G71 R1: an in-flight attempt holds its own task specifically and blocks every other write dispatch', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [
                    task('0801', { tags: [FLEET_AUTO_TAG], priority: 'P0' }),
                    task('0802', { tags: [FLEET_AUTO_TAG], priority: 'P0' }),
                ],
                idleInstances: [
                    {
                        instanceId: 'writer',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
                // 0801 has an attempt with no definite receipt; 0801's readiness stays
                // true (the runtime only folds completed/exhausted into `ready`).
                dispatchAttempts: new Map([['0801', { attempt: 2 }]]),
            }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toContainEqual({
            wbs: '0801',
            reason: 'dispatch-in-flight',
            detail: 'attempt 2 has no terminal receipt yet',
        });
        expect(result.holds).toContainEqual({
            wbs: '0802',
            reason: 'dispatch-in-flight',
            detail: 'waiting on in-flight dispatch 0801 (attempt 2)',
        });
    });

    test('G71 R1: a definite receipt no longer holds the pipeline — the task dispatches again', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG], priority: 'P0' })],
                idleInstances: [
                    {
                        instanceId: 'writer',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
                dispatchAttempts: new Map([['0801', { attempt: 1, receipt: 'failed' as const }]]),
            }),
        );
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0801']);
        expect(result.holds).toEqual([]);
    });

    test('G71 R1: an unauthorized candidate keeps its own reason while another dispatch is in flight', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] }), task('0802')],
                idleInstances: [
                    {
                        instanceId: 'writer',
                        executor: 'writer',
                        enabled: true,
                        writeCapable: true,
                        capabilityState: 'available',
                    },
                ],
                dispatchAttempts: new Map([['0801', { attempt: 1 }]]),
            }),
        );
        expect(result.holds).toContainEqual({ wbs: '0802', reason: 'unauthorized' });
        expect(result.holds).toContainEqual({
            wbs: '0801',
            reason: 'dispatch-in-flight',
            detail: 'attempt 1 has no terminal receipt yet',
        });
    });
});

describe('gtdStrategy.select lane admission with an unknown footprint (1746)', () => {
    const writer = {
        instanceId: 'writer',
        executor: 'writer',
        enabled: true,
        writeCapable: true,
        capabilityState: 'available' as const,
    };
    const writers = () => [writer, { ...writer, instanceId: 'writer2' }];
    const laneContext = (
        filesOf: (wbs: string) => string[],
        inUse: Array<{ wbs: string; files: string[] }>,
        maxWriters = 2,
    ) => ({ maxWriters, filesOf, inUse });

    test('AC1/R1: a candidate with no usable declaration does not join an in-flight lane', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: writers(),
                lanes: laneContext(() => [], [{ wbs: '0800', files: ['src/a.ts'] }]),
            }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toEqual([
            { wbs: '0801', reason: 'file-overlap', detail: '0801 has no usable file declaration' },
        ]);
    });

    test('R2: a declared candidate does not join a lane whose declaration is missing', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: writers(),
                lanes: laneContext(() => ['src/b.ts'], [{ wbs: '0800', files: [] }]),
            }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toEqual([
            { wbs: '0801', reason: 'file-overlap', detail: '0800 has no usable file declaration' },
        ]);
    });

    test('AC2/R2: a candidate with no usable declaration runs alone', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: writers(),
                lanes: laneContext(() => [], []),
            }),
        );
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0801']);
        expect(result.holds).toEqual([]);
    });

    test('AC4/R3: tasks that declare the same file to create do not run together', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] }), task('0802', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: writers(),
                lanes: laneContext(
                    (wbs) => (wbs === '0801' ? ['src/a.ts', 'src/new.ts'] : ['src/b.ts', 'src/new.ts']),
                    [],
                ),
            }),
        );
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0801']);
        expect(result.holds).toEqual([{ wbs: '0802', reason: 'file-overlap', detail: '0801 src/new.ts' }]);
    });

    test('the writer cap is checked before the unknown-footprint clash', () => {
        const result = gtdStrategy.select(
            pureCtx({
                candidates: [task('0801', { tags: [FLEET_AUTO_TAG] })],
                idleInstances: writers(),
                lanes: laneContext(() => [], [{ wbs: '0800', files: ['src/a.ts'] }], 1),
            }),
        );
        expect(result.decisions).toEqual([]);
        expect(result.holds).toEqual([{ wbs: '0801', reason: 'writer-cap', detail: '1/1' }]);
    });

    test('AC6/R5: single-writer mode still holds undeclared work by dispatch-in-flight', () => {
        const candidate = task('0801', { tags: [FLEET_AUTO_TAG] });
        const context = pureCtx({
            candidates: [candidate],
            idleInstances: writers(),
            dispatchAttempts: new Map([['0800', { attempt: 1 }]]),
        });
        const held = gtdStrategy.select(context);
        expect(held.decisions).toEqual([]);
        expect(held.holds).toEqual([
            {
                wbs: '0801',
                reason: 'dispatch-in-flight',
                detail: 'waiting on in-flight dispatch 0800 (attempt 1)',
            },
        ]);
        // With nothing in flight, single-writer mode dispatches an undeclared task unchanged.
        expect(gtdStrategy.select({ ...context, dispatchAttempts: new Map() }).decisions).toHaveLength(1);
    });
});

// ---------------------------------------------------------------------------
// StrategyRuntime — persistence, resume, and wiring (R1, R6)
// ---------------------------------------------------------------------------

describe('StrategyRuntime persistence (0838 R1)', () => {
    test('no persisted row → rest default; getStrategy never writes (Board-open is read-only)', async () => {
        const rig = await makeRig();
        try {
            expect(await rig.runtime.getStrategy(rig.project)).toEqual({ name: 'rest', version: 1 });
            expect(await rig.dao.get(rig.project)).toBeNull(); // the read persisted nothing
        } finally {
            await rig.cleanup();
        }
    });

    test('setStrategy returns the new version and increments even when the name is unchanged', async () => {
        const rig = await makeRig();
        try {
            expect(await rig.runtime.setStrategy(rig.project, 'gtd')).toBe(1);
            expect(await rig.runtime.setStrategy(rig.project, 'gtd')).toBe(2); // same name, still bumps
            expect(await rig.runtime.setStrategy(rig.project, 'rest')).toBe(3);
            expect(await rig.runtime.getStrategy(rig.project)).toEqual({ name: 'rest', version: 3 });
        } finally {
            await rig.cleanup();
        }
    });

    test('selectNext under an unpersisted strategy applies the rest default (starts nothing)', async () => {
        const rig = await makeRig();
        try {
            const result = await rig.runtime.selectNext(rig.project);
            expect(result.decisions).toEqual([]);
            expect(result.holds.map((h) => h.wbs)).toEqual(['0840', '0841', '0842', '0843']);
            expect(result.holds.every((h) => h.reason === 'rest-after-drain')).toBe(true);
        } finally {
            await rig.cleanup();
        }
    });
});

describe('StrategyRuntime.selectNext wiring (0838 R3)', () => {
    test('gtd dispatches only the authorized/ready/satisfied subset, carrying the live claim epoch + strategy version', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.runtime.setStrategy(rig.project, 'gtd'); // version 2
            const orch = await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            expect(orch?.ownerEpoch).toBe(1);
            rig.blocked['0841'] = '0899'; // the injected L4 gate; its blocking wbs is the hold detail
            rig.blocked['0842'] = '0800'; // never consulted — unauthorized precedes the dependency gate

            const result = await rig.runtime.selectNext(rig.project);
            // 0843 (P0) and 0840 (P1) dispatch — priority first; 0841 holds
            // unmet-dependency with the blocking wbs; 0842 holds unauthorized.
            // Each decision pins strategyVersion 2 / the live claim's epoch 1.
            expect(result.decisions.map((d) => [d.taskId, d.strategyVersion, d.ownerEpoch])).toEqual([
                ['0843', 2, 1],
                ['0840', 2, 1],
            ]);
            expect(result.holds).toEqual([
                { wbs: '0841', reason: 'unmet-dependency', detail: '0899' },
                { wbs: '0842', reason: 'unauthorized' },
            ]);
            // Priority order also owns capacity allocation: P0 gets the first instance.
            expect(result.decisions.map((d) => d.instanceId)).toEqual(['proj-coder', 'proj-reader']);
            expect(result.decisions.map((d) => d.requiresWrite)).toEqual([true, false]);
        } finally {
            await rig.cleanup();
        }
    });

    test('no live orchestrator blocks selection rather than minting epoch-zero decisions', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'write', 'proj-orch', 30_000); // orch is running work
            const result = await rig.runtime.selectNext(rig.project);
            expect(result.decisions).toEqual([]);
            expect(result.holds.every((hold) => hold.detail?.includes('bound-offline'))).toBe(true);
        } finally {
            await rig.cleanup();
        }
    });

    test('rest leaves a held write slot and its holder untouched (drain, not cancel)', async () => {
        const rig = await makeRig();
        try {
            const held = await rig.claims.claim(rig.project, 'write', 'proj-coder', 30_000);
            expect(held).not.toBeNull();
            const result = await rig.runtime.selectNext(rig.project);
            expect(result.decisions).toEqual([]);
            const after = await rig.claims.get(rig.project, 'write');
            expect(after?.holderId).toBe('proj-coder');
            expect(after?.ownerEpoch).toBe(held?.ownerEpoch);
        } finally {
            await rig.cleanup();
        }
    });
});

describe('StrategyRuntime.reconcileStrategy (0859 R1)', () => {
    test('a declared strategy that differs from the row writes once, bumps the version and emits one event', async () => {
        const rig = await makeRig({ strategy: 'rest' });
        try {
            expect(await rig.runtime.reconcileStrategy(rig.project, 'gtd')).toBe(true);
            expect(await rig.runtime.getStrategy(rig.project)).toEqual({ name: 'gtd', version: 2 }); // rest v1 → gtd v2
            const rows = await new SystemEventDao(rig.db).query({ names: ['strategy.changed'], limit: 10 });
            expect(rows).toHaveLength(1);
            expect(JSON.parse(rows[0]?.payload_json ?? '{}')).toMatchObject({ strategy: 'gtd', version: 2 });
        } finally {
            await rig.cleanup();
        }
    });

    test('a second reconcile with the same strategy is silent: no version bump, no event', async () => {
        const rig = await makeRig({ strategy: 'rest' });
        try {
            await rig.runtime.reconcileStrategy(rig.project, 'gtd');
            expect(await rig.runtime.reconcileStrategy(rig.project, 'gtd')).toBe(false);
            expect(await rig.runtime.getStrategy(rig.project)).toEqual({ name: 'gtd', version: 2 });
            const rows = await new SystemEventDao(rig.db).query({ names: ['strategy.changed'], limit: 10 });
            expect(rows).toHaveLength(1); // still the first reconcile's single row
        } finally {
            await rig.cleanup();
        }
    });

    test('the default matches an absent row without writing one (0859 R3 — a project with no declaration is untouched)', async () => {
        const rig = await makeRig();
        try {
            expect(await rig.runtime.reconcileStrategy(rig.project, DEFAULT_STRATEGY)).toBe(false);
            expect(await rig.dao.get(rig.project)).toBeNull();
            const rows = await new SystemEventDao(rig.db).query({ names: ['strategy.changed'], limit: 10 });
            expect(rows).toHaveLength(0);
        } finally {
            await rig.cleanup();
        }
    });
});

describe('StrategyRuntime.resume (0838 R6)', () => {
    test('strict order: persists the rest default when absent, restores a persisted strategy without resetting it', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            const report = await rig.runtime.resume(rig.project);
            expect(report.strategy).toBe('gtd');
            expect(report.version).toBe(1);
            const row = await rig.dao.get(rig.project);
            expect(row).toMatchObject({ strategy: 'gtd', strategyVersion: 1 }); // NOT rewritten

            const fresh = await makeRig();
            try {
                const defaultReport = await fresh.runtime.resume(fresh.project);
                expect(defaultReport.strategy).toBe('rest');
                expect(defaultReport.version).toBe(1);
                expect(await fresh.dao.get(fresh.project)).toMatchObject({ strategy: 'rest', strategyVersion: 1 });
            } finally {
                await fresh.cleanup();
            }
        } finally {
            await rig.cleanup();
        }
    });

    test('orchestrator offline (bound-offline) → reconciled: false, no dispatch input produced', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            const report = await rig.runtime.resume(rig.project);
            expect(report.orchestrator.state).toBe('bound-offline');
            expect(report.reconciled).toBe(false);
            expect(report.unresolved).toEqual([]);
            expect(report.orchestrator.reason).toBe('no-live-claim');
        } finally {
            await rig.cleanup();
        }
    });

    test('orchestrator missing (no declaration) → reconciled: false, distinct state, never a throw', async () => {
        const { project, db, runtime, cleanup } = await makeRig({ noFleet: true });
        try {
            const report = await runtime.resume(project);
            expect(report.orchestrator.state).toBe('missing');
            expect(report.reconciled).toBe(false);
            expect(db !== undefined).toBe(true);
        } finally {
            await cleanup();
        }
    });

    test('bound-online reconciles deliveries before reporting ready (unresolved surfaced, reconciled: true)', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            // One ambiguous FLEET-KEYED delivery: injected by the drain, never settled, no receipt.
            // Only the fleet's own `fleet:task:*` dispatches can hold GTD (G71 R1) — an unkeyed
            // conversational message no longer does, so this hold case must be keyed.
            const inbox = legacyInbox(rig.db);
            const keyed = await inbox.enqueueIdempotent('operator', 'proj-coder', 'do the work', 'fleet:task:0900:1');
            const messageId = keyed.id;
            await inbox.drainPending('proj-coder');
            expect(messageId).toBeTruthy();

            const report = await rig.runtime.resume(rig.project);
            expect(report.reconciled).toBe(true);
            expect(report.orchestrator.state).toBe('bound-online');
            expect(report.unresolved.map((u) => [u.messageId, u.reason])).toEqual([[messageId, 'outcome-unknown']]);
            const selected = await rig.runtime.selectNext(rig.project);
            expect(selected.decisions).toEqual([]);
            expect(selected.holds.every((hold) => hold.detail?.includes('unresolved-deliveries'))).toBe(true);
            // F3: the hold detail names the blocking message id, not just a count.
            expect(selected.holds.every((hold) => hold.detail?.includes(messageId))).toBe(true);
        } finally {
            await rig.cleanup();
        }
    });

    test('the GTD hold detail names at most 5 ambiguous ids and counts the rest', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const inbox = legacyInbox(rig.db);
            const ids: string[] = [];
            for (let n = 1; n <= 7; n++) {
                ids.push((await inbox.enqueueIdempotent('operator', 'proj-coder', 'work', `fleet:task:090${n}:1`)).id);
            }
            await inbox.drainPending('proj-coder');

            await rig.runtime.resume(rig.project);
            const selected = await rig.runtime.selectNext(rig.project);
            const detail = selected.holds[0]?.detail ?? '';
            expect(detail).toContain('7 ambiguous');
            expect(detail).toContain('+2 more');
            expect(ids.filter((id) => detail.includes(id))).toHaveLength(5);
        } finally {
            await rig.cleanup();
        }
    });

    test('F1: an unkeyed CHAT delivery is never reported as unresolved work (G71 R1 / G11 R8)', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            // An operator/conversational message accepted through the persistent stdin path: by
            // the 0831 "acceptance is delivery" contract it writes NO coordination run row, so its
            // missing receipt is the designed outcome — it must not wedge the fleet.
            const inbox = legacyInbox(rig.db);
            const messageId = await inbox.enqueue('operator', 'proj-coder', 'status?');
            await inbox.drainPending('proj-coder');

            const report = await rig.runtime.resume(rig.project);
            // G11 R8 (AC8): only `kind: 'request'` rows enter receipt reconciliation. A chat
            // message is never unresolved work, so it is not reported at all — previously it was
            // listed as `outcome-unknown`, which is the conflation ADR-143 removes.
            expect(report.unresolved).toEqual([]);
            expect(messageId).toBeTruthy();
            // …and never a hold: the task dispatches with its keyed attempt-1 row.
            const selected = await rig.runtime.selectNext(rig.project);
            expect(selected.holds.some((hold) => hold.detail?.includes('unresolved-deliveries'))).toBe(false);
            expect(selected.decisions.length).toBeGreaterThan(0);
        } finally {
            await rig.cleanup();
        }
    });

    test('a DEFINITE terminal receipt is reported but never holds dispatch (G71 1077 R3)', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const inbox = legacyInbox(rig.db);
            // G11 R8: reconciliation only reads request rows, so this seed is a keyed dispatch.
            const { id: messageId } = await inbox.enqueueIdempotent(
                'operator',
                'proj-coder',
                'do the work',
                'fleet:task:0841:1',
            );
            await inbox.drainPending('proj-coder');
            // The dispatch drained the message and closed as `run-exit-only` — the only terminal
            // outcome a strategy sink can write (agent-service never writes 'verified'), which is
            // exactly the state that used to wedge the project forever.
            const runs = new CoordinationRunDao(rig.db);
            const runId = 'run-definite-1';
            await runs.insertStart({
                specId: 'proj-coder',
                agentKind: 'pi',
                processId: null,
                runId,
                generation: 1,
                startedAt: new Date().toISOString(),
                messageIds: [messageId],
            });
            await runs.updateExit(runId, 'exited', new Date().toISOString(), '[]', {
                messageIds: [messageId],
                outcome: 'run-exit-only',
            });

            const report = await rig.runtime.resume(rig.project);
            expect(report.reconciled).toBe(true);
            // The reconciler's reporting contract is unchanged — the delivery is still LISTED…
            expect(report.unresolved.map((u) => [u.messageId, u.reason])).toEqual([[messageId, 'run-exit-only']]);
            // …but a definite receipt must not block new dispatch: the attempt cap and the
            // `--continue` resume hint own the retry (1073 R4).
            const selected = await rig.runtime.selectNext(rig.project);
            expect(selected.holds.some((hold) => hold.detail?.includes('unresolved-deliveries'))).toBe(false);
        } finally {
            await rig.cleanup();
        }
    });

    test('an unresolved delivery to an agent outside the fleet does not hold dispatch', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            // A stale terminal message to an unrelated ad-hoc agent, never settled.
            const inbox = legacyInbox(rig.db);
            await inbox.enqueue('terminal', 'demo-claude', 'hello');
            await inbox.drainPending('demo-claude');

            const report = await rig.runtime.resume(rig.project);
            expect(report.reconciled).toBe(true);
            expect(report.unresolved).toEqual([]);
            const selected = await rig.runtime.selectNext(rig.project);
            expect(selected.holds.some((hold) => hold.detail?.includes('unresolved-deliveries'))).toBe(false);
        } finally {
            await rig.cleanup();
        }
    });
});

describe('StrategyRuntime wake emits (0839 R1)', () => {
    test('setStrategy emits one strategy.changed row per call into the same db as the persisted row', async () => {
        const rig = await makeRig();
        try {
            await rig.runtime.setStrategy(rig.project, 'gtd');
            await rig.runtime.setStrategy(rig.project, 'gtd');
            const rows = await new SystemEventDao(rig.db).query({ names: ['strategy.changed'], limit: 10 });
            expect(rows).toHaveLength(2);
            const payloads = rows
                .map((r) => JSON.parse(r.payload_json ?? '{}') as Record<string, unknown>)
                .sort((a, b) => (a.version as number) - (b.version as number)); // same-ms rows tie-break unstably
            expect(payloads[1]).toMatchObject({ projectPath: rig.project, strategy: 'gtd', version: 2 });
            expect(payloads.every((p) => p.strategy === 'gtd')).toBe(true);
            expect(rows.every((r) => r.actor === 'strategy-runtime')).toBe(true);
        } finally {
            await rig.cleanup();
        }
    });

    test('read-only strategy access emits nothing (idle reads are not wake facts)', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.runtime.getStrategy(rig.project);
            await rig.runtime.selectNext(rig.project);
            const rows = await new SystemEventDao(rig.db).query({ names: ['strategy.changed'], limit: 10 });
            expect(rows).toHaveLength(0);
        } finally {
            await rig.cleanup();
        }
    });
});

describe('managed GTD dispatch and reconciliation (G62)', () => {
    test('R1: tick enqueues one keyed dispatch per idle writer, claims the write slot, and never runs member work in-process', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            // Both P0 tasks go out: the write-capable coder takes the single write slot,
            // the proven read-only reader needs none (0837 R5).
            expect(ticked.dispatched.map((d) => d.taskId)).toEqual(['0841', '0843']);
            // G11 R9: the dispatch carries its task id in the column — the strategy no longer
            // encodes-and-parses the request key to recover it.
            expect(rig.enqueued).toEqual([
                {
                    member: 'proj-coder',
                    fromId: 'proj-orch',
                    body: '/sp:dev-run 0841 --auto',
                    requestKey: 'fleet:task:0841:1',
                    taskId: '0841',
                },
                {
                    member: 'proj-reader',
                    fromId: 'proj-orch',
                    body: '/sp:dev-run 0843 --auto',
                    requestKey: 'fleet:task:0843:1',
                    taskId: '0843',
                },
            ]);
            expect((await rig.claims.get(rig.project, 'write'))?.holderId).toBe('proj-coder');
            rig.runtime.stop();
        } finally {
            await rig.cleanup();
        }
    });

    test('1701 AC4: a member whose stored report is blocked is held by the runtime', async () => {
        const rig = await makeRig({ strategy: 'gtd', diskDb: true });
        try {
            const cli = join(import.meta.dir, '../../../../apps/cli/src/index.ts');
            const report = Bun.spawnSync(
                [process.execPath, cli, 'agent', 'report', '--state', 'blocked', '--seq', '1'],
                {
                    cwd: rig.project,
                    env: {
                        ...getEnvVars(),
                        SPUR_SPEC_ID: 'proj-coder',
                        DATABASE_URL: join(rig.project, '.spur', 'spur.db'),
                    },
                },
            );
            expect(report.exitCode, report.stderr.toString()).toBe(0);
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched.map((d) => d.instanceId)).not.toContain('proj-coder');
            expect(ticked.holds.some((hold) => hold.reason === 'member-blocked')).toBe(true);
        } finally {
            rig.runtime.stop();
            await rig.db.close();
            await rig.cleanup();
        }
    });

    test('G71 R1: a wip task is dispatched with --continue', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const target = rig.candidates.find((candidate) => candidate.wbs === '0841');
            if (target !== undefined) target.status = 'wip';
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            // 0841 is the first P0 candidate by wbs; 0843 follows on the second idle member.
            expect(ticked.dispatched.map((d) => d.taskId)).toContain('0841');
            expect(rig.enqueued[0]?.body).toBe('/sp:dev-run 0841 --auto --continue');
            const inbox = new InboxService({ getDb: async () => rig.db });
            const row = (await inbox.list('proj-coder', 'in')).messages.find(
                (message) => message.requestKey === 'fleet:task:0841:1',
            );
            expect(JSON.parse(row?.op ?? 'null')).toMatchObject({
                type: 'task',
                id: '0841',
                action: 'run',
                payload: { flags: { continue: true } },
            });
            rig.runtime.stop();
        } finally {
            await rig.cleanup();
        }
    });

    test.each([
        ['no reviewer is configured', []],
        ['the only reviewer shares the coder executor', [{ id: 'rev', role: 'reviewer', executor: 'writer' }]],
    ] as const)('1586 R2: a P0/P1 task holds when %s', async (_reason, reviewers) => {
        const rig = await makeRig({
            strategy: 'gtd',
            fleet: {
                maxWriters: 2,
                members: [
                    { id: 'orch', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', executor: 'writer' },
                    ...reviewers,
                ],
            },
        });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched).toEqual([]);
            expect(ticked.holds.some((entry) => entry.reason === 'reviewer-unavailable')).toBe(true);
            // Nothing claimed, nothing enqueued: the hold happens BEFORE the lane and the slot.
            expect(rig.enqueued).toEqual([]);
            expect(await rig.claims.listBySlot('write')).toEqual([]);
        } finally {
            rig.runtime.stop();
            await rig.cleanup();
        }
    });

    test('1586 R2: a fresh, distinct-profile reviewer lets the P0/P1 dispatch proceed', async () => {
        const rig = await makeRig({
            strategy: 'gtd',
            fleet: {
                maxWriters: 2,
                members: [
                    { id: 'orch', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', executor: 'writer' },
                    { id: 'rev', role: 'reviewer', executor: 'readonly' },
                ],
            },
        });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched.map((entry) => entry.taskId)).toContain('0841');
            expect(ticked.holds.some((entry) => entry.reason === 'reviewer-unavailable')).toBe(false);
            const inbox = new InboxService({ getDb: async () => rig.db });
            const { messages } = await inbox.list('proj-coder', 'in');
            expect(JSON.parse(messages[0]?.op ?? 'null')).toMatchObject({
                type: 'task',
                action: 'run',
                payload: { vars: { deferFeatureSync: 'true' } },
            });
        } finally {
            rig.runtime.stop();
            await rig.cleanup();
        }
    });

    test('1583 R1: a tick dispatches a typed task.run op whose body is the legacy string', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            const inbox = new InboxService({ getDb: async () => rig.db });
            const { messages } = await inbox.list('proj-coder', 'in');
            const row = messages.find((message) => message.requestKey === 'fleet:task:0841:1');
            if (row === undefined) throw new Error('expected the first keyed dispatch');
            // The typed op is the work; the body is the same string the member used to receive.
            expect(JSON.parse(row.op ?? 'null')).toEqual({
                schema: 'spur.op/v1',
                type: 'task',
                id: '0841',
                action: 'run',
            });
            expect(row.body).toBe('/sp:dev-run 0841 --auto');
        } finally {
            rig.runtime.stop();
            await rig.cleanup();
        }
    });

    test('G71 R1: a todo task whose prior keyed attempt failed is retried with --continue', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const runs = new CoordinationRunDao(rig.db);
            const inbox = legacyInbox(rig.db);
            const { id } = await inbox.enqueueIdempotent('proj-orch', 'proj-coder', 'attempt 1', 'fleet:task:0841:1');
            await runs.insertStart({
                specId: 'proj-coder',
                agentKind: 'pi',
                processId: null,
                runId: 'prior-failed',
                generation: 1,
                startedAt: new Date().toISOString(),
                messageIds: [id],
                taskId: '0841',
            });
            await runs.updateExit('prior-failed', 'errored', new Date().toISOString(), '[]', {
                messageIds: [id],
                taskId: '0841',
                outcome: 'errored',
            });
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched.map((d) => d.taskId)).toContain('0841');
            expect(rig.enqueued[0]?.requestKey).toBe('fleet:task:0841:2');
            expect(rig.enqueued[0]?.body).toBe('/sp:dev-run 0841 --auto --continue');
            rig.runtime.stop();
        } finally {
            await rig.cleanup();
        }
    });

    test('R1: a stale owner epoch fences the whole tick — nothing is claimed or enqueued', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 99, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched).toEqual([]);
            expect(rig.enqueued).toEqual([]);
            expect(await rig.claims.get(rig.project, 'write')).toBeNull();
        } finally {
            await rig.cleanup();
        }
    });

    test('R1: an in-flight keyed dispatch blocks every new dispatch until a definite receipt lands', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            const second = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(second.dispatched).toEqual([]);
            expect(rig.enqueued).toHaveLength(2);
            // Each in-flight task names its OWN open attempt; nothing new goes out.
            expect(second.holds).toContainEqual({
                wbs: '0841',
                reason: 'dispatch-in-flight',
                detail: 'attempt 1 has no terminal receipt yet',
            });
            expect(second.holds).toContainEqual({
                wbs: '0843',
                reason: 'dispatch-in-flight',
                detail: 'attempt 1 has no terminal receipt yet',
            });
            rig.runtime.stop();
        } finally {
            await rig.cleanup();
        }
    });

    test('R2: an outcome-unknown wait is not re-dispatched — absence of a receipt is not a failure', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const runs = new CoordinationRunDao(rig.db);
            const inbox = legacyInbox(rig.db);
            const { id } = await inbox.enqueueIdempotent('proj-orch', 'proj-coder', 'attempt 1', 'fleet:task:0841:1');
            await runs.insertStart({
                specId: 'proj-coder',
                agentKind: 'pi',
                processId: null,
                runId: 'still-running',
                generation: 1,
                startedAt: new Date().toISOString(),
                messageIds: [id],
                taskId: '0841',
            });
            const selected = await rig.runtime.selectNext(rig.project);
            expect(selected.decisions.some((d) => d.taskId === '0841')).toBe(false);
            expect(selected.holds).toContainEqual({
                wbs: '0841',
                reason: 'dispatch-in-flight',
                detail: 'attempt 1 has no terminal receipt yet',
            });
        } finally {
            await rig.cleanup();
        }
    });

    test('R1: a failed receipt retries under the attempt cap; a completed attempt is not a candidate', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const runs = new CoordinationRunDao(rig.db);
            const inbox = legacyInbox(rig.db);
            const settle = async (wbs: string, n: number, status: 'exited' | 'errored') => {
                const { id } = await inbox.enqueueIdempotent(
                    'proj-orch',
                    'proj-coder',
                    `attempt ${n}`,
                    `fleet:task:${wbs}:${n}`,
                );
                await runs.insertStart({
                    specId: 'proj-coder',
                    agentKind: 'pi',
                    processId: null,
                    runId: `${wbs}-try-${n}`,
                    generation: n,
                    startedAt: new Date().toISOString(),
                    messageIds: [id],
                    taskId: wbs,
                });
                await runs.updateExit(`${wbs}-try-${n}`, status, new Date().toISOString(), '[]', {
                    messageIds: [id],
                    taskId: wbs,
                    outcome: status === 'exited' ? 'run-exit-only' : 'errored',
                });
            };
            await settle('0841', 1, 'errored');
            const retry = await rig.runtime.selectNext(rig.project);
            expect(retry.decisions.some((d) => d.taskId === '0841')).toBe(true);
            expect(retry.holds.some((h) => h.wbs === '0841' && h.reason === 'dispatch-in-flight')).toBe(false);

            await settle('0841', 2, 'errored');
            await settle('0841', 3, 'errored');
            const capped = await rig.runtime.selectNext(rig.project);
            expect(capped.decisions.some((d) => d.taskId === '0841')).toBe(false);
            expect(capped.holds).toContainEqual({ wbs: '0841', reason: 'not-ready' });

            await settle('0843', 1, 'exited');
            const completed = await rig.runtime.selectNext(rig.project);
            expect(completed.decisions.some((d) => d.taskId === '0843')).toBe(false);
            expect(completed.holds).toContainEqual({ wbs: '0843', reason: 'not-ready' });
        } finally {
            await rig.cleanup();
        }
    });

    test('GTD excludes tasks with live external corpus claims', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30000);
            const now = Date.now();
            await new TaskClaimDao(rig.db).put({
                projectPath: normalizeProjectPath(rig.project),
                wbs: '0841',
                ownerCallerId: 'worker',
                attemptToken: 'fence',
                generation: 1,
                state: 'active',
                priorStatus: 'todo',
                expiresAt: now + 60000,
                createdAt: now,
                updatedAt: now,
            });
            const result = await rig.runtime.selectNext(rig.project);
            expect(result.decisions.some((decision) => decision.taskId === '0841')).toBe(false);
            expect(result.holds).toContainEqual({ wbs: '0841', reason: 'not-ready' });
        } finally {
            await rig.cleanup();
        }
    });

    test('running members consume instance capacity and a definite receipt frees the slot', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            const runs = new CoordinationRunDao(rig.db);
            await runs.insertStart({
                specId: 'proj-reader',
                agentKind: 'claude-code',
                processId: null,
                runId: 'reader-running',
                generation: 1,
                startedAt: new Date().toISOString(),
                taskId: '0843',
            });
            const result = await rig.runtime.selectNext(rig.project);
            expect(result.decisions.map((d) => d.instanceId)).toEqual(['proj-coder']);
            expect(result.decisions.map((d) => d.taskId)).toEqual(['0841']);
        } finally {
            await rig.cleanup();
        }
    });

    test('R1/R4: observe releases the write slot once the receipt settles, and retry is freshness only', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        try {
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 30_000);
            await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            // Still pending: the slot stays claimed so nothing else can start.
            expect(await rig.runtime.observe(rig.project, { ownerEpoch: 1 })).toEqual({ released: [] });
            expect((await rig.claims.get(rig.project, 'write'))?.holderId).toBe('proj-coder');

            // The member's run lands an errored receipt for the dispatched message.
            const inbox = legacyInbox(rig.db);
            const [row] = (await inbox.inbox('proj-coder')).messages;
            expect(row).toBeDefined();
            const runs = new CoordinationRunDao(rig.db);
            await runs.insertStart({
                specId: 'proj-coder',
                agentKind: 'pi',
                processId: null,
                runId: 'failed-once',
                generation: 1,
                startedAt: new Date().toISOString(),
                messageIds: [row?.id ?? ''],
                taskId: '0841',
            });
            await runs.updateExit('failed-once', 'errored', new Date().toISOString(), '[]', {
                messageIds: [row?.id ?? ''],
                taskId: '0841',
                outcome: 'errored',
            });

            expect(await rig.runtime.observe(rig.project, { ownerEpoch: 1 })).toEqual({ released: ['proj-coder'] });
            expect(await rig.claims.get(rig.project, 'write')).toBeNull();
            rig.runtime.stop();
        } finally {
            await rig.cleanup();
        }
    });

    test('R1: the standby heartbeat keeps the slot alive until the member claims it', async () => {
        const rig = await makeRig({ strategy: 'gtd' });
        vi.useFakeTimers();
        const clock = spyOn(Date, 'now');
        try {
            const start = Date.now();
            await rig.claims.claim(rig.project, 'orchestrator', 'proj-orch', 120_000);
            const ticked = await rig.runtime.tick(rig.project, { ownerEpoch: 1, orchestratorId: 'proj-orch' });
            expect(ticked.dispatched.map((d) => d.taskId)).toEqual(['0841', '0843']);
            const original = await rig.claims.get(rig.project, 'write');
            for (let i = 0; i < 4; i++) {
                clock.mockReturnValue(start + (i + 1) * 10_000);
                vi.advanceTimersByTime(10_000);
                // Drain the async DAO heartbeat work scheduled by the interval.
                for (let j = 0; j < 20; j++) await Promise.resolve();
            }
            const renewed = await rig.claims.get(rig.project, 'write');
            expect(renewed?.expiresAt).toBeGreaterThan(original?.expiresAt ?? 0);
            expect(renewed?.expiresAt).toBeGreaterThan(Date.now());
            expect(await rig.claims.claim(rig.project, 'write', 'competing-writer', 30_000)).toBeNull();
            rig.runtime.stop();
        } finally {
            clock.mockRestore();
            vi.useRealTimers();
            await rig.cleanup();
        }
    });
});
