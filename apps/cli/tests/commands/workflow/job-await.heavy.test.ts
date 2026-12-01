/**
 * `job.await` in detached `--async` workers (D93 Plan heavy E2E: 1478 R5 / AC7 and 1479 R1).
 *
 * No `spur self serve` runs anywhere here: `workflow run --async` polls in its own detached worker.
 * 1478: the worker is SIGKILLed mid-poll, the row reclaimed, and `workflow continue --async` resumes in
 * a second detached worker that re-polls the recorded job to success with one submit across both.
 * 1479: cancelling a live `--async` run invokes the job's cancel verb once and finalizes the run.
 * Each leg writes its slice of `.spur/run/e2e/job-await-receipt.json`.
 */
import { expect, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createTempProject, runCli } from '../../helpers';
import { type Db, fakeState, JOB_KEY, readRecord, writeRenderFlow } from './job-await-fixture';

const receiptDir = join(import.meta.dir, '..', '..', '..', '..', '..', '.spur', 'run', 'e2e');
const receiptPath = join(receiptDir, 'job-await-receipt.json');

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

async function appendReceipt(leg: string, body: Record<string, unknown>): Promise<void> {
    await mkdir(receiptDir, { recursive: true });
    const prior = await readFile(receiptPath, 'utf8').then(
        (text) => JSON.parse(text) as Record<string, unknown>,
        () => ({}),
    );
    const next = { ...prior, [leg]: { ...body, daemon: false, at: new Date().toISOString() } };
    await writeFile(receiptPath, `${JSON.stringify(next, null, 4)}\n`);
}

/** Start an `--async` run and wait until its detached worker has recorded a pid and a first poll. */
async function startAsyncRun(cwd: string): Promise<{ db: Db; runId: string; pid: number }> {
    const wfPath = await writeRenderFlow(cwd);
    // The heavy phase runs 4x parallel: a detached worker's cold boot can outlast the 5s default
    // registration budget, which is load, not the behavior under test (the operator knob, cli-contracts.md).
    await mkdir(join(cwd, '.spur'), { recursive: true });
    await writeFile(join(cwd, '.spur', 'config.yaml'), 'bootstrap:\n  options:\n    asyncRegisterTimeoutMs: 30000\n');
    const started = await runCli(['workflow', 'run', wfPath, '--async', '--json'], cwd);
    expect(started.code).toBe(0);
    const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
    const runId = (await db.queryFirst<{ id: string }>('SELECT id FROM runs'))?.id;
    if (runId === undefined) {
        db.close();
        throw new Error('the --async launcher reported success without a run row');
    }
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
        const pid = (await db.queryFirst<{ pid: number | null }>('SELECT pid FROM runs WHERE id = ?', runId))?.pid;
        if (pid != null && (await readRecord(db, runId)).job?.lastPolledAt) return { db, runId, pid };
        await Bun.sleep(50);
    }
    db.close();
    throw new Error('the async worker never recorded its pid and a first poll');
}

async function waitTerminal(db: Db, runId: string) {
    let final = await readRecord(db, runId);
    for (let i = 0; i < 600 && final.status !== 'done' && final.status !== 'failed'; i++) {
        await Bun.sleep(100);
        final = await readRecord(db, runId);
    }
    return final;
}

test('an --async job.await run survives a killed worker and resumes with continue --async (1478 R5/AC7)', async () => {
    const cwd = await createTempProject();
    const { db, runId, pid } = await startAsyncRun(cwd);
    try {
        process.kill(pid, 'SIGKILL');
        for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(50);
        expect(alive(pid)).toBe(false);

        const reclaimed = await runCli(['workflow', 'clean', '--force', '--json'], cwd);
        expect(reclaimed.code).toBe(0);
        expect((await readRecord(db, runId)).status).toBe('interrupted');

        const resumed = await runCli(
            ['workflow', 'continue', runId, '--yes', '--answer', 'yes', '--async', '--json'],
            cwd,
        );
        expect(resumed.code).toBe(0);
        const final = await waitTerminal(db, runId);
        expect(final.status).toBe('done');
        expect(final.job).toMatchObject({ attempt: 1, jobId: 'j-1', state: 'succeeded' });

        const state = await fakeState(cwd);
        expect(state.submits).toBe(1);
        expect(state.polls['j-1']).toBeGreaterThanOrEqual(3);
        const video = await readFile(join(cwd, 'video.txt'), 'utf8');
        expect(video).toBe('.fake-job-state.json.j-1.mp4');

        await appendReceipt('continue', { runId, status: final.status, record: final.job, downstream: state, video });
    } finally {
        if (alive(pid)) process.kill(pid, 'SIGKILL');
        db.close();
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);

test('cancelling a live --async run runs the job cancel verb once and finalizes the run (1479 R1)', async () => {
    const cwd = await createTempProject();
    const { db, runId, pid } = await startAsyncRun(cwd);
    try {
        const cancelled = await runCli(['workflow', 'cancel', runId, '--json'], cwd);
        expect(cancelled.code).toBe(0);
        const body = cancelled.json as { externalCancels?: unknown; data?: { externalCancels?: unknown } };
        const externalCancels = body.externalCancels ?? body.data?.externalCancels;
        // Exactly one entry: the cancel verb ran once for the one recorded job.
        expect(externalCancels).toEqual([{ key: JOB_KEY, jobId: 'j-1', ok: true, message: 'cancelled j-1' }]);

        const final = await waitTerminal(db, runId);
        expect(final.status).toBe('failed');
        expect(final.job).toMatchObject({ jobId: 'j-1', state: 'failed', message: 'cancelled' });
        // The cancelled worker stops rather than polling on.
        for (let i = 0; i < 200 && alive(pid); i++) await Bun.sleep(50);
        expect(alive(pid)).toBe(false);
        const state = await fakeState(cwd);
        expect(state.submits).toBe(1);

        await appendReceipt('cancel', { runId, status: final.status, record: final.job, externalCancels });
    } finally {
        if (alive(pid)) process.kill(pid, 'SIGKILL');
        db.close();
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);
