/**
 * Resource admission E2E (D95 R2 / task 1485).
 *
 * Three `spur workflow run --async` processes compete for one `colab-gpu` slot. Admission is asserted
 * on what the DOWNSTREAM observed — the fake job records its own `[submit, settle]` window — never by
 * reading `resource_leases`, so the proof is the externally visible exclusion. The reclaim leg kills
 * the holding worker and measures how long the waiting run takes to be admitted, which is the lease
 * TTL (2 × (maxIntervalMs + commandTimeoutMs)) plus one poll interval.
 *
 * Receipt: `.spur/run/e2e/job-await-admission-receipt.json`.
 */
import { expect, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createTempProject, runCli } from '../../helpers';
import { type Db, fakeJob, readRecord } from './job-await-fixture';

const receiptDir = join(import.meta.dir, '..', '..', '..', '..', '..', '.spur', 'run', 'e2e');
const receiptPath = join(receiptDir, 'job-await-admission-receipt.json');

/** Poll interval and per-call budget the workflows use; the TTL derives from both. */
const INTERVAL_MS = 100;
const MAX_INTERVAL_MS = 200;
// Three concurrent CLI + fixture processes: bun's own startup is the dominant cost of a `submit`, so
// the per-call budget has to clear it. The lease TTL derives from this value, by design.
const COMMAND_TIMEOUT_MS = 3_000;
const TTL_MS = 2 * (MAX_INTERVAL_MS + COMMAND_TIMEOUT_MS);

interface AdmissionInterval {
    jobId: string;
    submittedAt: number;
    settledAt: number | null;
}

interface AdmissionState {
    submits: number;
    intervals: AdmissionInterval[];
}

/** A project with one `colab-gpu` slot and a workflow that admits before submitting. */
async function setupProject(): Promise<string> {
    const cwd = await createTempProject();
    await mkdir(join(cwd, '.spur'), { recursive: true });
    await writeFile(
        join(cwd, '.spur', 'config.yaml'),
        // The heavy phase runs 4x parallel: a cold detached worker can outlast the 5s default async
        // registration budget, which is load, not admission (the operator knob, cli-contracts.md).
        [
            'bootstrap:',
            '  options:',
            '    asyncRegisterTimeoutMs: 30000',
            'externalJobs:',
            '  resources:',
            '    colab-gpu: 1',
            '',
        ].join('\n'),
    );
    const argv = (verb: string, ...rest: string[]) =>
        JSON.stringify([process.execPath, fakeJob, verb, 'image-gen', ...rest]);
    await writeFile(
        join(cwd, 'render.yaml'),
        [
            'name: render-admitted',
            'kind: state-machine',
            'initialState: render',
            'states:',
            '  - id: render',
            '    resumeRerun: true',
            '    onEnter:',
            '      - kind: job.await',
            '        options:',
            '          id: render-image',
            '          resource: colab-gpu',
            `          submit: ${argv('submit')}`,
            `          status: ${argv('status', '{jobId}')}`,
            `          intervalMs: ${String(INTERVAL_MS)}`,
            '          backoff: 1',
            `          maxIntervalMs: ${String(MAX_INTERVAL_MS)}`,
            `          commandTimeoutMs: ${String(COMMAND_TIMEOUT_MS)}`,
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
            '',
        ].join('\n'),
    );
    return cwd;
}

/** The fake downstream's own ledger. */
async function admissionState(cwd: string): Promise<AdmissionState> {
    return JSON.parse(await readFile(join(cwd, '.fake-job-state.json'), 'utf8')) as AdmissionState;
}

/** Every record's status in one read. */
async function rows(db: Db): Promise<Array<{ id: string; status: string; pid: number | null }>> {
    return db.queryAll<{ id: string; status: string; pid: number | null }>('SELECT id, status, pid FROM runs');
}

/** Wait for ONE run to reach a terminal status. */
async function waitRunTerminal(db: Db, runId: string, budgetMs: number): Promise<string> {
    const deadline = Date.now() + budgetMs;
    for (;;) {
        const row = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', runId);
        if (row?.status === 'done' || row?.status === 'failed') return row.status;
        if (Date.now() > deadline) throw new Error(`run ${runId} did not settle within ${String(budgetMs)}ms`);
        await Bun.sleep(100);
    }
}

async function waitAllTerminal(db: Db, count: number, budgetMs: number): Promise<void> {
    const deadline = Date.now() + budgetMs;
    for (;;) {
        const all = await rows(db);
        if (all.length === count && all.every((row) => row.status === 'done' || row.status === 'failed')) return;
        if (Date.now() > deadline) throw new Error(`runs did not settle within ${String(budgetMs)}ms`);
        await Bun.sleep(100);
    }
}

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Append one leg under its own key, so both legs of the receipt survive. */
async function appendReceipt(leg: string, body: Record<string, unknown>): Promise<void> {
    await mkdir(receiptDir, { recursive: true });
    const prior = await readFile(receiptPath, 'utf8').then(
        (text) => JSON.parse(text) as Record<string, unknown>,
        () => ({}),
    );
    await writeFile(
        receiptPath,
        `${JSON.stringify({ ...prior, [leg]: { ...body, at: new Date().toISOString() } }, null, 4)}\n`,
    );
}

