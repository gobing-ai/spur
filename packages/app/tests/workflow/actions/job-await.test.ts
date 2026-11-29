import { describe, expect, test } from 'bun:test';
import { applyCliMigrations, ResourceLeaseDao, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import { JobAwaitActionRunner, type JobAwaitClock } from '../../../src/workflow/actions/job-await';
import { EXTERNAL_JOB_POLL_JOB } from '../../../src/workflow/external-job-settle';
import { ExternalJobStore } from '../../../src/workflow/external-job-store';

/** One downstream answer: a JSON body, or a command failure. */
type Answer = { json: unknown } | { exit: number; stderr?: string } | { raw: string };

/** Scripted downstream executor: records argv and hands out the next scripted answer per verb. */
class ScriptedDownstream implements ProcessExecutor {
    readonly calls: Array<{ verb: string; argv: string[]; key: string | undefined }> = [];
    submits = 0;
    /** Per-verb answer queues; the last entry repeats once the queue drains. */
    private readonly script: { submit: Answer[]; status: Answer[]; cancel: Answer[] };

    constructor(script: { submit?: Answer[]; status?: Answer[]; cancel?: Answer[] }) {
        this.script = {
            submit: script.submit ?? [{ json: { jobId: 'j-1', provider: 'replicate' } }],
            status: script.status ?? [{ json: { state: 'running' } }],
            cancel: script.cancel ?? [{ json: { cancelled: true } }],
        };
    }

    async run(options: ProcessOptions): Promise<ProcessResult> {
        const verb = options.args?.[0] ?? '';
        const queue =
            verb === 'submit' ? this.script.submit : verb === 'status' ? this.script.status : this.script.cancel;
        const answer = queue.length > 1 ? (queue.shift() as Answer) : (queue[0] as Answer);
        if (verb === 'submit') this.submits += 1;
        this.calls.push({ verb, argv: [options.command, ...(options.args ?? [])], key: options.env?.SPUR_JOB_KEY });
        const base = { command: options.command, args: options.args ?? [], durationMs: 1 };
        if ('exit' in answer) return { ...base, exitCode: answer.exit, stdout: '', stderr: answer.stderr ?? '' };
        if ('raw' in answer) return { ...base, exitCode: 0, stdout: answer.raw, stderr: '' };
        return { ...base, exitCode: 0, stdout: JSON.stringify(answer.json), stderr: '' };
    }

    runStreaming(): PipeProcess {
        throw new Error('runStreaming is not part of the job.await contract');
    }
}

/** Fake clock: records every requested delay and advances virtual time by it. */
class FakeClock implements JobAwaitClock {
    readonly sleeps: number[] = [];
    constructor(private time = Date.parse('2026-01-01T00:00:00.000Z')) {}
    now(): number {
        return this.time;
    }
    async sleep(ms: number, signal?: AbortSignal): Promise<void> {
        if (signal?.aborted === true) throw new Error('aborted');
        this.sleeps.push(ms);
        this.time += ms;
    }
    advance(ms: number): void {
        this.time += ms;
    }
}

/** In-memory persistence so a resumed action reads what the first pass wrote. */
async function setup(script: ConstructorParameters<typeof ScriptedDownstream>[0] = {}) {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const run = await new RunDao(adapter).open({});
    const store = new ExternalJobStore(async () => adapter);
    const downstream = new ScriptedDownstream(script);
    const clock = new FakeClock();
    const runner = new JobAwaitActionRunner(store, downstream, clock);
    const context = (signal?: AbortSignal): ActionRunContext => ({
        runId: run.id,
        stateOrNodeId: 'render',
        workdir: '/tmp',
        vars: {},
        env: {},
        ...(signal === undefined ? {} : { signal }),
    });
    return { adapter, store, downstream, clock, runner, runId: run.id, context };
}

const SUBMIT = ['fake-job', 'submit', 'image-gen'];
const STATUS = ['fake-job', 'status', 'image-gen', '{jobId}'];

/** The minimum options a valid `job.await` needs. */
function options(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { submit: SUBMIT, status: STATUS, deadlineMs: 3_600_000, intervalMs: 100, ...extra };
}

describe('job.await option validation (fails loud at execute)', () => {
    test('rejects missing submit, missing status, a status without {jobId}, and missing deadlineMs', async () => {
        const { runner, context, adapter } = await setup();
        try {
            const cases: Array<[Record<string, unknown>, string]> = [
                [{ status: STATUS, deadlineMs: 1 }, 'submit must be a non-empty argv array'],
                [{ submit: SUBMIT, deadlineMs: 1 }, 'status must be a non-empty argv array'],
                [{ submit: SUBMIT, status: ['fake-job', 'status', 'image-gen'], deadlineMs: 1 }, '{jobId} token'],
                [{ submit: SUBMIT, status: STATUS }, 'deadlineMs is required'],
            ];
            for (const [opts, expected] of cases) {
                const result = await runner.execute(opts, context());
                expect(result.ok).toBe(false);
                expect(result.error).toContain(expected);
            }
        } finally {
            adapter.close();
        }
    });

    test('rejects a bad interval, a non-argv cancel and a non-string output mapping', async () => {
        const { runner, context, adapter } = await setup();
        try {
            for (const [opts, expected] of [
                [options({ intervalMs: 0 }), 'intervalMs'],
                [options({ cancel: ['fake-job', 'cancel', 'no-token'] }), 'cancel argv must contain a {jobId} token'],
                [options({ outputs: { video: 1 } }), 'outputs["video"]'],
                [options({ deadlineMs: 'later' }), 'deadlineMs must be a number'],
            ] as Array<[Record<string, unknown>, string]>) {
                const result = await runner.execute(opts, context());
                expect(result.ok).toBe(false);
                expect(result.error).toContain(expected);
            }
        } finally {
            adapter.close();
        }
    });
});

describe('job.await submit and record (R2, AC2)', () => {
    test('submits once with SPUR_JOB_KEY and reads the job id from a versioned answer', async () => {
        const { runner, downstream, context, store, runId, adapter } = await setup({
            status: [{ json: { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'out.mp4' } } }],
        });
        try {
            const result = await runner.execute(options(), context());
            expect(result.ok).toBe(true);
            expect(downstream.submits).toBe(1);
            const submitCall = downstream.calls.find((call) => call.verb === 'submit');
            expect(submitCall?.key).toBe(`${runId}:render:job`);
            expect(await store.get(runId, 'render:job')).toMatchObject({
                jobId: 'j-1',
                provider: 'replicate',
                attempt: 1,
                state: 'succeeded',
            });
        } finally {
            adapter.close();
        }
    });

    test('a non-zero submit exits the action and records nothing', async () => {
        const { runner, downstream, context, store, runId, adapter } = await setup({
            submit: [{ exit: 2, stderr: 'provider down' }],
        });
        try {
            const result = await runner.execute(options(), context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('exited 2');
            expect(result.error).toContain('provider down');
            expect(downstream.submits).toBe(1);
            expect(await store.get(runId, 'render:job')).toBeNull();
        } finally {
            adapter.close();
        }
    });

    test('invalid JSON and a submit answer without jobId are rejected against the contract', async () => {
        for (const answer of [{ raw: 'not json' }, { json: { provider: 'replicate' } }] as Answer[]) {
            const { runner, context, adapter } = await setup({ submit: [answer] });
            try {
                const result = await runner.execute(options(), context());
                expect(result.ok).toBe(false);
                expect(result.error).toContain('job.await');
            } finally {
                adapter.close();
            }
        }
    });

    test('the record is written before the first status call', async () => {
        const { runner, downstream, context, runId, store, adapter } = await setup({
            status: [{ json: { state: 'running' } }],
        });
        try {
            // A short deadline stops the poll loop; the assertion is about what the FIRST poll saw.
            await runner.execute(options({ deadlineMs: 150, intervalMs: 100 }), context());
            expect(downstream.calls[0]?.verb).toBe('submit');
            expect(downstream.calls[1]?.verb).toBe('status');
            const record = await store.get(runId, 'render:job');
            expect(record).toMatchObject({ jobId: 'j-1', attempt: 1 });
            expect(record?.lastPolledAt).not.toBeNull();
        } finally {
            adapter.close();
        }
    });
});

describe('job.await polling and settlement (R3)', () => {
    test('a succeeded job binds its outputs to run vars (AC3)', async () => {
        const { runner, context, adapter } = await setup({
            status: [
                { json: { state: 'running', progress: 0.2 } },
                { json: { state: 'running', progress: 0.8 } },
                { json: { state: 'succeeded', outputs: { path: 'out.mp4', poster: 'p.png' } } },
            ],
        });
        try {
            const result = await runner.execute(options({ outputs: { video: 'path' } }), context());
            expect(result.ok).toBe(true);
            expect(result.setVars).toEqual({ video: 'out.mp4' });
            expect(result.data).toMatchObject({ jobId: 'j-1', state: 'succeeded' });
        } finally {
            adapter.close();
        }
    });

    test('polling backs off up to the cap (AC4)', async () => {
        const { runner, clock, downstream, context, adapter } = await setup({
            status: [{ json: { state: 'running' } }],
        });
        try {
            // Six sleeps totalling 1900 ms; a 1950 ms deadline ends the loop right after them.
            await runner.execute(
                options({ intervalMs: 100, backoff: 2, maxIntervalMs: 400, deadlineMs: 1_850 }),
                context(),
            );
            expect(downstream.calls.filter((call) => call.verb === 'status')).toHaveLength(7);
            expect(clock.sleeps).toEqual([100, 200, 400, 400, 400, 400]);
        } finally {
            adapter.close();
        }
    });

    test('a failed job fails the action with the downstream reason (AC5)', async () => {
        const { runner, context, store, runId, adapter } = await setup({
            status: [{ json: { state: 'failed', error: 'quota exceeded' } }],
        });
        try {
            const result = await runner.execute(options(), context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('quota exceeded');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed' });
        } finally {
            adapter.close();
        }
    });

    test('an expired deadline fails naming deadlineMs and marks the record terminal', async () => {
        const { runner, context, store, runId, adapter } = await setup({
            status: [{ json: { state: 'running' } }],
        });
        try {
            const result = await runner.execute(options({ deadlineMs: 250, intervalMs: 100 }), context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('deadlineMs=250');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed' });
        } finally {
            adapter.close();
        }
    });

    test('a missing mapped output key fails instead of binding undefined', async () => {
        const { runner, context, adapter } = await setup({
            status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }],
        });
        try {
            const result = await runner.execute(options({ outputs: { poster: 'poster' } }), context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('without output "poster"');
        } finally {
            adapter.close();
        }
    });

    test('three consecutive status failures fail the action and leave the record non-terminal', async () => {
        const { runner, context, store, runId, adapter } = await setup({
            status: [{ exit: 1, stderr: 'status command blew up' }],
        });
        try {
            const result = await runner.execute(options(), context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('3 consecutive status failures');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'pending' });
        } finally {
            adapter.close();
        }
    });

    test('an abort stops polling and leaves the record non-terminal', async () => {
        const { context, store, runId, adapter, downstream } = await setup({
            status: [{ json: { state: 'running' } }],
        });
        const controller = new AbortController();
        // Abort during the second sleep, the way a cancelled run interrupts a waiting action.
        const abortingClock = new FakeClock();
        let sleeps = 0;
        abortingClock.sleep = async (ms: number): Promise<void> => {
            sleeps += 1;
            if (sleeps === 2) controller.abort();
            abortingClock.advance(ms);
        };
        const abortingRunner = new JobAwaitActionRunner(store, downstream, abortingClock);
        try {
            const result = await abortingRunner.execute(options({ deadlineMs: null }), context(controller.signal));
            expect(result.ok).toBe(false);
            expect(result.error).toContain('aborted');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'running' });
        } finally {
            adapter.close();
        }
    });
});

