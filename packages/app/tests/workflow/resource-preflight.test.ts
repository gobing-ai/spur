import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import {
    cancelResourcePreflight,
    dueResourcePreflightWaits,
    handleResourcePreflightWake,
    nextProbeDelayMs,
    parseResourcePreflightPolicy,
    probeHostPressure,
    type ResourcePreflightWakePayload,
    readResourcePreflightRecord,
    runResourcePreflight,
} from '../../src/workflow/resource-preflight';

/** Scripted pressure reading: fixed argv answers, recording every call. */
class ScriptedPressure implements ProcessExecutor {
    readonly calls: Array<{ command: string; args: string[]; timeout: number | null | undefined }> = [];
    constructor(private readonly answers: Array<{ stdout?: string; exit?: number; outcome?: 'timeout' }>) {}
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push({ command: options.command, args: options.args ?? [], timeout: options.timeout });
        const answer =
            this.answers.length > 1 ? (this.answers.shift() as (typeof this.answers)[number]) : this.answers[0];
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: answer?.exit ?? 0,
            stdout: answer?.stdout ?? '',
            stderr: '',
            durationMs: 1,
            ...(answer?.outcome !== undefined ? { outcome: answer.outcome } : {}),
        };
    }
    runStreaming(): PipeProcess {
        throw new Error('runStreaming is unused');
    }
}

const policy = (raw: Record<string, unknown> = {}) => {
    const parsed = parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 1, ...raw });
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.policy;
};

function gitFixture(): string {
    const dir = mkdtempSync(join(tmpdir(), 'preflight-identity-'));
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    writeFileSync(join(dir, 'file.txt'), 'one\n');
    git(['add', 'file.txt']);
    git(['commit', '-qm', 'init']);
    return dir;
}

describe('parseResourcePreflightPolicy', () => {
    test('applies the documented timing defaults and keeps explicit values', () => {
        const parsed = parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 2 });
        expect(parsed).toEqual({
            ok: true,
            policy: {
                probe: 'darwin-memory-pressure',
                maxLevel: 2,
                initialDelayMs: 5000,
                maxDelayMs: 30000,
                deadlineMs: 120000,
                maxProbes: 8,
            },
        });
    });

    test('rejects unknown keys, unsupported probes, non-literal levels and malformed timings', () => {
        expect(parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 1, extra: true })).toEqual({
            ok: false,
            reason: "resourcePreflight: unknown key 'extra'",
        });
        expect(parseResourcePreflightPolicy({ probe: 'cpu-load', maxLevel: 1 }).ok).toBe(false);
        for (const bad of [3, '1', 0, null]) {
            expect(parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: bad }).ok).toBe(false);
        }
        expect(
            parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 1, initialDelayMs: 0 }).ok,
        ).toBe(false);
        expect(
            parseResourcePreflightPolicy({
                probe: 'darwin-memory-pressure',
                maxLevel: 1,
                initialDelayMs: 1000,
                maxDelayMs: 500,
            }).ok,
        ).toBe(false);
        expect(
            parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 1, deadlineMs: 86_400_001 }).ok,
        ).toBe(false);
        expect(parseResourcePreflightPolicy({ probe: 'darwin-memory-pressure', maxLevel: 1, maxProbes: 65 }).ok).toBe(
            false,
        );
    });

    test('schedules the next probe as min(initial × 2^(n−1), max, remaining)', () => {
        const p = policy({ initialDelayMs: 1000, maxDelayMs: 4000, deadlineMs: 60000 });
        expect(nextProbeDelayMs(p, 1, 60000)).toBe(1000);
        expect(nextProbeDelayMs(p, 2, 60000)).toBe(2000);
        expect(nextProbeDelayMs(p, 3, 60000)).toBe(4000);
        expect(nextProbeDelayMs(p, 4, 60000)).toBe(4000);
        expect(nextProbeDelayMs(p, 1, 250)).toBe(250);
    });
});