/** True when any two downstream windows intersect. */
function hasOverlap(intervals: readonly AdmissionInterval[]): boolean {
    const sorted = [...intervals].sort((a, b) => a.submittedAt - b.submittedAt);
    return sorted.some((entry, index) => {
        const next = sorted[index + 1];
        if (next === undefined) return false;
        const settled = entry.settledAt ?? Number.POSITIVE_INFINITY;
        return settled > next.submittedAt;
    });
}

test('three --async runs sharing one slot never overlap at the downstream and all complete (R2)', async () => {
    const cwd = await setupProject();
    try {
        for (let index = 0; index < 3; index++) {
            const started = await runCli(['workflow', 'run', 'render.yaml', '--async', '--json'], cwd);
            expect(started.code).toBe(0);
        }
        const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
        try {
            await waitAllTerminal(db, 3, 90_000);
            const all = await rows(db);
            expect(all.map((row) => row.status)).toEqual(['done', 'done', 'done']);

            const state = await admissionState(cwd);
            expect(state.submits).toBe(3);
            expect(state.intervals.every((entry) => entry.settledAt !== null)).toBe(true);
            expect(hasOverlap(state.intervals)).toBe(false);
            await appendReceipt('oversubscription', {
                runs: all.length,
                submits: state.submits,
                intervals: state.intervals,
            });
        } finally {
            db.close();
        }
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);

test('a killed holder frees its slot for a waiting run within the lease TTL (R2 redeem)', async () => {
    const cwd = await setupProject();
    try {
        const started = await runCli(['workflow', 'run', 'render.yaml', '--async', '--json'], cwd);
        expect(started.code).toBe(0);
        const db = await createMigratedDb({ url: join(cwd, '.spur', 'spur.db') });
        try {
            // Wait until the holder is admitted and has submitted, then kill its worker.
            let holder: { id: string; pid: number | null; recorded: boolean } | undefined;
            const holderDeadline = Date.now() + 45_000;
            while (Date.now() < holderDeadline) {
                const all = await rows(db);
                const first = all[0];
                if (first !== undefined) {
                    const record = await readRecord(db, first.id);
                    holder = { id: first.id, pid: first.pid, recorded: record.job !== undefined };
                    if (first.pid != null && record.job !== undefined) break;
                }
                await Bun.sleep(50);
            }
            const pid = holder?.pid;
            if (pid == null || holder === undefined) throw new Error('the holder never started');
            process.kill(pid, 'SIGKILL');
            for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(50);
            // Reclaim the dead row so its slot is the only thing still held (the lease outlives
            // the process by design — that is what the waiting run has to wait out).
            const cleaned = await runCli(['workflow', 'clean', '--force', '--json'], cwd);
            expect(cleaned.code).toBe(0);
            const killedAt = Date.now();

            // A second run queues behind the dead holder's un-expired slot.
            const waiting = await runCli(['workflow', 'run', 'render.yaml', '--async', '--json'], cwd);
            expect(waiting.code).toBe(0);
            const waitingRow = (await rows(db)).find((row) => row.id !== holder?.id);
            if (waitingRow === undefined) throw new Error('the waiting run never started');
            expect(await waitRunTerminal(db, waitingRow.id, 60_000)).toBe('done');

            const state = await admissionState(cwd);
            expect(state.submits).toBe(2);
            const admitted = [...state.intervals].sort((a, b) => a.submittedAt - b.submittedAt)[1];
            if (admitted === undefined) throw new Error('the waiting run never submitted');
            const reclaimMs = admitted.submittedAt - killedAt;
            // The lease expires TTL after its LAST renewal, and that renewal is at most one status
            // call (bounded by commandTimeoutMs) plus one interval before the kill — so the observed
            // reclaim sits within [TTL − call − interval, TTL + interval] plus scheduling slack.
            const lastRenewalSkew = COMMAND_TIMEOUT_MS + INTERVAL_MS + 500;
            expect(reclaimMs).toBeGreaterThanOrEqual(TTL_MS - lastRenewalSkew);
            expect(reclaimMs).toBeLessThanOrEqual(TTL_MS + INTERVAL_MS + 5_000);
            await appendReceipt('reclaim', {
                ttlMs: TTL_MS,
                reclaimMs,
                submits: state.submits,
                intervals: state.intervals,
            });
        } finally {
            db.close();
        }
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
}, 120_000);
