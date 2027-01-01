/**
 * 1765 heavy E2E: resource-blocked fleet verification defers with zero deliveries and resumes one
 * unchanged stage when capacity returns.
 *
 * Real project DB + real delayed queue + real `handleResourcePreflightWake` + the real
 * `AgentRunActionRunner` fleet admission path with a counted member and a scripted host-pressure
 * probe. Each leg records its slice in `.spur/run/e2e/resource-preflight-receipt.json` with a
 * `synthetic: true` marker so this evidence can never be read as measured pilot qualification.
 */
import { afterAll, expect, spyOn, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    cancelResourcePreflight,
    handleResourcePreflightWake,
    RESOURCE_PREFLIGHT_WAKE_JOB,
    type ResourcePreflightWakePayload,
    readResourcePreflightRecord,
    WorkflowAppService,
    type WorkflowAppServiceContext,
} from '@gobing-ai/spur-app';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { createJobQueue, createMigratedDb, createQueueConsumer, RunDao } from '@gobing-ai/spur-domain';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import type { AgentRunTracedResult, AgentService } from '../../../../../packages/app/src/services/agent-service';
import type { FleetService, ResolvedFleetMember } from '../../../../../packages/app/src/services/fleet-service';
import { AgentRunActionRunner } from '../../../../../packages/app/src/workflow/actions/agent-run';
import type { FleetDispatchDeps } from '../../../../../packages/app/src/workflow/fleet-dispatch';
import { accepted, completed as completedTask } from '../../../../../packages/app/tests/support/a2a-fakes';

import { runCli } from '../../helpers';

const repoRoot = join(import.meta.dir, '..', '..', '..', '..', '..');
const receiptDir = join(repoRoot, '.spur', 'run', 'e2e');
const receiptPath = join(receiptDir, 'resource-preflight-receipt.json');
const tempDirs: string[] = [];

afterAll(async () => {
    for (const dir of tempDirs) await rm(dir, { recursive: true, force: true });
});

/** Scripted host-pressure probe: yields the scripted readings in order. */
class ScriptedProbe implements ProcessExecutor {
    readonly calls: string[][] = [];
    constructor(private readonly readings: string[]) {}
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
        const next = this.readings.length > 1 ? (this.readings.shift() as string) : (this.readings[0] ?? '1');
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: 0,
            stdout: `${next}\n`,
            stderr: '',
            durationMs: 1,
        };
    }
    runStreaming(): PipeProcess {
        throw new Error('runStreaming is unused');
    }
}

function localMember(): ResolvedFleetMember {
    return {
        instanceId: 'proj-verifier',
        localId: 'verifier',
        role: 'coder',
        executor: 'claude',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
    };
}

/** Counting fleet member: every accepted dispatch increments `deliveries`. */
function countingFleet(workdir: string, deliveries: { count: number }): FleetDispatchDeps {
    const completed = completedTask('msg-local-1', { runId: 'run-local-1' });
    return {
        fleet: {
            load: async () => ({ enabled: true, strategy: 'rest', members: [] }) as unknown as AgentFleet,
            resolve: async () => ({ projectPath: workdir, enabled: true, members: [localMember()], missing: [] }),
        } as unknown as FleetService,
        tasks: {
            send: async () => {
                deliveries.count += 1;
                return accepted('msg-local-1');
            },
            get: async () => null,
            awaitOutcome: async () => {
                // The member settles the stage result so the addressed stage completes.
                const runRoot = join(workdir, '.spur', 'run');
                for (const entry of await readdir(runRoot, { withFileTypes: true }).catch(() => [])) {
                    if (!entry.isDirectory()) continue;
                    const prompts = join(runRoot, entry.name, 'prompts');
                    for (const file of await readdir(prompts).catch(() => [] as string[])) {
                        if (file.endsWith('.execution.json')) {
                            await writeFile(
                                join(prompts, file.replace('.execution.json', '.result.json')),
                                JSON.stringify({ ok: true, data: { answer: 'verified' } }),
                            );
                        }
                    }
                }
                return completed;
            },
        },
        now: () => Date.now(),
        dispatchCalls: [],
    } as unknown as FleetDispatchDeps;
}

/** A disposable committed project directory. */
async function tempProject(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'resource-preflight-heavy-'));
    tempDirs.push(dir);
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    await mkdir(join(dir, '.spur'), { recursive: true });
    await writeFile(join(dir, '.gitignore'), '.spur/\n');
    await writeFile(join(dir, 'target.txt'), 'payload\n');
    git(['add', 'target.txt', '.gitignore']);
    git(['commit', '-qm', 'init']);
    return dir;
}