describe('probeHostPressure', () => {
    test('reads the fixed darwin sysctl argv within a bounded budget and compares the level', async () => {
        const executor = new ScriptedPressure([{ stdout: '2\n' }]);
        const result = await probeHostPressure(
            policy({ maxLevel: 1 }),
            { platform: 'darwin', processExecutor: executor },
            5000,
        );
        expect(result).toEqual({ status: 'pressure', level: 2, reason: 'pressure-exceeded' });
        expect(executor.calls).toEqual([
            { command: '/usr/sbin/sysctl', args: ['-n', 'kern.memorystatus_vm_pressure_level'], timeout: 1000 },
        ]);
    });

    test('accepts a level at or below the limit and fails closed on anything unreadable', async () => {
        const ok = await probeHostPressure(
            policy({ maxLevel: 4 }),
            { platform: 'darwin', processExecutor: new ScriptedPressure([{ stdout: ' 4 \n' }]) },
            500,
        );
        expect(ok.status).toBe('ok');
        expect(ok.level).toBe(4);
        const garbage = await probeHostPressure(
            policy(),
            { platform: 'darwin', processExecutor: new ScriptedPressure([{ stdout: '3' }]) },
            500,
        );
        expect(garbage.status).toBe('unavailable');
        expect(garbage.level).toBeNull();
        const exit = await probeHostPressure(
            policy(),
            { platform: 'darwin', processExecutor: new ScriptedPressure([{ exit: 1 }]) },
            500,
        );
        expect(exit.status).toBe('unavailable');
        const timeout = await probeHostPressure(
            policy(),
            { platform: 'darwin', processExecutor: new ScriptedPressure([{ stdout: '1', outcome: 'timeout' }]) },
            500,
        );
        expect(timeout.status).toBe('unavailable');
        const other = await probeHostPressure(
            policy(),
            { platform: 'linux', processExecutor: new ScriptedPressure([{ stdout: '1' }]) },
            500,
        );
        expect(other).toEqual({ status: 'unavailable', level: null, reason: 'unsupported-platform' });
    });
});

/** A real in-memory project DB plus one run row the preflight records attach to. */
async function projectDb(): Promise<{ db: Awaited<ReturnType<typeof createDbAdapter>>; runId: string }> {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    const run = await new RunDao(db).open({ status: 'paused' });
    return { db, runId: run.id };
}

