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
import { readFileSync, writeFileSync } from 'node:fs';
import { getEnvVar } from '@gobing-ai/spur-config';

interface FakeJobState {
    submits: number;
    /** SPUR_JOB_KEY → jobId, so a repeated submit returns the SAME job. */
    keys: Record<string, string>;
    /** jobId → status polls answered so far. */
    polls: Record<string, number>;
}

const statePath = getEnvVar('FAKE_JOB_STATE') ?? '.fake-job-state.json';
/** Polls answered `running` before the job reports success. */
const RUNNING_POLLS = 2;

function read(): FakeJobState {
    try {
        return JSON.parse(readFileSync(statePath, 'utf8')) as FakeJobState;
    } catch {
        return { submits: 0, keys: {}, polls: {} };
    }
}

function write(state: FakeJobState): void {
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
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
