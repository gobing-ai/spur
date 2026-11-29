/**
 * Shared `job.await` CLI fixture (D93): a state-machine workflow whose `render` state awaits the
 * subprocess fake downstream (`packages/app/tests/fixtures/fake-job.ts`) and then reads the bound
 * `$video` output from a shell step. Used by the sync kill/continue/cancel E2E and the `--async` heavy E2E.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { createMigratedDb } from '@gobing-ai/spur-domain';

export const fakeJob = join(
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
export const JOB_KEY = 'render:render-image';

export interface FakeJobState {
    submits: number;
    polls: Record<string, number>;
}

export interface JobRecord {
    attempt: number;
    jobId: string;
    state: string;
    message: string | null;
    lastPolledAt?: string;
}

export type Db = Awaited<ReturnType<typeof createMigratedDb>>;

/** Write the render workflow into `cwd` and return its path. */
export async function writeRenderFlow(cwd: string): Promise<string> {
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
    return wfPath;
}

/** The run's status and its durable `job.await` record. */
export async function readRecord(db: Db, runId: string): Promise<{ status: string; job: JobRecord | undefined }> {
    const row = await db.queryFirst<{ status: string; metadata_json: string | null }>(
        'SELECT status, metadata_json FROM runs WHERE id = ?',
        runId,
    );
    const meta = JSON.parse(row?.metadata_json ?? '{}') as { externalJobs?: Record<string, JobRecord> };
    return { status: row?.status ?? 'missing', job: meta.externalJobs?.[JOB_KEY] };
}

/** The fake downstream's own ledger (submit count, polls per job). */
export async function fakeState(cwd: string): Promise<FakeJobState> {
    return JSON.parse(await readFile(join(cwd, '.fake-job-state.json'), 'utf8')) as FakeJobState;
}
