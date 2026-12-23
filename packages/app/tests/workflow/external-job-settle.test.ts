import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, ResourceLeaseDao, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { DbWorkflowPersistenceAdapter, type WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import {
    commitPreparedExternalPause,
    EXTERNAL_JOB_POLL_JOB,
    enqueueExternalJobPoll,
    externalJobPauseAt,
    handleExternalJobPoll,
    prepareExternalPause,
    rearmDelayMs,
    type SettleExternalPauseDeps,
    settleExternalPause,
} from '../../src/workflow/external-job-settle';
import { ExternalJobStore } from '../../src/workflow/external-job-store';

/** Scripted status executor: records argv and hands out canned answers in order. */
class ScriptedStatus implements ProcessExecutor {
    readonly calls: string[][] = [];
    readonly cwds: Array<string | undefined> = [];
    constructor(private readonly answers: Array<{ json?: unknown; exit?: number; stderr?: string; raw?: string }>) {}
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
        this.cwds.push(options.cwd);
        const answer =
            this.answers.length > 1 ? (this.answers.shift() as (typeof this.answers)[number]) : this.answers[0];
        const base = { command: options.command, args: options.args ?? [], durationMs: 1 };
        if (answer === undefined) return { ...base, exitCode: 0, stdout: '{"state":"running"}', stderr: '' };
        if (answer.exit !== undefined)
            return { ...base, exitCode: answer.exit, stdout: '', stderr: answer.stderr ?? '' };
        if (answer.raw !== undefined) return { ...base, exitCode: 0, stdout: answer.raw, stderr: '' };
        return { ...base, exitCode: 0, stdout: JSON.stringify(answer.json), stderr: '' };
    }
    runStreaming(): PipeProcess {
        throw new Error('runStreaming is unused');
    }
}

const SUBMITTED = '2026-01-01T00:00:00.000Z';

/** A daemon record with a stored status argv and poll policy. */
function daemonRecord(overrides: Partial<ExternalJobRecord> = {}): ExternalJobRecord {
    return {
        node: 'render',
        id: 'job',
        attempt: 1,
        provider: 'replicate',
        jobId: 'j-1',
        key: 'run_1:render:job',
        submittedAt: SUBMITTED,
        state: 'running',
        progress: 0.4,
        message: 'rendering',
        lastPolledAt: null,
        terminalAt: null,
        cancel: null,
        commandTimeoutMs: 60_000,
        wait: 'daemon',
        status: { argv: ['fake-job', 'status', 'image-gen', '{jobId}'] },
        poll: {
            intervalMs: 10,
            backoff: 2,
            maxIntervalMs: 40,
            deadlineMs: 3_600_000,
            commandTimeoutMs: 60_000,
            outputKeys: { video: 'path' },
        },
        statusFailures: 0,
        ...overrides,
    };
}

/** In-memory DB with one paused run carrying the given record, plus resume recording. */
async function setup(record: ExternalJobRecord | null, status: 'paused' | 'running' = 'paused') {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    const run = await new RunDao(db).open({ status });
    if (record !== null) await new ExternalJobStore(async () => db).put(run.id, record);
    const resumed: Array<{ runId: string; vars: Record<string, string> }> = [];
    const deps = (resume: SettleExternalPauseDeps['resume']): SettleExternalPauseDeps => ({
        getDb: async () => db,
        processExecutor: new ScriptedStatus([]),
        resume,
        clock: {
            now: () => Date.parse(SUBMITTED) + 1_000,
            sleep: async () => undefined,
        },
    });
    return { db, runId: run.id, resumed, deps, store: new ExternalJobStore(async () => db) };
}