describe('runResourcePreflight', () => {
    test('admits on a fresh in-budget pass and persists the record without a wake', async () => {
        const { db, runId } = await projectDb();
        const wakes: Array<{ payload: ResourcePreflightWakePayload; delayMs: number }> = [];
        const cwd = gitFixture();
        const outcome = await runResourcePreflight({
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: policy({ maxLevel: 1 }),
            platform: 'darwin',
            processExecutor: new ScriptedPressure([{ stdout: '1' }]),
            now: () => 1_000_000,
            enqueue: async (_db, payload, delayMs) => {
                wakes.push({ payload, delayMs });
            },
        });
        expect(outcome.kind).toBe('admitted');
        expect(wakes).toEqual([]);
        const row = await new RunDao(db).findById(runId);
        const record = readResourcePreflightRecord(JSON.parse(row?.metadataJson ?? '{}'));
        expect(record).toMatchObject({ status: 'admitted', generation: 1, probes: 1, dueAt: null });
        expect(record?.observations[0]).toMatchObject({ n: 1, level: 1, reason: 'pressure-within-limit' });
        rmSync(cwd, { recursive: true, force: true });
    });

    test('blocks with one delayed wake and resumes the same generation and deadline on the next probe', async () => {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const wakes: Array<{ payload: ResourcePreflightWakePayload; delayMs: number }> = [];
        const enqueue = async (_db: unknown, payload: ResourcePreflightWakePayload, delayMs: number) => {
            wakes.push({ payload, delayMs });
        };
        let now = 1_000_000;
        const shared = {
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: policy({ maxLevel: 1, initialDelayMs: 5000, maxDelayMs: 30000, deadlineMs: 120000 }),
            platform: 'darwin',
            enqueue,
        };
        const blocked = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => now,
        });
        expect(blocked.kind).toBe('pause');
        expect(wakes).toHaveLength(1);
        expect(wakes[0]?.delayMs).toBe(5000);
        expect(wakes[0]?.payload).toMatchObject({ runId, state: 'verify', generation: 1, probeIndex: 1 });
        const first = blocked.kind === 'pause' ? blocked.record : undefined;
        expect(first?.status).toBe('waiting');
        expect(first?.dueAt).toBe(new Date(now + 5000).toISOString());
        expect(first?.deadlineAt).toBe(new Date(1_000_000 + 120000).toISOString());

        now += 5000;
        const admitted = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ stdout: '1' }]),
            now: () => now,
        });
        expect(admitted.kind).toBe('admitted');
        expect(admitted.record.generation).toBe(1);
        expect(admitted.record.probes).toBe(2);
        expect(admitted.record.observations.map((o) => o.n)).toEqual([1, 2]);
        expect(admitted.record.deadlineAt).toBe(first?.deadlineAt ?? '');
        rmSync(cwd, { recursive: true, force: true });
    });

    test('retries an unavailable probe inside the same budget', async () => {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const enqueue = async () => undefined;
        const shared = {
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: policy({ maxLevel: 1 }),
            platform: 'darwin',
            enqueue,
        };
        const unavailable = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ exit: 1 }]),
            now: () => 1_000_000,
        });
        expect(unavailable.kind).toBe('pause');
        expect(unavailable.record.observations[0]?.level).toBeNull();
        expect(unavailable.record.reason).toBe('probe unavailable: probe-exit-nonzero');
        const admitted = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ stdout: '1' }]),
            now: () => 1_005_000,
        });
        expect(admitted.kind).toBe('admitted');
        rmSync(cwd, { recursive: true, force: true });
    });

    test('escalates exhaustion at the probe cap and at the exact deadline without another probe', async () => {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const shared = {
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            enqueue: async () => undefined,
        };
        const first = await runResourcePreflight({
            ...shared,
            policy: policy({ maxLevel: 1, maxProbes: 2 }),
            platform: 'darwin',
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_000_000,
        });
        expect(first.kind).toBe('pause');
        const second = await runResourcePreflight({
            ...shared,
            policy: policy({ maxLevel: 1, maxProbes: 2 }),
            platform: 'darwin',
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_005_000,
        });
        expect(second.kind).toBe('exhausted');
        expect(second.record.status).toBe('exhausted');
        expect(second.record.probes).toBe(2);

        // Deadline: a wait whose clock has reached deadlineAt is exhausted without another probe.
        const { db: db2, runId: run2 } = await projectDb();
        const expiring = policy({ maxLevel: 1, initialDelayMs: 500, maxDelayMs: 500, deadlineMs: 1000 });
        const blocked = await runResourcePreflight({
            getDb: async () => db2,
            runId: run2,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: expiring,
            platform: 'darwin',
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_000_000,
            enqueue: async () => undefined,
        });
        expect(blocked.kind).toBe('pause');
        const probe = new ScriptedPressure([{ stdout: '1' }]);
        const expired = await runResourcePreflight({
            getDb: async () => db2,
            runId: run2,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: expiring,
            platform: 'darwin',
            processExecutor: probe,
            now: () => 1_001_000,
            enqueue: async () => undefined,
        });
        expect(expired.kind).toBe('exhausted');
        expect(expired.record.status).toBe('exhausted');
        expect(probe.calls).toEqual([]);
        rmSync(cwd, { recursive: true, force: true });
    });

    test('treats a changed tree, policy or input as stale, with fresh-run guidance and no dispatch', async () => {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const shared = {
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: policy({ maxLevel: 1 }),
            platform: 'darwin',
            enqueue: async () => undefined,
        };
        const first = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_000_000,
        });
        expect(first.kind).toBe('pause');
        writeFileSync(join(cwd, 'file.txt'), 'two\n');
        execFileSync('git', ['commit', '-qam', 'change'], { cwd, stdio: 'ignore' });
        const stale = await runResourcePreflight({
            ...shared,
            processExecutor: new ScriptedPressure([{ stdout: '1' }]),
            now: () => 1_005_000,
        });
        expect(stale.kind).toBe('stale');
        expect(stale.record.status).toBe('stale');
        expect(stale.record.nextAction).toContain('fresh run');
        expect(stale.record.observations).toHaveLength(1);
        rmSync(cwd, { recursive: true, force: true });
    });

    test('a changed policy while waiting makes the wait stale instead of adopting the new limit', async () => {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const shared = {
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            platform: 'darwin',
            enqueue: async () => undefined,
        };
        const first = await runResourcePreflight({
            ...shared,
            policy: policy({ maxLevel: 1 }),
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_000_000,
        });
        expect(first.kind).toBe('pause');
        const changed = await runResourcePreflight({
            ...shared,
            policy: policy({ maxLevel: 4 }),
            processExecutor: new ScriptedPressure([{ stdout: '1' }]),
            now: () => 1_005_000,
        });
        expect(changed.kind).toBe('stale');
        expect(changed.record.status).toBe('stale');
        rmSync(cwd, { recursive: true, force: true });
    });
});