describe('job.await re-entry (R5, AC6)', () => {
    test('a recorded non-terminal job re-polls without a second submit', async () => {
        const { store, runId, context, adapter } = await setup({
            status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }],
        });
        // The interrupted run's own record: submitted, still running, no outputs persisted.
        const submittedKey = `${runId}:render:job`;
        try {
            await store.put(runId, {
                node: 'render',
                id: 'job',
                attempt: 1,
                provider: 'replicate',
                jobId: 'j-1',
                key: submittedKey,
                submittedAt: new Date(0).toISOString(),
                state: 'running',
                progress: 0.4,
                message: null,
                lastPolledAt: null,
                terminalAt: null,
                cancel: null,
                commandTimeoutMs: 60_000,
            });
            const resumed = new ScriptedDownstream({
                status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }],
            });
            const runner = new JobAwaitActionRunner(store, resumed, new FakeClock());
            const result = await runner.execute(options({ outputs: { video: 'path' } }), context());
            expect(result.ok).toBe(true);
            expect(result.setVars).toEqual({ video: 'out.mp4' });
            expect(resumed.submits).toBe(0);
            expect((await store.get(runId, 'render:job'))?.key).toBe(submittedKey);
        } finally {
            adapter.close();
        }
    });

    test('a succeeded record binds outputs from a fresh status call and never re-submits', async () => {
        const { runner, downstream, context, store, runId, adapter } = await setup({
            status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }],
        });
        try {
            await runner.execute(options({ outputs: { video: 'path' } }), context());
            downstream.calls.length = 0;
            const again = await runner.execute(options({ outputs: { video: 'path' } }), context());
            expect(again.ok).toBe(true);
            expect(again.setVars).toEqual({ video: 'out.mp4' });
            expect(downstream.submits).toBe(1);
            expect(downstream.calls.map((call) => call.verb)).toEqual(['status']);
            expect(await store.get(runId, 'render:job')).toMatchObject({ attempt: 1 });
        } finally {
            adapter.close();
        }
    });

    test('a failed record starts attempt 2 with a #2 key suffix', async () => {
        const { runner, downstream, context, store, runId, adapter } = await setup({
            status: [
                { json: { state: 'failed', error: 'provider rejected the render' } },
                { json: { state: 'succeeded', outputs: { path: 'out.mp4' } } },
            ],
        });
        try {
            const failed = await runner.execute(options(), context());
            expect(failed.ok).toBe(false);
            const retried = await runner.execute(options({ outputs: { video: 'path' } }), context());
            expect(retried.ok).toBe(true);
            expect(downstream.submits).toBe(2);
            const secondSubmit = downstream.calls.filter((call) => call.verb === 'submit')[1];
            expect(secondSubmit?.key).toBe(`${runId}:render:job#2`);
            expect(await store.get(runId, 'render:job')).toMatchObject({ attempt: 2, state: 'succeeded' });
        } finally {
            adapter.close();
        }
    });
});