describe('settleExternalPause (D94 R2, AC2-AC5)', () => {
    test('preparing a pending job writes no poll fields before ownership CAS', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'running', progress: 0.9, message: 'still running' } }]);
        try {
            const prepared = await prepareExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            expect(prepared).toMatchObject({ outcome: 'pending', key: 'render:job' });
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'running', progress: 0.4 });
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('paused');
        } finally {
            db.close();
        }
    });

    test('prepares a terminal job without mutating external metadata or the paused run', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'prepared.mp4' } } }]);
        try {
            const prepared = await prepareExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            expect(prepared).toMatchObject({ outcome: 'succeeded', outputs: { video: 'prepared.mp4' } });
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'running', progress: 0.4 });
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('paused');
        } finally {
            db.close();
        }
    });

    test('commits a prepared terminal job only after the native owner claim', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([
            { json: { state: 'succeeded', outputs: { path: 'prepared.mp4' } } },
            { json: { state: 'succeeded', outputs: { path: 'prepared.mp4' } } },
        ]);
        try {
            const prepared = await prepareExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            const persistence = new DbWorkflowPersistenceAdapter(db);
            await persistence.claimRunOwnership(runId, { attemptId: 'owner-1' }, ['paused']);
            const committed = await commitPreparedExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                prepared,
                { ownerAttempt: 'owner-1' },
            );
            expect(committed).toMatchObject({ outcome: 'succeeded', outputs: { video: 'prepared.mp4' } });
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'succeeded' });
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('running');
        } finally {
            db.close();
        }
    });

    test('commits a prepared external failure through the winning owner fence', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([
            { json: { state: 'failed', error: 'quota exceeded' } },
            { json: { state: 'failed', error: 'quota exceeded' } },
        ]);
        try {
            const prepared = await prepareExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            const persistence = new DbWorkflowPersistenceAdapter(db);
            await persistence.claimRunOwnership(runId, { attemptId: 'owner-fail' }, ['paused']);
            const committed = await commitPreparedExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                prepared,
                {
                    ownerAttempt: 'owner-fail',
                    failRunning: async (id, reason, ownerAttempt) =>
                        await persistence.finalizeRun(id, 'failed', new Date().toISOString(), { ownerAttempt }, reason),
                },
            );
            expect(committed).toMatchObject({ outcome: 'failed' });
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('failed');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed' });
        } finally {
            db.close();
        }
    });

    test('a pending job keeps the run paused and writes nothing but poll fields', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'running', progress: 0.6, message: 'still going' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle).toMatchObject({ outcome: 'pending', key: 'render:job' });
            const record = await store.get(runId, 'render:job');
            expect(record).toMatchObject({ state: 'running', progress: 0.6, message: 'still going' });
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('paused');
        } finally {
            db.close();
        }
    });

    test('a succeeded job resumes once with its outputs bound', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const resumed: Array<Record<string, string>> = [];
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async (_id, vars) => void resumed.push(vars)), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            expect(settle).toMatchObject({ outcome: 'succeeded', outputs: { video: 'out.mp4' } });
            expect(resumed).toEqual([{ video: 'out.mp4' }]);
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'succeeded' });
        } finally {
            db.close();
        }
    });

    test('a failed job fails the paused run through the CAS', async () => {
        const { db, runId, deps } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'failed', error: 'quota exceeded' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('failed');
            expect(settle.message).toContain('quota exceeded');
            const row = await new RunDao(db).traceRowById(runId);
            expect(row?.status).toBe('failed');
            expect(row?.terminal_reason).toContain('quota exceeded');
        } finally {
            db.close();
        }
    });

    test('an expired deadline fails the run naming deadlineMs without a status call', async () => {
        const { db, runId, deps } = await setup(
            daemonRecord({
                submittedAt: '2020-01-01T00:00:00.000Z',
                poll: {
                    intervalMs: 10,
                    backoff: 2,
                    maxIntervalMs: 40,
                    deadlineMs: 1_000,
                    commandTimeoutMs: 60_000,
                    outputKeys: {},
                },
            }),
        );
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle).toMatchObject({ outcome: 'failed' });
            expect(settle.message).toContain('deadlineMs=1000');
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('a missing mapped output key fails the run instead of resuming without it', async () => {
        const { db, runId, deps, store } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { other: 'x' } } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('failed');
            expect(settle.message).toContain('without output "path"');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed' });
        } finally {
            db.close();
        }
    });

    test('three consecutive status failures fail the run', async () => {
        const { db, runId, deps } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ exit: 1, stderr: 'status blew up' }]);
        try {
            let settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('pending');
            const { runId: sameRun } = { runId };
            settle = await settleExternalPause({ ...deps(async () => undefined), processExecutor: executor }, sameRun, {
                mode: 'once',
            });
            expect(settle.outcome).toBe('pending');
            settle = await settleExternalPause({ ...deps(async () => undefined), processExecutor: executor }, sameRun, {
                mode: 'once',
            });
            expect(settle.outcome).toBe('failed');
            expect(settle.message).toContain('3 consecutive status failures');
        } finally {
            db.close();
        }
    });

    test('a run that is not paused is stale and makes no status call', async () => {
        const { db, runId, deps } = await setup(daemonRecord(), 'running');
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'x' } } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('stale');
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('a terminal FAILED record is stale and makes no status call', async () => {
        const { db, runId, deps } = await setup(daemonRecord({ state: 'failed', terminalAt: SUBMITTED }));
        const executor = new ScriptedStatus([{ json: { state: 'succeeded' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('stale');
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('a record another settle already marked succeeded resumes with fresh outputs (D94 §6.2)', async () => {
        const { db, runId, deps } = await setup(daemonRecord({ state: 'succeeded', terminalAt: SUBMITTED }));
        const resumed: Array<Record<string, string>> = [];
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'fresh.mp4' } } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async (_id, vars) => void resumed.push(vars)), processExecutor: executor },
                runId,
                { mode: 'once' },
            );
            expect(settle).toMatchObject({ outcome: 'succeeded', outputs: { video: 'fresh.mp4' } });
            expect(resumed).toEqual([{ video: 'fresh.mp4' }]);
            expect(executor.calls).toHaveLength(1);
        } finally {
            db.close();
        }
    });

    test('settles the paused key, not an earlier succeeded daemon record of the same run', async () => {
        // Two sequential daemon awaits: `render` succeeded and the run moved on; it now pauses on `upscale`.
        const { db, runId, deps, store } = await setup(daemonRecord({ state: 'succeeded', terminalAt: SUBMITTED }));
        await store.put(runId, daemonRecord({ node: 'upscale', jobId: 'j-2', key: 'run_1:upscale:job' }));
        const resumed: Array<Record<string, string>> = [];
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async (_id, vars) => void resumed.push(vars)), processExecutor: executor },
                runId,
                { mode: 'once', key: 'upscale:job' },
            );
            expect(settle).toMatchObject({ outcome: 'pending', key: 'upscale:job' });
            expect(resumed).toEqual([]);
            expect(executor.calls).toEqual([['fake-job', 'status', 'image-gen', 'j-2']]);
        } finally {
            db.close();
        }
    });

    test('runs the status argv from the launch workdir, not the poller cwd', async () => {
        // A launchd daemon's cwd is unrelated to the project; a relative downstream path must still resolve.
        const { db, runId, deps } = await setup(daemonRecord());
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor, cwd: '/projects/render' },
                runId,
                { mode: 'once' },
            );
            expect(executor.cwds).toEqual(['/projects/render']);
        } finally {
            db.close();
        }
    });

    test('a worker-wait record is not a daemon pause and is stale', async () => {
        const { db, runId, deps } = await setup(daemonRecord({ wait: 'worker' }));
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            const settle = await settleExternalPause(
                { ...deps(async () => undefined), processExecutor: executor },
                runId,
                {
                    mode: 'once',
                },
            );
            expect(settle.outcome).toBe('stale');
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('two concurrent settles of a succeeded job resume at most once (R4)', async () => {
        const { db, runId, deps } = await setup(daemonRecord());
        let claimed = false;
        let resumes = 0;
        const resume = async (): Promise<void> => {
            if (claimed) throw new Error('run already claimed by another resume');
            claimed = true;
            resumes += 1;
        };
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }]);
        try {
            const results = await Promise.all([
                settleExternalPause({ ...deps(resume), processExecutor: executor }, runId, { mode: 'once' }),
                settleExternalPause({ ...deps(resume), processExecutor: executor }, runId, { mode: 'once' }),
            ]);
            expect(resumes).toBe(1);
            const succeeded = results.filter((r) => r.outcome === 'succeeded');
            const stale = results.filter((r) => r.outcome === 'stale');
            expect(succeeded.length).toBe(1);
            expect(stale.length).toBe(1);
            expect(stale[0]?.message).toContain('already claimed');
        } finally {
            db.close();
        }
    });

    test('mode wait polls with backoff until the job settles', async () => {
        const { db, runId, deps } = await setup(daemonRecord());
        const sleeps: number[] = [];
        const executor = new ScriptedStatus([
            { json: { state: 'running' } },
            { json: { state: 'running' } },
            { json: { state: 'succeeded', outputs: { path: 'out.mp4' } } },
        ]);
        try {
            const settle = await settleExternalPause(
                {
                    ...deps(async () => undefined),
                    processExecutor: executor,
                    clock: {
                        now: () => Date.parse(SUBMITTED) + 1_000,
                        sleep: async (ms) => void sleeps.push(ms),
                    },
                },
                runId,
                { mode: 'wait' },
            );
            expect(settle.outcome).toBe('succeeded');
            expect(executor.calls).toHaveLength(3);
            expect(sleeps).toEqual([10, 20]);
        } finally {
            db.close();
        }
    });
});