async function appendReceipt(leg: string, body: Record<string, unknown>): Promise<void> {
    await mkdir(receiptDir, { recursive: true });
    const prior = await readFile(receiptPath, 'utf8').then(
        (text) => JSON.parse(text) as Record<string, unknown>,
        () => ({}),
    );
    const git = (args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
    const next = {
        ...prior,
        synthetic: true,
        revision: {
            head: git(['rev-parse', 'HEAD']),
            tree: git(['rev-parse', 'HEAD^{tree}']),
            branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
        },
        engine: '0.9.14',
        recordedAt: new Date().toISOString(),
        [leg]: body,
    };
    await writeFile(receiptPath, `${JSON.stringify(next, null, 4)}\n`);
}

const policy = {
    probe: 'darwin-memory-pressure',
    maxLevel: 1,
    initialDelayMs: 20,
    maxDelayMs: 40,
    deadlineMs: 5_000,
    maxProbes: 8,
};

/** One admission attempt for the single persisted run, exactly as the workflow engine would re-enter it. */
async function attempt(
    runner: AgentRunActionRunner,
    args: { db: Awaited<ReturnType<typeof createMigratedDb>>; runId: string; cwd: string; policyOverride?: unknown },
) {
    return runner.execute(
        {
            role: 'coder',
            agent: 'proj-verifier',
            input: 'verify the change',
            routeStage: 'verify',
            ...(args.policyOverride === undefined ? {} : { resourcePreflight: args.policyOverride }),
        },
        {
            runId: args.runId,
            stateOrNodeId: 'verify',
            workdir: args.cwd,
            vars: { executor: 'fleet', __definitionDigest: 'sha256:heavy' },
            env: {},
        } satisfies ActionRunContext,
    );
}

test('1765 AC1/AC2: a blocked stage delivers nothing, resumes one unchanged stage, and recovers', async () => {
    const cwd = await tempProject();
    const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
    const run = await new RunDao(db).open({ status: 'paused' });
    const deliveries = { count: 0 };
    const deps = countingFleet(cwd, deliveries);
    const probe = new ScriptedProbe(['2', '2', '1']);
    const subprocess = { count: 0 };
    const svc = {
        runTraced: async () => {
            subprocess.count += 1;
            return {
                exitCode: 0,
                stdout: '',
                invocation: { agent: 'claude', argv: [], cwd },
            } as unknown as AgentRunTracedResult;
        },
    } as unknown as AgentService;
    const makeRunner = () =>
        new AgentRunActionRunner(svc, undefined, undefined, {}, deps, async () => db, {
            processExecutor: probe,
            platform: 'darwin',
        });

    // Observation 1 at 0s: pressure 2 → pause, zero deliveries, zero fallbacks.
    const first = await attempt(makeRunner(), { db, runId: run.id, cwd, policyOverride: policy });
    expect(first.ok).toBe(true);
    expect(first.pause).toBe(true);
    expect(first.data).toMatchObject({ reason: 'resource-preflight', resourcePreflight: { status: 'waiting' } });
    expect(deliveries.count).toBe(0);
    expect(subprocess.count).toBe(0);
    const queued = await createJobQueue<ResourcePreflightWakePayload>(db);
    expect((await queued.stats()).pending).toBe(1);

    // The queue consumer plays serve.ts: a wake hands generation+owner to the resume service, which
    // re-enters the same stage (a fresh runner instance models a process restart after observation 2).
    const misses: string[] = [];
    const resume = async (runId: string) => {
        const result = await attempt(makeRunner(), { db, runId, cwd, policyOverride: policy });
        if (result.pause !== true && result.ok !== true) misses.push(String(result.error));
        return result;
    };
    const consumer = await createQueueConsumer(db);
    consumer.register(RESOURCE_PREFLIGHT_WAKE_JOB, async (job) => {
        const payload = job.payload as ResourcePreflightWakePayload;
        await handleResourcePreflightWake(
            {
                getDb: async () => db,
                resume: async (id, expected) => {
                    const row = await new RunDao(db).findById(id);
                    const record = readResourcePreflightRecord(JSON.parse(row?.metadataJson ?? '{}'));
                    expect(record).toMatchObject({ generation: expected.generation });
                    await resume(id);
                },
            },
            payload,
        );
    });

    // Observation 2 at ~5s (delayed wake): still pressure 2 → still waiting, still zero deliveries.
    await Bun.sleep(60);
    await consumer.processOnce();
    const afterTwo = readResourcePreflightRecord(
        JSON.parse((await new RunDao(db).findById(run.id))?.metadataJson ?? '{}'),
    );
    expect(afterTwo?.status).toBe('waiting');
    expect(afterTwo?.probes).toBe(2);
    expect(afterTwo?.generation).toBe(1);
    expect(deliveries.count).toBe(0);

    // Observation 3 at ~15s: level 1 → admitted, exactly one logical delivery.
    await Bun.sleep(80);
    await consumer.processOnce();
    const admitted = readResourcePreflightRecord(
        JSON.parse((await new RunDao(db).findById(run.id))?.metadataJson ?? '{}'),
    );
    expect(admitted?.status).toBe('admitted');
    expect(admitted?.probes).toBe(3);
    expect(admitted?.generation).toBe(1);
    expect(deliveries.count).toBe(1);
    expect(subprocess.count).toBe(0);
    expect(probe.calls.every((call) => call[0] === '/usr/sbin/sysctl')).toBe(true);
    expect(misses).toEqual([]);
    await appendReceipt('recovery', {
        decisions: admitted?.observations,
        deliveries: deliveries.count,
        fallbacks: subprocess.count,
        generation: admitted?.generation,
        probeCalls: probe.calls.length,
    });
    db.close?.();
});

test('1765 AC3/AC4: probe cap exhausts, cancel invalidates wakes, and removing the policy restores dispatch', async () => {
    const cwd = await tempProject();
    const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
    const run = await new RunDao(db).open({ status: 'paused' });
    const deliveries = { count: 0 };
    const deps = countingFleet(cwd, deliveries);
    const svc = {
        runTraced: async () =>
            ({
                exitCode: 0,
                stdout: '',
                invocation: { agent: 'claude', argv: [], cwd },
            }) as unknown as AgentRunTracedResult,
    } as unknown as AgentService;
    const capped = { ...policy, initialDelayMs: 10, maxDelayMs: 10, maxProbes: 2 };
    const exhausted = await attempt(
        new AgentRunActionRunner(svc, undefined, undefined, {}, deps, async () => db, {
            processExecutor: new ScriptedProbe(['2', '2']),
            platform: 'darwin',
        }),
        { db, runId: run.id, cwd, policyOverride: capped },
    );
    expect(exhausted.ok).toBe(true);
    expect(exhausted.pause).toBe(true);
    await Bun.sleep(30);
    const second = await attempt(
        new AgentRunActionRunner(svc, undefined, undefined, {}, deps, async () => db, {
            processExecutor: new ScriptedProbe(['2', '2']),
            platform: 'darwin',
        }),
        { db, runId: run.id, cwd, policyOverride: capped },
    );
    expect(second.ok).toBe(false);
    expect(second.error).toContain('exhausted');
    expect(deliveries.count).toBe(0);

    // Cancellation wins over a pending wake: the record is cancelled and the queued wake is a no-op.
    const cancelRun = await new RunDao(db).open({ status: 'paused' });
    await attempt(
        new AgentRunActionRunner(svc, undefined, undefined, {}, deps, async () => db, {
            processExecutor: new ScriptedProbe(['2']),
            platform: 'darwin',
        }),
        { db, runId: cancelRun.id, cwd, policyOverride: policy },
    );
    expect(await cancelResourcePreflight(db, cancelRun.id)).toBe(true);
    const wake = await handleResourcePreflightWake(
        { getDb: async () => db, resume: async () => undefined },
        { runId: cancelRun.id, state: 'verify', generation: 1, owner: null, probeIndex: 1 },
    );
    expect(wake.outcome).toBe('ignored');
    expect(deliveries.count).toBe(0);

    // Removing the policy restores ordinary dispatch without calling the probe.
    const probe = new ScriptedProbe(['4']);
    const plainRun = await new RunDao(db).open({ status: 'paused' });
    const result = await attempt(
        new AgentRunActionRunner(svc, undefined, undefined, {}, deps, async () => db, {
            processExecutor: probe,
            platform: 'darwin',
        }),
        { db, runId: plainRun.id, cwd },
    );
    expect(result.ok).toBe(true);
    expect(probe.calls).toEqual([]);
    expect(deliveries.count).toBe(1);
    await appendReceipt('recovery-control', {
        exhaustedWithoutDelivery: true,
        cancelledWakeIgnored: true,
        policyRemovedDeliveries: deliveries.count,
        verifyExitParity: 'apps/cli/tests/commands/feature/verify.test.ts',
    });
    db.close?.();
});

test('1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate', async () => {
    const cwd = await tempProject();
    const file = join(cwd, '.spur', 'pilot.yaml');
    await writeFile(
        file,
        `name: isolated-pilot
kind: state-machine
initialState: routine
states:
  - id: routine
    onEnter:
      - kind: shell
        options:
          command: echo routine >> .spur/effects
  - id: verify
    resumeRerun: true
    onEnter:
      - kind: agent.run
        options:
          role: coder
          agent: proj-verifier
          routeStage: verify
          input: verify the change
          resourcePreflight: ${JSON.stringify({ probe: policy.probe, maxLevel: 1 })}
  - id: approve
    pause: true
    onEnter:
      - kind: hitl.confirm
        options: {prompt: "Approve?"}
  - id: done
transitions:
  - {from: routine, to: verify, guard: {kind: always}}
  - {from: verify, to: approve, guard: {kind: always}}
  - {from: approve, to: done, guard: {kind: always}}
terminalStates: [done]
`,
    );
    const url = join(cwd, '.spur', 'spur.db');
    let db = await createMigratedDb({ url });
    const getDb = async () => db;
    const deliveries = { count: 0 };
    const probe = new ScriptedProbe(['2', '2', '1']);
    const svc = {} as AgentService;
    const service = () =>
        new WorkflowAppService({
            cwd,
            getDb,
            agentService: () => svc,
            ruleService: () => ({}),
            hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
        } as unknown as WorkflowAppServiceContext);
    let now = 1_000_000;
    const execute = AgentRunActionRunner.prototype.execute;
    const hook = spyOn(AgentRunActionRunner.prototype, 'execute').mockImplementation((...args) =>
        execute.apply(
            new AgentRunActionRunner(svc, undefined, undefined, {}, countingFleet(cwd, deliveries), getDb, {
                platform: 'darwin',
                now: () => now,
                processExecutor: probe,
            }),
            args,
        ),
    );
    try {
        const first = await service().run(file, { vars: { executor: 'fleet' } });
        expect(first).toMatchObject({ status: 'paused', pause: { reason: 'resource-preflight' } });
        const runId = first.runId;
        const trace = await runCli(['workflow', 'trace', runId, '--view', 'progress', '--json'], cwd);
        expect(trace.code, trace.stderr).toBe(0);
        expect(trace.json).toMatchObject({
            resourcePreflight: {
                status: 'waiting',
                state: 'verify',
                probes: 1,
                reason: 'host pressure above limit',
                maxLevel: 1,
            },
        });
        expect(JSON.stringify(trace.json)).not.toContain('verify the change');
        const wake = async () => {
            const record = readResourcePreflightRecord(
                JSON.parse((await new RunDao(db).findById(runId))?.metadataJson ?? '{}'),
            );
            if (!record?.dueAt) throw new Error('expected a waiting stage');
            expect(Date.parse(record.dueAt)).toBe(record.probes === 1 ? 1_005_000 : 1_015_000);
            now = Date.parse(record.dueAt);
            return {
                runId,
                state: 'verify',
                generation: record.generation,
                probeIndex: record.probes,
                owner: record.owner,
            };
        };
        await expect(service().continuePaused(runId, { now: new Date(now) })).rejects.toThrow('not due');
        const independent = join(cwd, '.spur', 'independent.yaml');
        await writeFile(
            independent,
            'name: independent\nkind: state-machine\ninitialState: start\nstates: [{id: start}, {id: done}]\ntransitions: [{from: start, to: done, guard: {kind: always}}]\nterminalStates: [done]\n',
        );
        expect((await service().run(independent)).status).toBe('done');
        const deps = {
            getDb,
            now: () => now,
            resume: (id: string, expectedPreflight: { generation: number; owner: string | null }) =>
                service().continuePaused(id, { expectedPreflight, now: new Date(now) }),
        };
        expect(await handleResourcePreflightWake(deps, await wake())).toMatchObject({ outcome: 'resumed' });
        expect((await new RunDao(db).findById(runId))?.status).toBe('paused');
        expect(probe.calls).toHaveLength(2);
        expect(deliveries.count).toBe(0);
        db.close?.();
        db = await createMigratedDb({ url });
        const payload = await wake();
        const results = await Promise.allSettled([
            service()
                .continuePaused(runId, { now: new Date(now) })
                .then(() => ({ outcome: 'resumed' })),
            handleResourcePreflightWake(deps, payload),
            handleResourcePreflightWake(deps, payload),
        ]);
        expect(
            results.filter((r) => r.status === 'fulfilled' && r.value.outcome === 'resumed'),
            JSON.stringify(results),
        ).toHaveLength(1);
        expect(deliveries.count).toBe(1);
        expect(probe.calls).toHaveLength(3);
        expect(await readFile(join(cwd, '.spur', 'effects'), 'utf8')).toBe('routine\n');
        expect(await service().pendingGate(runId)).toMatchObject({ stateId: 'approve' });
        await expect(deps.resume(runId, payload)).rejects.toThrow('Stale resource-preflight');
        expect(await service().pendingGate(runId)).toMatchObject({ stateId: 'approve' });
        await appendReceipt('engineRecovery', {
            runId,
            deliveries: deliveries.count,
            probes: probe.calls.length,
            routine: 1,
            qualification: 'HOLD',
        });
    } finally {
        hook.mockRestore();
        db.close?.();
    }
});
