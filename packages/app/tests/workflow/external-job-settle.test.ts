import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import {
    EXTERNAL_JOB_POLL_JOB,
    externalJobPauseAt,
    type SettleExternalPauseDeps,
    settleExternalPause,
} from '../../src/workflow/external-job-settle';
import { ExternalJobStore } from '../../src/workflow/external-job-store';

/** Scripted status executor: records argv and hands out canned answers in order. */
class ScriptedStatus implements ProcessExecutor {
    readonly calls: string[][] = [];
    constructor(private readonly answers: Array<{ json?: unknown; exit?: number; stderr?: string; raw?: string }>) {}
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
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

    test('a terminal record is stale and makes no status call', async () => {
        const { db, runId, deps } = await setup(daemonRecord({ state: 'succeeded', terminalAt: SUBMITTED }));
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