describe('externalJobPauseAt (D94 R3)', () => {
    /** A state-machine def with a job.await on `render`. */
    function workflow(wait: string): WorkflowDef {
        return {
            kind: 'state-machine',
            states: [
                {
                    id: 'render',
                    onEnter: [{ kind: 'job.await', options: { id: 'render-image', status: ['x', '{jobId}'], wait } }],
                },
            ],
            transitions: [],
        } as unknown as WorkflowDef;
    }

    test('finds the daemon job.await at the pause cursor', () => {
        const pause = externalJobPauseAt(workflow('daemon'), 'render', { actionResume: { nextAction: 1 } });
        expect(pause).toEqual({ node: 'render', key: 'render:render-image' });
    });

    test('returns null for a worker-wait action, a non-job action and no cursor', () => {
        expect(externalJobPauseAt(workflow('worker'), 'render', { actionResume: { nextAction: 1 } })).toBeNull();
        expect(externalJobPauseAt(workflow('daemon'), 'render', {})).toBeNull();
        expect(externalJobPauseAt(workflow('daemon'), 'render', undefined)).toBeNull();
    });

    test('the poll job kind is the daemon contract constant', () => {
        expect(EXTERNAL_JOB_POLL_JOB).toBe('workflow.external-job.poll');
    });
});

