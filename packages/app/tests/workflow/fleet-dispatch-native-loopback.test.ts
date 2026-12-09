import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type SpurConfig, spurConfigSchema } from '@gobing-ai/spur-config';
import { InboxDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    A2aHttpClient,
    A2aMemberTransport,
    A2aTaskService,
    FleetService,
    normalizeProjectPath,
    ProjectRegistry,
} from '../../src/index';
import { dispatchToFleet, type FleetDispatchResult } from '../../src/workflow/fleet-dispatch';
import { createMigratedDb } from '../helpers';

type RemoteMode = 'completed' | 'quota' | 'contract' | 'input' | 'working';

interface Remote {
    url: string;
    sends: number;
    gets: number;
    stop(): void;
}

function remote(mode: RemoteMode): Remote {
    let sends = 0;
    let gets = 0;
    const tasks = new Map<string, string>();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === '/.well-known/agent-card.json') {
                return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }] });
            }
            if (path === '/message:send') {
                sends += 1;
                const id = `remote-task-${sends}`;
                tasks.set(id, mode);
                return Response.json({ task: { id, contextId: `context-${id}` } });
            }
            const match = /^\/tasks\/([^/]+)$/.exec(path);
            if (match !== null) {
                gets += 1;
                const taskMode = tasks.get(decodeURIComponent(match[1] ?? '')) ?? mode;
                if (taskMode === 'working') {
                    return Response.json({
                        id: match[1],
                        contextId: `context-${match[1]}`,
                        status: { state: 'TASK_STATE_WORKING' },
                    });
                }
                if (taskMode === 'input') {
                    return Response.json({
                        id: match[1],
                        contextId: `context-${match[1]}`,
                        status: {
                            state: 'TASK_STATE_INPUT_REQUIRED',
                            message: { parts: [{ text: 'which branch?' }] },
                        },
                    });
                }
                if (taskMode === 'quota') {
                    return Response.json({
                        id: match[1],
                        contextId: `context-${match[1]}`,
                        status: {
                            state: 'TASK_STATE_FAILED',
                            message: { parts: [{ text: 'quota exhausted' }] },
                        },
                    });
                }
                if (taskMode === 'contract') {
                    return Response.json({
                        id: match[1],
                        contextId: `context-${match[1]}`,
                        status: {
                            state: 'TASK_STATE_FAILED',
                            message: { parts: [{ text: 'contract-violation: unsupported request' }] },
                        },
                    });
                }
                return Response.json({
                    id: match[1],
                    contextId: `context-${match[1]}`,
                    status: { state: 'TASK_STATE_COMPLETED' },
                    artifacts: [{ parts: [{ text: 'done' }] }],
                });
            }
            return new Response('not found', { status: 404 });
        },
    });
    return {
        url: `http://127.0.0.1:${server.port}`,
        get sends() {
            return sends;
        },
        get gets() {
            return gets;
        },
        stop: () => server.stop(true),
    };
}

function config(first: string, second?: string): SpurConfig {
    return spurConfigSchema.parse({
        agent: {
            fleet: {
                enabled: true,
                strategy: 'gtd',
                members: [
                    { id: 'first', role: 'coder', a2a: first },
                    ...(second === undefined ? [] : [{ id: 'second', role: 'coder', a2a: second }]),
                ],
            },
        },
    });
}

interface Harness {
    root: string;
    db: Awaited<ReturnType<typeof createMigratedDb>>;
    fleet: FleetService;
    tasks: A2aTaskService;
    transport: A2aMemberTransport;
    cleanup(): Promise<void>;
}

type DispatchHarness = Pick<Harness, 'root' | 'db' | 'fleet' | 'tasks' | 'transport'>;

async function harness(first: string, second?: string): Promise<Harness> {
    const parent = await mkdtemp(join(tmpdir(), 'spur-native-fleet-'));
    const root = join(parent, 'project');
    await mkdir(join(root, '.spur', 'run'), { recursive: true });
    const db = await createMigratedDb();
    const fs = createNodeFileSystem(root);
    const project = normalizeProjectPath(root);
    const fleet = new FleetService({
        cwd: project,
        fs,
        spurConfig: config(first, second),
        registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
        openDb: async () => db,
    });
    const tasks = new A2aTaskService({
        getDb: async () => db,
        fs,
        runDir: join(project, '.spur', 'run'),
        cwd: project,
    });
    const transport = new A2aMemberTransport({
        cwd: project,
        getDb: async () => db,
        fs,
        env: {},
        client: new A2aHttpClient({ env: {} }),
        pollIntervalMs: 1,
        sleep: async () => undefined,
        members: async () => (await fleet.resolve(project)).members,
    });
    const cleanup = async () => await rm(parent, { recursive: true, force: true });
    return { root, db, fleet, tasks, transport, cleanup };
}