describe('handleResourcePreflightWake + cancelResourcePreflight', () => {
    async function blockedRun() {
        const { db, runId } = await projectDb();
        const cwd = gitFixture();
        const wakes: Array<{ payload: ResourcePreflightWakePayload; delayMs: number }> = [];
        await runResourcePreflight({
            getDb: async () => db,
            runId,
            state: 'verify',
            member: 'local-verify',
            workdir: cwd,
            input: 'verify the feature',
            definitionDigest: 'sha256:def',
            policy: policy({ maxLevel: 1 }),
            platform: 'darwin',
            processExecutor: new ScriptedPressure([{ stdout: '2' }]),
            now: () => 1_000_000,
            enqueue: async (_db, payload, delayMs) => {
                wakes.push({ payload, delayMs });
            },
        });
        const payload = wakes[0]?.payload as ResourcePreflightWakePayload;
        return { db, runId, cwd, payload };
    }

    test('startup recovers a due wait from the run record and ignores cancelled runs', async () => {
        const { db, runId, cwd, payload } = await blockedRun();
        expect(await dueResourcePreflightWaits(db, 1_004_999)).toEqual([]);
        expect(await dueResourcePreflightWaits(db, 1_005_000)).toEqual([payload]);
        await new RunDao(db).cancelRun(runId);
        expect(await dueResourcePreflightWaits(db, 1_005_000)).toEqual([]);
        expect(
            (
                await handleResourcePreflightWake(
                    {
                        getDb: async () => db,
                        resume: async () => {
                            throw new Error('cancelled');
                        },
                    },
                    payload,
                )
            ).outcome,
        ).toBe('ignored');
        rmSync(cwd, { recursive: true, force: true });
    });

    test('a deadline wake goes through the owner so the workflow fails instead of remaining paused', async () => {
        const { db, runId, cwd, payload } = await blockedRun();
        const outcome = await handleResourcePreflightWake(
            {
                getDb: async () => db,
                now: () => 1_120_000,
                resume: async (id) => {
                    expect(id).toBe(runId);
                    const probe = new ScriptedPressure([{ stdout: '1' }]);
                    const result = await runResourcePreflight({
                        getDb: async () => db,
                        runId,
                        state: 'verify',
                        member: 'local-verify',
                        workdir: cwd,
                        input: 'verify the feature',
                        definitionDigest: 'sha256:def',
                        policy: policy(),
                        platform: 'darwin',
                        processExecutor: probe,
                        now: () => 1_120_000,
                    });
                    expect(result.kind).toBe('exhausted');
                    expect(probe.calls).toHaveLength(0);
                },
            },
            payload,
        );
        expect(outcome.outcome).toBe('resumed');
        rmSync(cwd, { recursive: true, force: true });
    });

    test('a probe that finishes at the deadline cannot admit, nor can a replacement member reuse a wait', async () => {
        for (const member of ['local-verify', 'replacement']) {
            const { db, runId, cwd } = await blockedRun();
            let time = 1_005_000;
            const probe = new ScriptedPressure([{ stdout: '1' }]);
            const read = probe.run.bind(probe);
            probe.run = async (options) => {
                time = 1_120_000;
                return read(options);
            };
            const result = await runResourcePreflight({
                getDb: async () => db,
                runId,
                state: 'verify',
                member,
                workdir: cwd,
                input: 'verify the feature',
                definitionDigest: 'sha256:def',
                policy: policy(),
                platform: 'darwin',
                processExecutor: probe,
                now: () => time,
            });
            expect(result.kind).toBe(member === 'replacement' ? 'stale' : 'exhausted');
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('a matching due wake hands the expected generation and owner to the resume service once', async () => {
        const { db, runId, cwd, payload } = await blockedRun();
        const resumed: Array<{ runId: string; expected: { generation: number; owner: string | null } }> = [];
        const outcome = await handleResourcePreflightWake(
            {
                getDb: async () => db,
                resume: async (id, expected) => {
                    resumed.push({ runId: id, expected });
                },
                now: () => 1_005_000,
            },
            payload,
        );
        expect(outcome.outcome).toBe('resumed');
        expect(resumed).toHaveLength(1);
        expect(resumed[0]?.runId).toBe(runId);
        expect(resumed[0]?.expected.generation).toBe(1);
        // The wake claims the record with a fresh owner token and passes THAT to the resume service.
        expect(typeof resumed[0]?.expected.owner).toBe('string');
        rmSync(cwd, { recursive: true, force: true });
    });

    test('two consumers racing the same wake resume exactly once', async () => {
        const { db, runId, cwd, payload } = await blockedRun();
        const resumed: string[] = [];
        const deps = {
            getDb: async () => db,
            resume: async (id: string) => {
                resumed.push(id);
            },
            now: () => 1_005_000,
        };
        const outcomes = await Promise.all([
            handleResourcePreflightWake(deps, payload),
            handleResourcePreflightWake(deps, payload),
        ]);
        expect(resumed).toEqual([runId]);
        expect(outcomes.filter((o) => o.outcome === 'resumed')).toHaveLength(1);
        expect(outcomes.filter((o) => o.outcome === 'ignored')).toHaveLength(1);
        rmSync(cwd, { recursive: true, force: true });
    });

    test('an early wake re-arms, a stale generation is ignored and a cancelled wait never resumes', async () => {
        const { db, runId, cwd, payload } = await blockedRun();
        const rearmed: Array<{ payload: ResourcePreflightWakePayload; delayMs: number }> = [];
        const resumeCalls: string[] = [];
        const early = await handleResourcePreflightWake(
            {
                getDb: async () => db,
                resume: async (id) => {
                    resumeCalls.push(id);
                },
                enqueue: async (_db, p, delayMs) => {
                    rearmed.push({ payload: p, delayMs });
                },
                now: () => 1_001_000,
            },
            payload,
        );
        expect(early.outcome).toBe('rearmed');
        expect(rearmed[0]?.delayMs).toBe(4000);
        expect(resumeCalls).toEqual([]);

        const staleWake = await handleResourcePreflightWake(
            {
                getDb: async () => db,
                resume: async (id) => {
                    resumeCalls.push(id);
                },
                now: () => 1_005_000,
            },
            { ...payload, generation: payload.generation + 1 },
        );
        expect(staleWake).toEqual({ outcome: 'ignored', reason: 'stale-wake' });

        expect(await cancelResourcePreflight(db, runId)).toBe(true);
        const afterCancel = await handleResourcePreflightWake(
            {
                getDb: async () => db,
                resume: async (id) => {
                    resumeCalls.push(id);
                },
                now: () => 1_005_000,
            },
            payload,
        );
        expect(afterCancel).toEqual({ outcome: 'ignored', reason: 'status-cancelled' });
        expect(resumeCalls).toEqual([]);
        rmSync(cwd, { recursive: true, force: true });
    });
});
