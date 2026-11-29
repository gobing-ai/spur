#!/usr/bin/env bun
/**
 * Fake downstream job for the `job.await` tests (D93 / task 1478).
 *
 * Speaks `spur.job/v1` over argv exactly as a real downstream would: `submit`, `status`, `cancel`,
 * one JSON object on stdout. State lives in the JSON file named by `FAKE_JOB_STATE`, so a test can
 * count submits and prove `SPUR_JOB_KEY` idempotency across separate processes.
 *
 *   bun fake-job.ts submit <kind>            → {"jobId":"j-1","provider":"fake"}
 *   bun fake-job.ts status <kind> <jobId>    → running twice, then succeeded with outputs
 *   bun fake-job.ts cancel <kind> <jobId>    → {"cancelled":true}
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { getEnvVar } from '@gobing-ai/spur-config';

interface FakeJobState {
    submits: number;
    /** SPUR_JOB_KEY → jobId, so a repeated submit returns the SAME job. */
    keys: Record<string, string>;
    /** jobId → status polls answered so far. */
    polls: Record<string, number>;
    /**
     * Epoch-ms window each job occupied the downstream (`submittedAt` on submit, `settledAt` once the
     * succeeded answer is emitted). D95's admission E2E asserts these never overlap — the observable
     * proof of the slot, rather than reading the lease table.
     */
    intervals: Array<{ jobId: string; submittedAt: number; settledAt: number | null }>;
}

const statePath = getEnvVar('FAKE_JOB_STATE') ?? '.fake-job-state.json';
/** Polls answered `running` before the job reports success. */
const RUNNING_POLLS = 2;

function read(): FakeJobState {
    try {
        return JSON.parse(readFileSync(statePath, 'utf8')) as FakeJobState;
    } catch {
        return { submits: 0, keys: {}, polls: {}, intervals: [] };
    }
}

/**
 * Publish the ledger atomically (temp file + rename). Several holders can be live in one project
 * (D95's admission E2E), so a reader must never see a half-written file — a torn read here surfaces
 * as an "invalid JSON" status answer and fails the run for a reason that has nothing to do with the
 * code under test.
 */
function write(state: FakeJobState): void {
    const tmp = `${statePath}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
    renameSync(tmp, statePath);
}

function print(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

const [verb, kind, jobId] = process.argv.slice(2);
const state = read();

switch (verb) {
    case 'submit': {
        const key = getEnvVar('SPUR_JOB_KEY') ?? '';
        if (key === '') {
            process.stderr.write('fake-job: SPUR_JOB_KEY is required\n');
            process.exit(2);
        }
        const existing = state.keys[key];
        if (existing !== undefined) {
            print({ schema: 'spur.job/v1', jobId: existing, provider: 'fake' });
            break;
        }
        state.submits += 1;
        const created = `j-${String(state.submits)}`;
        state.keys[key] = created;
        state.intervals.push({ jobId: created, submittedAt: Date.now(), settledAt: null });
        write(state);
        print({ schema: 'spur.job/v1', jobId: created, provider: 'fake' });
        break;
    }
    case 'status': {
        if (jobId === undefined) {
            process.stderr.write('fake-job: status needs a jobId\n');
            process.exit(2);
        }
        const polls = (state.polls[jobId] ?? 0) + 1;
        state.polls[jobId] = polls;
        write(state);
        if (polls <= RUNNING_POLLS) {
            print({
                schema: 'spur.job/v1',
                state: 'running',
                progress: polls / 10,
                message: `${kind ?? 'job'} running`,
            });
            break;
        }
        const window = state.intervals.find((entry) => entry.jobId === jobId);
        if (window !== undefined && window.settledAt === null) window.settledAt = Date.now();
        write(state);
        print({
            schema: 'spur.job/v1',
            state: 'succeeded',
            outputs: { path: `${statePath}.${jobId}.mp4` },
        });
        break;
    }
    case 'cancel': {
        if (jobId === undefined) {
            process.stderr.write('fake-job: cancel needs a jobId\n');
            process.exit(2);
        }
        print({ schema: 'spur.job/v1', cancelled: true, message: `cancelled ${jobId}` });
        break;
    }
    default: {
        process.stderr.write(`fake-job: unknown verb "${verb ?? ''}"\n`);
        process.exit(2);
    }
}
