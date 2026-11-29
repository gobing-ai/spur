import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import { cancelExternalJobs, ExternalJobStore, readExternalJobs } from '../../src/workflow/external-job-store';

/** Scripted downstream: returns one canned answer for the cancel argv it is handed. */
class ScriptedCancel implements ProcessExecutor {
    readonly calls: string[][] = [];
    constructor(private readonly answer: { exit?: number; stdout?: string; stderr?: string; throws?: string }) {}

    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
        if (this.answer.throws !== undefined) throw new Error(this.answer.throws);
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: this.answer.exit ?? 0,
            stdout: this.answer.stdout ?? '{"cancelled":true}',
            stderr: this.answer.stderr ?? '',
            durationMs: 1,
        };
    }

    runStreaming(): PipeProcess {
        throw new Error('runStreaming is not part of the cancel contract');
    }
}

/** A record for the cancel path: non-terminal, with a stored cancel argv. */
function record(overrides: Partial<ExternalJobRecord> = {}): ExternalJobRecord {
    return {
        node: 'render',
        id: 'job',
        attempt: 1,
        provider: 'replicate',
        jobId: 'j-1',
        key: 'run_1:render:job',
        submittedAt: new Date(0).toISOString(),
        state: 'running',
        progress: 0.4,
        message: null,
        lastPolledAt: null,
        terminalAt: null,
        cancel: { argv: ['fake-job', 'cancel', 'image-gen', '{jobId}'] },
        commandTimeoutMs: 60_000,
        ...overrides,
    };
}

/** A run row carrying the given records, plus a store bound to the same in-memory DB. */
async function setup(records: Record<string, ExternalJobRecord>) {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    const run = await new RunDao(db).open({});
    const store = new ExternalJobStore(async () => db);
    for (const entry of Object.values(records)) await store.put(run.id, entry);
    return { db, runId: run.id, store };
}

describe('cancelExternalJobs (D93 R1/R2)', () => {
    test('runs the stored cancel verb with {jobId} substituted and marks the record cancelled', async () => {
        const { db, runId, store } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ stdout: '{"cancelled":true,"message":"provider accepted"}' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(executor.calls).toEqual([['fake-job', 'cancel', 'image-gen', 'j-1']]);
            expect(outcomes).toEqual([{ key: 'render:job', jobId: 'j-1', ok: true, message: 'provider accepted' }]);
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed', message: 'cancelled' });
        } finally {
            db.close();
        }
    });

    test('a non-zero exit is reported without blocking the run cancellation', async () => {
        const { db, runId, store } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ exit: 3, stdout: '', stderr: 'provider unreachable' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(outcomes).toHaveLength(1);
            expect(outcomes[0]).toMatchObject({ ok: false });
            expect(outcomes[0]?.message).toContain('exited 3');
            expect(outcomes[0]?.message).toContain('provider unreachable');
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'failed' });
        } finally {
            db.close();
        }
    });

    test('a thrown timeout is caught and reported', async () => {
        const { db, runId } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ throws: 'ETIMEDOUT' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(outcomes[0]).toMatchObject({ ok: false });
            expect(outcomes[0]?.message).toContain('ETIMEDOUT');
        } finally {
            db.close();
        }
    });

    test('invalid JSON is a failed cancel, never a crash', async () => {
        const { db, runId } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ stdout: 'not json' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(outcomes[0]).toMatchObject({ ok: false, message: 'downstream refused the cancel' });
        } finally {
            db.close();
        }
    });

    test('a refused cancel (cancelled: false) is reported as not ok', async () => {
        const { db, runId } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ stdout: '{"cancelled":false,"message":"already running"}' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(outcomes[0]).toMatchObject({ ok: false, message: 'already running' });
        } finally {
            db.close();
        }
    });

    test('a record with no cancel verb is reported and left untouched', async () => {
        const { db, runId, store } = await setup({ 'render:job': record({ cancel: null }) });
        const executor = new ScriptedCancel({});
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor);
            expect(executor.calls).toEqual([]);
            expect(outcomes).toEqual([{ key: 'render:job', jobId: 'j-1', ok: false, message: 'no cancel verb' }]);
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'running' });
        } finally {
            db.close();
        }
    });

    test('terminal records are skipped and cancels nothing', async () => {
        const { db, runId } = await setup({
            'render:job': record({ state: 'succeeded', terminalAt: new Date(1).toISOString() }),
            'transcode:job': record({ node: 'transcode', state: 'failed', jobId: 'j-2' }),
        });
        const executor = new ScriptedCancel({});
        try {
            expect(await cancelExternalJobs(db, runId, executor)).toEqual([]);
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('a run with no recorded jobs cancels nothing', async () => {
        const { db, runId } = await setup({});
        const executor = new ScriptedCancel({});
        try {
            expect(await cancelExternalJobs(db, runId, executor)).toEqual([]);
            expect(executor.calls).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('a missing run row cancels nothing instead of throwing', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const executor = new ScriptedCancel({});
        try {
            expect(await cancelExternalJobs(db, 'run_missing', executor)).toEqual([]);
        } finally {
            db.close();
        }
    });

    test('secrets in a downstream stderr tail are redacted before they reach the result', async () => {
        const { db, runId } = await setup({ 'render:job': record() });
        const executor = new ScriptedCancel({ exit: 2, stderr: 'bad token sk-live-abcdefghijklmnopqrstuvwxy' });
        try {
            const outcomes = await cancelExternalJobs(db, runId, executor, ['sk-live-abcdefghijklmnopqrstuvwxy']);
            expect(outcomes[0]?.message).not.toContain('sk-live-abcdefghijklmnopqrstuvwxy');
        } finally {
            db.close();
        }
    });

    test('the cancelled record survives a re-read, so a resume does not re-poll it', async () => {
        const { db, runId } = await setup({ 'render:job': record() });
        try {
            await cancelExternalJobs(db, runId, new ScriptedCancel({}));
            const row = await new RunDao(db).findById(runId);
            expect(readExternalJobs(JSON.parse(row?.metadataJson ?? '{}'))['render:job']).toMatchObject({
                state: 'failed',
                message: 'cancelled',
            });
        } finally {
            db.close();
        }
    });
});
