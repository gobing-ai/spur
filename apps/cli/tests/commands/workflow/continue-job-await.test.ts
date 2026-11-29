/**
 * `job.await` across a killed worker (D93 tasks 1478 R5 / AC6 and 1479 R1 / AC1).
 *
 * Real CLI subprocesses end to end: the run submits once and starts polling, the worker is
 * SIGKILLed mid-poll, and `workflow clean --force` reclaims the orphaned row as `interrupted`.
 * From there `workflow continue` re-polls the RECORDED job to success with exactly one submit, and
 * `workflow cancel` runs the job's stored cancel verb even though its worker is gone.
 */
import { describe, expect, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createTempProject, runCli } from '../../helpers';

const fakeJob = join(
    import.meta.dir,
    '..',
    '..',
    '..',
    '..',
    '..',
    'packages',
    'app',
    'tests',
    'fixtures',
    'fake-job.ts',
);
const entry = join(import.meta.dir, '..', '..', '..', 'src', 'index.ts');
const JOB_KEY = 'render:render-image';

interface FakeJobState {
    submits: number;
    polls: Record<string, number>;
}

interface JobRecord {
    attempt: number;
    jobId: string;
    state: string;
    message: string | null;
    lastPolledAt?: string;
}

type Db = Awaited<ReturnType<typeof createMigratedDb>>;

async function readRecord(db: Db, runId: string): Promise<{ status: string; job: JobRecord | undefined }> {
    const row = await db.queryFirst<{ status: string; metadata_json: string | null }>(
        'SELECT status, metadata_json FROM runs WHERE id = ?',
        runId,
    );
    const meta = JSON.parse(row?.metadata_json ?? '{}') as { externalJobs?: Record<string, JobRecord> };
    return { status: row?.status ?? 'missing', job: meta.externalJobs?.[JOB_KEY] };
}

/**
 * Write and validate the workflow, start it in a real CLI process, kill that process once the
 * durable record shows a first poll, and reclaim the row as `interrupted`.
 */
async function startInterruptedRun(cwd: string): Promise<{ db: Db; runId: string }> {
    const wfPath = join(cwd, 'render.yaml');
    const argv = (verb: string, ...rest: string[]) =>
        JSON.stringify([process.execPath, fakeJob, verb, 'image-gen', ...rest]);
    await writeFile(
        wfPath,
        [
            'name: render-flow',
            'kind: state-machine',
            'initialState: render',
            'states:',
            '  - id: render',
            '    resumeRerun: true',
            '    onEnter:',
            '      - kind: job.await',
            '        options:',
            '          id: render-image',
            `          submit: ${argv('submit')}`,
            `          status: ${argv('status', '{jobId}')}`,
            `          cancel: ${argv('cancel', '{jobId}')}`,
            // Long enough that the kill lands while the worker sleeps between polls.
            '          intervalMs: 1500',
            '          backoff: 1',
            '          deadlineMs: 120000',
            '          outputs: { video: path }',
            '      - kind: shell',
            '        options:',
            '          command: printf %s "$video" > video.txt',
            '  - id: done',
            'transitions:',
            '  - from: render',
            '    to: done',
            'terminalStates:',
            '  - done',
        ].join('\n'),
    );
    const validated = await runCli(['workflow', 'validate', wfPath, '--json'], cwd);
    expect(validated.code).toBe(0);

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(getEnvVars())) if (v !== undefined) env[k] = v;
    delete env.SPUR_SKIP_PROJECT_CONFIG;
    const worker = Bun.spawn({
        cmd: ['bun', 'run', entry, 'workflow', 'run', wfPath, '--json'],
        cwd,
        env,
        stdout: 'ignore',
        stderr: 'ignore',
    });
    await mkdir(join(cwd, '.spur'), { recursive: true });
    const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
    try {
        let runId: string | undefined;
        for (let i = 0; i < 200 && runId === undefined; i++) {
            await Bun.sleep(50);
            const row = await db.queryFirst<{ id: string }>('SELECT id FROM runs').catch(() => undefined);
            if (row !== undefined && (await readRecord(db, row.id)).job?.lastPolledAt) runId = row.id;
        }
        if (runId === undefined) throw new Error('the run never recorded a first poll');
        worker.kill('SIGKILL');
        await worker.exited;

        const reclaimed = await runCli(['workflow', 'clean', '--force', '--json'], cwd);
        expect(reclaimed.code).toBe(0);
        expect((await readRecord(db, runId)).status).toBe('interrupted');
        return { db, runId };
    } catch (error) {
        worker.kill('SIGKILL');
        db.close();
        throw error;
    }
}

async function fakeState(cwd: string): Promise<FakeJobState> {
    return JSON.parse(await readFile(join(cwd, '.fake-job-state.json'), 'utf8')) as FakeJobState;
}

describe('job.await survives a killed worker (D93)', () => {
    test('continue re-polls the recorded job and never re-submits (1478 R5)', async () => {
        const cwd = await createTempProject();
        const { db, runId } = await startInterruptedRun(cwd);
        try {
            const resumed = await runCli(['workflow', 'continue', runId, '--yes', '--answer', 'yes', '--json'], cwd);
            expect(resumed.code).toBe(0);
            const final = await readRecord(db, runId);
            expect(final.status).toBe('done');
            expect(final.job).toMatchObject({ attempt: 1, jobId: 'j-1', state: 'succeeded' });

            const state = await fakeState(cwd);
            expect(state.submits).toBe(1);
            // 1 poll before the kill + 2 after resume (running, then succeeded).
            expect(state.polls['j-1']).toBeGreaterThanOrEqual(3);
            expect(await readFile(join(cwd, 'video.txt'), 'utf8')).toBe('.fake-job-state.json.j-1.mp4');
        } finally {
            db.close();
            await rm(cwd, { recursive: true, force: true });
        }
    }, 90_000);

    test('cancel runs the stored cancel verb with the worker gone (1479 R1)', async () => {
        const cwd = await createTempProject();
        const { db, runId } = await startInterruptedRun(cwd);
        try {
            const cancelled = await runCli(['workflow', 'cancel', runId, '--json'], cwd);
            expect(cancelled.code).toBe(0);
            const body = cancelled.json as { externalCancels?: unknown; data?: { externalCancels?: unknown } };
            expect(body.externalCancels ?? body.data?.externalCancels).toEqual([
                { key: JOB_KEY, jobId: 'j-1', ok: true, message: 'cancelled j-1' },
            ]);

            const final = await readRecord(db, runId);
            // Cancel finalizes a resumable run to `failed` (1048 R2); the downstream outcome never changes it.
            expect(final.status).toBe('failed');
            // The record is terminal, so no later resume can re-poll the cancelled job.
            expect(final.job).toMatchObject({ jobId: 'j-1', state: 'failed', message: 'cancelled' });
            expect((await fakeState(cwd)).submits).toBe(1);
        } finally {
            db.close();
            await rm(cwd, { recursive: true, force: true });
        }
    }, 90_000);
});