function input(
    root: string,
    runId = 'native-run',
): {
    role: string;
    prompt: string;
    projectPath: string;
    runId: string;
    state: string;
    timeoutMs?: number;
} {
    return {
        role: 'coder',
        prompt: 'read-only native loopback proof',
        projectPath: root,
        runId,
        state: 'implement',
    };
}

function deps(h: DispatchHarness) {
    return {
        fleet: h.fleet,
        tasks: {
            send: h.tasks.send.bind(h.tasks),
            awaitOutcome: h.tasks.awaitOutcome.bind(h.tasks),
        },
        a2a: h.transport,
        now: () => Date.now(),
    };
}

function restartDeps(h: DispatchHarness, first: string, second: string): DispatchHarness {
    const fs = createNodeFileSystem(h.root);
    const fleet = new FleetService({
        cwd: h.root,
        fs,
        spurConfig: config(first, second),
        registry: new ProjectRegistry(join(h.root, '.spur', 'registry.json')),
        openDb: async () => h.db,
    });
    const tasks = new A2aTaskService({
        getDb: async () => h.db,
        fs,
        runDir: join(h.root, '.spur', 'run'),
        cwd: h.root,
    });
    const transport = new A2aMemberTransport({
        cwd: h.root,
        getDb: async () => h.db,
        fs,
        env: {},
        client: new A2aHttpClient({ env: {} }),
        pollIntervalMs: 1,
        sleep: async () => undefined,
        members: async () => (await fleet.resolve(h.root)).members,
    });
    return { ...h, fleet, tasks, transport };
}

const remotes: Remote[] = [];
const harnesses: Harness[] = [];

afterEach(async () => {
    for (const harness of harnesses.splice(0)) await harness.cleanup();
    for (const peer of remotes.splice(0)) peer.stop();
});

describe('1555 AC15 native A2A loopback dispatch', () => {
    test('fails over quota only, persists the selected member, and replays without a second send', async () => {
        const first = remote('quota');
        const second = remote('completed');
        remotes.push(first, second);
        const h = await harness(first.url, second.url);
        harnesses.push(h);
        const firstResult = await dispatchToFleet(input(h.root), deps(h));
        expect(firstResult).toMatchObject({ status: 'completed' });
        expect(first.sends).toBe(1);
        expect(second.sends).toBe(1);
        const resolved = await h.fleet.resolve(h.root);
        const selected = resolved.members.find((member) => member.localId === 'second');
        if (selected === undefined) throw new Error('second member did not resolve');
        const routing = JSON.parse(
            await createNodeFileSystem(h.root).readFile(
                join(h.root, '.spur', 'run', 'native-run', 'prompts', 'routing.json'),
            ),
        ) as Record<string, unknown>;
        expect(routing).toMatchObject({
            memberId: selected.instanceId,
            requestKey: `native-run/implement/failover/${selected.instanceId}`,
        });
        expect(await new InboxDao(h.db).findByRequestKey(String(routing.requestKey))).not.toBeNull();

        // Rebuild every service over the same durable DB/run directory: this is a restart, not
        // merely a second call on the original in-memory objects.
        const replay = await dispatchToFleet(input(h.root), deps(restartDeps(h, first.url, second.url)));
        expect(replay).toMatchObject({ status: 'completed', memberId: selected.instanceId });
        expect(first.sends).toBe(1);
        expect(second.sends).toBe(1);
    });

    test.each([
        ['input', 'input-required'],
        ['contract', 'failed'],
        ['working', 'outcome-unknown'],
    ] as const)('does not replay a %s outcome to another member', async (mode, expected) => {
        const first = remote(mode);
        const second = remote('completed');
        remotes.push(first, second);
        const h = await harness(first.url, second.url);
        harnesses.push(h);
        const result = await dispatchToFleet(
            { ...input(h.root, `native-${mode}`), ...(mode === 'working' ? { timeoutMs: 25 } : {}) },
            deps(h),
        );
        expect(result.status).toBe(expected as FleetDispatchResult['status']);
        expect(first.sends).toBe(1);
        expect(second.sends).toBe(0);
    });
});
