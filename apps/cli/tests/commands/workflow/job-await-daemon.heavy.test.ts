/**
 * `job.await wait: daemon` through the real CLI (D94 heavy E2E: 1482 Plan, AC R1/R2/R3/R5).
 *
 * `workflow run` submits once and pauses with no live worker; the test then plays the `spur self serve`
 * queue consumer exactly as `apps/server/src/serve.ts` registers it — the real `handleExternalJobPoll`,
 * real status argv through a `NodeProcessExecutor`, and a child `spur workflow continue --async` resumer.
 * Leg 1 drains the poll chain to a bound output; leg 2 races a due poll against a manual continue.
 * Each leg writes its slice of `.spur/run/e2e/job-await-daemon-receipt.json`.
 */
import { expect, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    EXTERNAL_JOB_POLL_JOB,
    type ExternalJobPollOutcome,
    type ExternalJobPollPayload,
    enqueueExternalJobPoll,
    externalJobResumeArgs,
    handleExternalJobPoll,
} from '@gobing-ai/spur-app';
import { createJobQueue, createMigratedDb, createQueueConsumer } from '@gobing-ai/spur-domain';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { createTempProject, runCli } from '../../helpers';
import { type Db, fakeJob, fakeState, readRecord } from './job-await-fixture';

const repoRoot = join(import.meta.dir, '..', '..', '..', '..', '..');
const cliEntry = join(repoRoot, 'apps', 'cli', 'src', 'index.ts');
const receiptDir = join(repoRoot, '.spur', 'run', 'e2e');
const receiptPath = join(receiptDir, 'job-await-daemon-receipt.json');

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
    const next = { ...prior, [leg]: { ...body, daemon: true, at: new Date().toISOString() } };
    await writeFile(receiptPath, `${JSON.stringify(next, null, 4)}\n`);
}