describe('handleExternalJobPoll (D94 R1/R2, AC1/AC2)', () => {
    /** One pending→pending→succeeded downstream with a re-arm recorder. */
    async function handlerSetup(answers: Array<{ json?: unknown; exit?: number; stderr?: string }>) {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const run = await new RunDao(db).open({ status: 'paused' });
        await new ExternalJobStore(async () => db).put(run.id, daemonRecord());
        const enqueued: Array<{ payload: unknown; delayMs: number }> = [];
        const resumes: string[] = [];
        const executor = new ScriptedStatus(answers);
        return {
            db,
            runId: run.id,
            enqueued,
            resumes,
            deps: {
                getDb: async () => db,
                processExecutor: executor,
                cwd: '/tmp',
                clock: { now: () => Date.parse(SUBMITTED) + 1_000, sleep: async () => undefined },
                enqueue: async (_adapter: unknown, payload: unknown, delayMs: number) =>
                    void enqueued.push({ payload, delayMs }),
                resume: async (runId: string) => {
                    resumes.push(runId);
                    await new RunDao(db).cancelRun(runId); // any status but paused: the child took the run over
                },
            },
        };
    }

    test('a refused child resume keeps failing on retry without resuming twice', async () => {
        const ctx = await handlerSetup([{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }]);
        const payload = { runId: ctx.runId, key: 'render:job', pollIndex: 0 };
        let resumes = 0;
        const deps = {
            ...ctx.deps,
            resume: async () => {
                resumes++;
                throw new Error('refused');
            },
        };
        try {
            await expect(handleExternalJobPoll(deps, payload)).rejects.toThrow('refused');
            await expect(handleExternalJobPoll(deps, payload)).rejects.toThrow('was not resumed');
            expect(resumes).toBe(1);
        } finally {
            ctx.db.close();
        }
    });

    test('the default enqueuer leaves room to retry a poll lost to a crash', async () => {
        const ctx = await handlerSetup([]);
        try {
            await enqueueExternalJobPoll(ctx.db, { runId: ctx.runId, key: 'render:job', pollIndex: 0 }, 0);
            const row = await ctx.db.queryFirst<{ max_retries: number }>('SELECT max_retries FROM queue_jobs');
            expect(row?.max_retries).toBeGreaterThan(1);
        } finally {
            ctx.db.close();
        }
    });

    test('a pending job re-arms with the documented backoff delay', async () => {
        const ctx = await handlerSetup([{ json: { state: 'running' } }]);
        try {
            const first = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 0 });
            expect(first).toMatchObject({ settlement: 'pending', rearmed: true, delayMs: 20 });
            expect(ctx.enqueued[0]).toMatchObject({ payload: { pollIndex: 1 }, delayMs: 20 });

            const second = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 1 });
            // 10 × 2^2 = 40 = maxIntervalMs cap.
            expect(second).toMatchObject({ rearmed: true, delayMs: 40 });
        } finally {
            ctx.db.close();
        }
    });

    test('a succeeded job starts the child resume once and stops the chain', async () => {
        const ctx = await handlerSetup([{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }]);
        try {
            const first = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 0 });
            expect(first).toMatchObject({ settlement: 'succeeded', rearmed: false });
            expect(ctx.resumes).toEqual([ctx.runId]);
            // The run is no longer a daemon pause: the next poll finds nothing to settle.
            const second = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 1 });
            expect(second).toMatchObject({ settlement: 'stale', rearmed: false });
            // A duplicate poll row must not spawn a second child resume: the handoff belongs to the child.
            expect(ctx.resumes).toEqual([ctx.runId]);
            expect(ctx.enqueued).toEqual([]);
        } finally {
            ctx.db.close();
        }
    });

    test('a failed job does not re-arm and does not resume', async () => {
        const ctx = await handlerSetup([{ json: { state: 'failed', error: 'quota exceeded' } }]);
        try {
            const result = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 0 });
            expect(result).toMatchObject({ settlement: 'failed', rearmed: false });
            expect(ctx.enqueued).toEqual([]);
            expect(ctx.resumes).toEqual([]);
        } finally {
            ctx.db.close();
        }
    });

    test('a run that stopped waiting ends the chain as stale', async () => {
        const ctx = await handlerSetup([{ json: { state: 'running' } }]);
        try {
            await new RunDao(ctx.db).cancelRun(ctx.runId);
            const result = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 3 });
            expect(result).toMatchObject({ settlement: 'stale', rearmed: false });
            expect(ctx.enqueued).toEqual([]);
        } finally {
            ctx.db.close();
        }
    });

    test('status failures increment the record and re-arm until the third consecutive one', async () => {
        const ctx = await handlerSetup([{ exit: 1, stderr: 'status blew up' }]);
        try {
            const first = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 0 });
            expect(first).toMatchObject({ settlement: 'pending', rearmed: true });
            const recorded = await new ExternalJobStore(async () => ctx.db).get(ctx.runId, 'render:job');
            expect(recorded?.statusFailures).toBe(1);

            await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 1 });
            const third = await handleExternalJobPoll(ctx.deps, { runId: ctx.runId, key: 'render:job', pollIndex: 2 });
            expect(third).toMatchObject({ settlement: 'failed', rearmed: false });
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
        } finally {
            ctx.db.close();
        }
    });

    test('the re-arm curve caps at maxIntervalMs', () => {
        expect(rearmDelayMs({ intervalMs: 100, backoff: 2, maxIntervalMs: 400 }, 1)).toBe(200);
        expect(rearmDelayMs({ intervalMs: 100, backoff: 2, maxIntervalMs: 400 }, 5)).toBe(400);
    });
});