describe('job.await wait: daemon (D94 R1, AC1/AC6)', () => {
    /** A runner with a recording poll enqueuer. */
    function daemonRunner(clock: JobAwaitClock, downstream: ScriptedDownstream) {
        const enqueued: Array<{ type: string; payload: unknown; delayMs: number }> = [];
        const runner = new JobAwaitActionRunner(storeRef, downstream, clock, [], async (_db, payload, delayMs) => {
            enqueued.push({ type: EXTERNAL_JOB_POLL_JOB, payload, delayMs });
        });
        return { runner, enqueued };
    }
    // Assigned in each test's setup; the helper above closes over it.
    let storeRef: ExternalJobStore;

    test('submits, records the poll policy and pauses with one delayed poll job', async () => {
        const ctx = await setup({ submit: [{ json: { jobId: 'j-1', provider: 'replicate' } }] });
        storeRef = ctx.store;
        try {
            const { runner, enqueued } = daemonRunner(new FakeClock(), ctx.downstream);
            const result = await runner.execute(options({ wait: 'daemon', outputs: { video: 'path' } }), ctx.context());
            expect(result.ok).toBe(true);
            expect(result.pause).toBe(true);
            expect(ctx.downstream.submits).toBe(1);
            expect(enqueued).toHaveLength(1);
            expect(enqueued[0]).toMatchObject({ type: EXTERNAL_JOB_POLL_JOB, delayMs: 100 });
            expect(enqueued[0]?.payload).toMatchObject({ key: 'render:job', pollIndex: 0 });
            const record = await ctx.store.get(ctx.runId, 'render:job');
            expect(record).toMatchObject({ wait: 'daemon', statusFailures: 0 });
            expect(record?.status?.argv).toEqual(STATUS);
            expect(record?.poll).toMatchObject({
                intervalMs: 100,
                outputKeys: { video: 'path' },
                deadlineMs: 3_600_000,
            });
        } finally {
            ctx.adapter.close();
        }
    });

    test('re-entry on a non-terminal daemon record re-enqueues and pauses without a second submit', async () => {
        const ctx = await setup({ submit: [{ json: { jobId: 'j-1' } }] });
        storeRef = ctx.store;
        try {
            const { runner, enqueued } = daemonRunner(new FakeClock(), ctx.downstream);
            await runner.execute(options({ wait: 'daemon' }), ctx.context());
            enqueued.length = 0;
            const again = await runner.execute(options({ wait: 'daemon' }), ctx.context());
            expect(again.ok).toBe(true);
            expect(again.pause).toBe(true);
            expect(ctx.downstream.submits).toBe(1);
            expect(enqueued).toHaveLength(1);
            expect(ctx.downstream.calls.filter((call) => call.verb === 'status')).toEqual([]);
        } finally {
            ctx.adapter.close();
        }
    });

    test('a missing poll enqueuer fails loudly instead of polling inline', async () => {
        const ctx = await setup({ submit: [{ json: { jobId: 'j-1' } }] });
        try {
            const runner = new JobAwaitActionRunner(ctx.store, ctx.downstream, new FakeClock());
            await expect(runner.execute(options({ wait: 'daemon' }), ctx.context())).rejects.toThrow(
                /needs a poll enqueuer/,
            );
            expect(ctx.downstream.calls.filter((call) => call.verb === 'status')).toEqual([]);
        } finally {
            ctx.adapter.close();
        }
    });

    test('an unknown wait value is a config error', async () => {
        const ctx = await setup();
        try {
            const runner = new JobAwaitActionRunner(ctx.store, ctx.downstream, new FakeClock());
            const result = await runner.execute(options({ wait: 'later' }), ctx.context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain("wait must be 'worker' or 'daemon'");
        } finally {
            ctx.adapter.close();
        }
    });
});

describe('job.await resource admission (D95 R1/R3/R4/R5/R6)', () => {
    /** A lease DAO on the same in-memory DB the action writes its records to. */
    async function admissionSetup(
        resources: Record<string, number>,
        script: ConstructorParameters<typeof ScriptedDownstream>[0] = {},
        warnings: string[] = [],
    ) {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const run = await new RunDao(adapter).open({});
        const store = new ExternalJobStore(async () => adapter);
        const downstream = new ScriptedDownstream(script);
        const clock = new FakeClock();
        const leases = new ResourceLeaseDao(adapter);
        const runner = new JobAwaitActionRunner(
            store,
            downstream,
            clock,
            [],
            undefined,
            async () => leases,
            resources,
            (message) => void warnings.push(message),
        );
        const context = (extra: Partial<ActionRunContext> = {}): ActionRunContext => ({
            runId: run.id,
            stateOrNodeId: 'render',
            workdir: '/tmp',
            vars: {},
            env: {},
            ...extra,
        });
        return { adapter, store, downstream, clock, runner, leases, runId: run.id, context };
    }

    test('an undeclared resource fails before any submit and names the config key', async () => {
        const ctx = await admissionSetup({});
        try {
            const result = await ctx.runner.execute(options({ resource: 'gpu' }), ctx.context());
            expect(result.ok).toBe(false);
            expect(result.error).toContain('undeclared resource "gpu"');
            expect(result.error).toContain('externalJobs.resources');
            expect(ctx.downstream.calls).toEqual([]);
            expect(await ctx.store.get(ctx.runId, 'render:job')).toBeNull();
        } finally {
            ctx.adapter.close();
        }
    });

    test('an admitted resource submits once and holds the slot', async () => {
        const ctx = await admissionSetup(
            { gpu: 1 },
            { status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }] },
        );
        try {
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', outputs: { video: 'path' } }),
                ctx.context(),
            );
            expect(result.ok).toBe(true);
            expect(ctx.downstream.submits).toBe(1);
            const record = await ctx.store.get(ctx.runId, 'render:job');
            expect(record?.admission).toMatchObject({ resource: 'gpu', state: 'released', max: 1 });
            expect(await ctx.leases.listLive({ resource: 'gpu' })).toEqual([]);
        } finally {
            ctx.adapter.close();
        }
    });

    test('a refused slot waits with backoff, writes an admitting record, then fails at the deadline', async () => {
        const ctx = await admissionSetup({ gpu: 1 });
        try {
            // Another holder owns the only slot for the whole window.
            await ctx.leases.tryAcquire({ resource: 'gpu', max: 1, holder: 'other', ttlMs: 600_000 });
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', deadlineMs: 250, intervalMs: 100, commandTimeoutMs: 1000 }),
                ctx.context(),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('not admitted to "gpu" within 250ms');
            expect(ctx.downstream.submits).toBe(0);
            const record = await ctx.store.get(ctx.runId, 'render:job');
            expect(record).toMatchObject({ jobId: null, state: 'admitting' });
            expect(record?.admission).toMatchObject({ resource: 'gpu', state: 'waiting', held: 1, max: 1 });
        } finally {
            ctx.adapter.close();
        }
    });

    test('a waiting run is admitted when the holder releases (AC4)', async () => {
        const ctx = await admissionSetup(
            { gpu: 1 },
            { status: [{ json: { state: 'succeeded', outputs: { path: 'out.mp4' } } }] },
        );
        try {
            await ctx.leases.tryAcquire({ resource: 'gpu', max: 1, holder: 'other', ttlMs: 600_000 });
            // Release the blocking slot after the first refused attempt.
            const originalSleep = ctx.clock.sleep.bind(ctx.clock);
            let slept = 0;
            ctx.clock.sleep = async (ms: number, signal?: AbortSignal) => {
                slept += 1;
                if (slept === 1) await ctx.leases.release('gpu', 'other');
                await originalSleep(ms, signal);
            };
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', intervalMs: 100, commandTimeoutMs: 1000, outputs: { video: 'path' } }),
                ctx.context(),
            );
            expect(result.ok).toBe(true);
            expect(slept).toBeGreaterThanOrEqual(1);
            expect(ctx.downstream.submits).toBe(1);
            expect((await ctx.store.get(ctx.runId, 'render:job'))?.admission?.state).toBe('released');
        } finally {
            ctx.adapter.close();
        }
    });

    test('a re-entered job renews its own slot and never acquires or submits again (AC2)', async () => {
        const ctx = await admissionSetup({ gpu: 1 }, { status: [{ json: { state: 'running' } }] });
        try {
            await ctx.store.put(ctx.runId, {
                node: 'render',
                id: 'job',
                attempt: 1,
                provider: 'replicate',
                jobId: 'j-1',
                key: 'existing:render:job',
                submittedAt: new Date(ctx.clock.now()).toISOString(),
                state: 'running',
                progress: 0.1,
                message: null,
                lastPolledAt: null,
                terminalAt: null,
                cancel: null,
                commandTimeoutMs: 60_000,
                admission: { resource: 'gpu', state: 'held', max: 1, acquiredAt: new Date(0).toISOString() },
            });
            // The re-entry holds the slot under its own recorded key.
            expect(
                (
                    await ctx.leases.tryAcquire({
                        resource: 'gpu',
                        max: 1,
                        holder: 'existing:render:job',
                        ttlMs: 600_000,
                    })
                ).admitted,
            ).toBe(true);
            const controller = new AbortController();
            let sleeps = 0;
            const base = ctx.clock.sleep.bind(ctx.clock);
            ctx.clock.sleep = async (ms: number, signal?: AbortSignal) => {
                sleeps += 1;
                if (sleeps === 2) controller.abort();
                await base(ms, signal);
            };
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', deadlineMs: null, intervalMs: 10 }),
                ctx.context({ signal: controller.signal }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('aborted');
            expect(ctx.downstream.submits).toBe(0);
            expect(ctx.downstream.calls.some((call) => call.verb === 'status')).toBe(true);
            // The slot stayed the re-entry's own: no second holder appeared.
            expect((await ctx.leases.listLive({ resource: 'gpu' })).map((lease) => lease.holder)).toEqual([
                'existing:render:job',
            ]);
        } finally {
            ctx.adapter.close();
        }
    }, 20_000);

    test('a lost lease is warned once and never triggers a resubmit (AC5)', async () => {
        const warnings: string[] = [];
        const ctx = await admissionSetup(
            { gpu: 1 },
            {
                status: [
                    { json: { state: 'running' } },
                    { json: { state: 'running' } },
                    { json: { state: 'succeeded', outputs: { path: 'out.mp4' } } },
                ],
            },
            warnings,
        );
        try {
            // Drop the slot behind the action's back after it has been admitted and submitted.
            const base = ctx.clock.sleep.bind(ctx.clock);
            let sleeps = 0;
            ctx.clock.sleep = async (ms: number, signal?: AbortSignal) => {
                sleeps += 1;
                if (sleeps === 1) await ctx.adapter.run('DELETE FROM resource_leases');
                await base(ms, signal);
            };
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', intervalMs: 10, deadlineMs: 60_000, outputs: { video: 'path' } }),
                ctx.context(),
            );
            expect(result.ok).toBe(true);
            expect(warnings.filter((message) => message.includes('lost the "gpu" lease'))).toHaveLength(1);
            expect(ctx.downstream.submits).toBe(1);
        } finally {
            ctx.adapter.close();
        }
    }, 20_000);

    test('two runs of the same workflow at max 1: only one is admitted', async () => {
        const ctx = await admissionSetup({ gpu: 1 });
        try {
            await ctx.leases.tryAcquire({ resource: 'gpu', max: 1, holder: 'first-run', ttlMs: 600_000 });
            const result = await ctx.runner.execute(
                options({ resource: 'gpu', deadlineMs: 100, intervalMs: 50, commandTimeoutMs: 1000 }),
                ctx.context(),
            );
            expect(result.ok).toBe(false);
            expect(ctx.downstream.submits).toBe(0);
            // The holder keeps its own slot untouched.
            expect((await ctx.leases.listLive({ resource: 'gpu' })).map((lease) => lease.holder)).toEqual([
                'first-run',
            ]);
        } finally {
            ctx.adapter.close();
        }
    });

    test('daemon re-entry on an interrupted admitting record admits and submits instead of pausing on it', async () => {
        const ctx = await admissionSetup({ gpu: 1 }, { submit: [{ json: { jobId: 'j-1' } }] });
        try {
            // A worker killed mid-wait leaves this record: no job id, no stored status argv.
            await ctx.store.put(ctx.runId, {
                node: 'render',
                id: 'job',
                attempt: 1,
                provider: null,
                jobId: null,
                key: `${ctx.runId}:render:job`,
                submittedAt: new Date(0).toISOString(),
                state: 'admitting',
                progress: null,
                message: null,
                lastPolledAt: null,
                terminalAt: null,
                cancel: null,
                commandTimeoutMs: 1000,
                admission: { resource: 'gpu', state: 'waiting', held: 1, max: 1, since: new Date(0).toISOString() },
            });
            const enqueued: unknown[] = [];
            const runner = new JobAwaitActionRunner(
                ctx.store,
                ctx.downstream,
                ctx.clock,
                [],
                async (_db, payload) => void enqueued.push(payload),
                async () => ctx.leases,
                { gpu: 1 },
            );
            const result = await runner.execute(options({ wait: 'daemon', resource: 'gpu' }), ctx.context());
            expect(result).toMatchObject({ ok: true, pause: true });
            expect(ctx.downstream.submits).toBe(1);
            expect(enqueued).toHaveLength(1);
            const record = await ctx.store.get(ctx.runId, 'render:job');
            expect(record).toMatchObject({ jobId: 'j-1', state: 'pending', wait: 'daemon', attempt: 1 });
            expect(record?.status?.argv).toEqual(STATUS);
            expect(record?.admission).toMatchObject({ resource: 'gpu', state: 'held' });
        } finally {
            ctx.adapter.close();
        }
    });

    test('a daemon submit records the held slot for the settle, and a failed submit releases it', async () => {
        const ctx = await admissionSetup({ gpu: 1 }, { submit: [{ json: { jobId: 'j-1' } }, { exit: 2 }] });
        try {
            const daemon = (runId: string) =>
                new JobAwaitActionRunner(
                    ctx.store,
                    ctx.downstream,
                    ctx.clock,
                    [],
                    async () => undefined,
                    async () => ctx.leases,
                    { gpu: 2 },
                ).execute(options({ wait: 'daemon', resource: 'gpu' }), ctx.context({ runId }));
            expect(await daemon(ctx.runId)).toMatchObject({ ok: true, pause: true });
            // Without a persisted `held` admission the settle can neither renew nor release the slot.
            expect((await ctx.store.get(ctx.runId, 'render:job'))?.admission).toMatchObject({
                resource: 'gpu',
                state: 'held',
            });
            expect(await ctx.leases.listLive({ resource: 'gpu' })).toHaveLength(1);

            const other = await new RunDao(ctx.adapter).open({});
            expect((await daemon(other.id)).ok).toBe(false);
            expect(await ctx.leases.listLive({ resource: 'gpu' })).toHaveLength(1);
        } finally {
            ctx.adapter.close();
        }
    });

    test('cancel releases every slot the run owns (R6)', async () => {
        const ctx = await admissionSetup({ gpu: 2 });
        try {
            await ctx.leases.tryAcquire({ resource: 'gpu', max: 2, holder: 'h1', ttlMs: 600_000, ownerRef: ctx.runId });
            await ctx.leases.tryAcquire({ resource: 'cpu', max: 2, holder: 'h2', ttlMs: 600_000, ownerRef: ctx.runId });
            expect(await ctx.leases.releaseByOwner(ctx.runId)).toBe(2);
            expect(await ctx.leases.listLive()).toEqual([]);
        } finally {
            ctx.adapter.close();
        }
    });
});