/** The render flow in daemon mode; the shell step appends, so a double resume shows as two lines. */
async function writeDaemonFlow(cwd: string): Promise<string> {
    const wfPath = join(cwd, 'render-daemon.yaml');
    const argv = (verb: string, ...rest: string[]) =>
        JSON.stringify([process.execPath, fakeJob, verb, 'image-gen', ...rest]);
    await writeFile(
        wfPath,
        [
            'name: render-daemon-flow',
            'kind: state-machine',
            'initialState: render',
            'states:',
            '  - id: render',
            '    resumeRerun: true',
            '    onEnter:',
            '      - kind: job.await',
            '        options:',
            '          id: render-image',
            '          wait: daemon',
            `          submit: ${argv('submit')}`,
            `          status: ${argv('status', '{jobId}')}`,
            '          intervalMs: 20',
            '          backoff: 2',
            '          maxIntervalMs: 50',
            '          deadlineMs: 120000',
            '          outputs: { video: path }',
            '      - kind: shell',
            '        options:',
            `          command: printf '%s\\n' "$video" >> video.txt`,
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

/** `workflow run` pauses on the daemon await: one submit, one queued poll, no live worker. */
async function startDaemonRun(cwd: string): Promise<{ db: Db; runId: string }> {
    const wfPath = await writeDaemonFlow(cwd);
    const started = await runCli(['workflow', 'run', wfPath, '--json'], cwd);
    // Any non-`done` result exits 1 (`apps/cli/src/commands/workflow/run.ts:998`), a pause included.
    expect({ code: started.code, json: started.json, stderr: started.stderr }).toMatchObject({
        code: 1,
        json: { status: 'paused', finalState: 'render' },
    });
    const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
    const runId = (await db.queryFirst<{ id: string }>('SELECT id FROM runs'))?.id;
    if (runId === undefined) {
        db.close();
        throw new Error(`workflow run left no run row: ${started.stdout}${started.stderr}`);
    }
    return { db, runId };
}

/** The serve registration for `workflow.external-job.poll`, minus the daemon around it. */
async function serveConsumer(db: Db, cwd: string, outcomes: ExternalJobPollOutcome[]) {
    const consumer = await createQueueConsumer(db);
    const executor = new NodeProcessExecutor();
    consumer.register(EXTERNAL_JOB_POLL_JOB, async (job) => {
        const outcome = await handleExternalJobPoll(
            {
                getDb: async () => db,
                processExecutor: executor,
                cwd,
                enqueue: enqueueExternalJobPoll,
                resume: async (runId) => {
                    const child = await executor.run({
                        command: process.execPath,
                        args: ['run', cliEntry, ...externalJobResumeArgs(runId)],
                        cwd,
                    });
                    // Same rule as serve: a refused child must fail loudly, never strand the run paused.
                    if (child.exitCode !== 0)
                        throw new Error(`resume exited ${String(child.exitCode)}: ${child.stderr}${child.stdout}`);
                },
            },
            job.payload as ExternalJobPollPayload,
        );
        outcomes.push(outcome);
    });
    return consumer;
}

async function waitTerminal(db: Db, runId: string) {
    let final = await readRecord(db, runId);
    for (let i = 0; i < 600 && final.status !== 'done' && final.status !== 'failed'; i++) {
        await Bun.sleep(100);
        final = await readRecord(db, runId);
    }
    return final;
}

async function pendingPolls(db: Db): Promise<number> {
    return (await (await createJobQueue(db)).stats()).pending;
}

test('a daemon-wait run pauses without a worker and the poll chain resumes it once (D94 R1/R2/R3)', async () => {
    const cwd = await createTempProject();
    const { db, runId } = await startDaemonRun(cwd);
    try {
        const paused = await readRecord(db, runId);
        expect(paused.status).toBe('paused');
        expect(paused.job).toMatchObject({ jobId: 'j-1', state: 'pending' });
        const pid = (await db.queryFirst<{ pid: number | null }>('SELECT pid FROM runs WHERE id = ?', runId))?.pid;
        expect(pid == null || !alive(pid)).toBe(true);
        expect(await pendingPolls(db)).toBe(1);

        const outcomes: ExternalJobPollOutcome[] = [];
        const consumer = await serveConsumer(db, cwd, outcomes);
        // Deadline, not 100 iterations: each processOnce spawns the poll verb, which is slow under the 4x heavy phase.
        const deadline = Date.now() + 90_000;
        while (!outcomes.some((o) => o.settlement === 'succeeded') && Date.now() < deadline) {
            await Bun.sleep(60);
            await consumer.processOnce();
        }
        if (!outcomes.some((o) => o.settlement === 'succeeded')) {
            await appendReceipt('chain-failure', {
                runId,
                outcomes,
                run: await readRecord(db, runId),
                downstream: await fakeState(cwd),
                queue: await (await createJobQueue(db)).stats(),
                error: await db.queryFirst<{ last_error: string }>(
                    'SELECT last_error FROM queue_jobs WHERE last_error IS NOT NULL LIMIT 1',
                ),
            });
        }
        // Two `running` answers re-armed on the backoff curve, then success handed off to the child.
        expect(outcomes.map((o) => o.settlement)).toEqual(['pending', 'pending', 'succeeded']);
        expect(outcomes.slice(0, 2).map((o) => o.delayMs)).toEqual([40, 50]);

        const final = await waitTerminal(db, runId);
        expect(final.status).toBe('done');
        expect(final.job).toMatchObject({ attempt: 1, jobId: 'j-1', state: 'succeeded' });
        const video = await readFile(join(cwd, 'video.txt'), 'utf8');
        expect(video).toBe('.fake-job-state.json.j-1.mp4\n');
        const state = await fakeState(cwd);
        expect(state.submits).toBe(1);
        expect(await pendingPolls(db)).toBe(0);

        await appendReceipt('chain', {
            runId,
            status: final.status,
            record: final.job,
            outcomes,
            downstream: state,
            video,
        });
    } finally {
        db.close();
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);

test('a due daemon poll racing a manual continue resumes the run exactly once (D94 R5)', async () => {
    const cwd = await createTempProject();
    const { db, runId } = await startDaemonRun(cwd);
    try {
        // Let the daemon spend the fake's two `running` answers, so the next status call settles the job.
        const outcomes: ExternalJobPollOutcome[] = [];
        const consumer = await serveConsumer(db, cwd, outcomes);
        for (let i = 0; i < 100 && outcomes.length < 2; i++) {
            await Bun.sleep(60);
            await consumer.processOnce();
        }
        expect(outcomes.map((o) => o.settlement)).toEqual(['pending', 'pending']);
        await Bun.sleep(60); // the re-armed row (≤ maxIntervalMs) is now due

        const [, manual] = await Promise.all([
            consumer.processOnce(),
            runCli(['workflow', 'continue', runId, '--yes', '--answer', 'yes', '--json'], cwd),
        ]);

        const final = await waitTerminal(db, runId);
        expect(final.status).toBe('done');
        expect(final.job).toMatchObject({ jobId: 'j-1', state: 'succeeded' });
        // One resume ran the tail: one appended line, one submit, and no successor poll left behind.
        const video = await readFile(join(cwd, 'video.txt'), 'utf8');
        expect(video).toBe('.fake-job-state.json.j-1.mp4\n');
        const state = await fakeState(cwd);
        expect(state.submits).toBe(1);
        expect(await pendingPolls(db)).toBe(0);

        await appendReceipt('race', {
            runId,
            status: final.status,
            record: final.job,
            daemonOutcomes: outcomes,
            manual: { code: manual.code, json: manual.json ?? null },
            downstream: state,
            video,
        });
    } finally {
        db.close();
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);