describe('settle-path admission (D95 R5/R6)', () => {
    /** A paused run whose record holds a lease slot, plus a real lease DAO on the same DB. */
    async function leaseSetup(admission: ExternalJobRecord['admission']) {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const run = await new RunDao(db).open({ status: 'paused' });
        const leases = new ResourceLeaseDao(db);
        const record = daemonRecord({ admission });
        await new ExternalJobStore(async () => db).put(run.id, record);
        if (admission !== undefined && admission.state === 'held') {
            await leases.tryAcquire({
                resource: admission.resource,
                max: admission.max ?? 1,
                holder: record.key,
                ttlMs: 600_000,
            });
        }
        const deps = (executor: ScriptedStatus): SettleExternalPauseDeps => ({
            getDb: async () => db,
            processExecutor: executor,
            leases: async () => leases,
            resume: async () => undefined,
            clock: { now: () => Date.parse(SUBMITTED) + 1_000, sleep: async () => undefined },
        });
        return { db, runId: run.id, leases, record, deps, store: new ExternalJobStore(async () => db) };
    }

    test('a pending settle renews the slot', async () => {
        const ctx = await leaseSetup({ resource: 'gpu', state: 'held', max: 1 });
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            const settle = await settleExternalPause(ctx.deps(executor), ctx.runId, { mode: 'once' });
            expect(settle.outcome).toBe('pending');
            const live = await ctx.leases.listLive({ resource: 'gpu' });
            expect(live.map((lease) => lease.holder)).toEqual([ctx.record.key]);
            expect((await ctx.store.get(ctx.runId, 'render:job'))?.admission).toMatchObject({ state: 'held' });
        } finally {
            ctx.db.close();
        }
    });

    test('a terminal settle releases the slot', async () => {
        const ctx = await leaseSetup({ resource: 'gpu', state: 'held', max: 1 });
        const executor = new ScriptedStatus([{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }]);
        try {
            const settle = await settleExternalPause(ctx.deps(executor), ctx.runId, { mode: 'once' });
            expect(settle.outcome).toBe('succeeded');
            expect(await ctx.leases.listLive({ resource: 'gpu' })).toEqual([]);
            expect((await ctx.store.get(ctx.runId, 'render:job'))?.admission).toMatchObject({ state: 'released' });
        } finally {
            ctx.db.close();
        }
    });

    test('a failed settle releases the slot before failing the paused run', async () => {
        const ctx = await leaseSetup({ resource: 'gpu', state: 'held', max: 1 });
        const executor = new ScriptedStatus([{ json: { state: 'failed', error: 'quota exceeded' } }]);
        try {
            const settle = await settleExternalPause(ctx.deps(executor), ctx.runId, { mode: 'once' });
            expect(settle.outcome).toBe('failed');
            expect(await ctx.leases.listLive({ resource: 'gpu' })).toEqual([]);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
        } finally {
            ctx.db.close();
        }
    });

    test('a lost lease during a settle marks the record without resubmitting', async () => {
        const ctx = await leaseSetup({ resource: 'gpu', state: 'held', max: 1 });
        const executor = new ScriptedStatus([{ json: { state: 'running' } }]);
        try {
            // Drop the row behind the settle's back.
            await ctx.db.run('DELETE FROM resource_leases');
            const settle = await settleExternalPause(ctx.deps(executor), ctx.runId, { mode: 'once' });
            expect(settle.outcome).toBe('pending');
            expect((await ctx.store.get(ctx.runId, 'render:job'))?.admission?.lost).toBeTrue();
        } finally {
            ctx.db.close();
        }
    });
});
