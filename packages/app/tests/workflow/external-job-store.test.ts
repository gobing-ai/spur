import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { ExternalJobStore, readExternalJob, readExternalJobs } from '../../src/workflow/external-job-store';

/** One minimal record for a given node/id pair. */
function record(node: string, id: string, jobId: string): ExternalJobRecord {
    return {
        node,
        id,
        attempt: 1,
        provider: 'replicate',
        jobId,
        key: `run_1:${node}:${id}`,
        submittedAt: new Date(0).toISOString(),
        state: 'running',
        progress: null,
        message: null,
        lastPolledAt: null,
        terminalAt: null,
        cancel: null,
        commandTimeoutMs: 60_000,
    };
}

/** A run row plus a store bound to the same in-memory database. */
async function setup(): Promise<{ store: ExternalJobStore; runId: string; close: () => void }> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const run = await new RunDao(adapter).open({});
    return {
        store: new ExternalJobStore(async () => adapter),
        runId: run.id,
        close: () => adapter.close(),
    };
}

describe('ExternalJobStore', () => {
    test('two concurrent puts of different keys both survive (json_patch merges object members)', async () => {
        const { store, runId, close } = await setup();
        try {
            await Promise.all([
                store.put(runId, record('render', 'job', 'j-1')),
                store.put(runId, record('transcode', 'job', 'j-2')),
            ]);
            expect(await store.get(runId, 'render:job')).toMatchObject({ jobId: 'j-1' });
            expect(await store.get(runId, 'transcode:job')).toMatchObject({ jobId: 'j-2' });
        } finally {
            close();
        }
    });

    test('a put rewrites only its own key and keeps the rest of the map', async () => {
        const { store, runId, close } = await setup();
        try {
            await store.put(runId, record('render', 'job', 'j-1'));
            await store.put(runId, record('transcode', 'job', 'j-2'));
            await store.put(runId, { ...record('render', 'job', 'j-1'), state: 'succeeded' });
            expect(await store.get(runId, 'render:job')).toMatchObject({ state: 'succeeded' });
            expect(await store.get(runId, 'transcode:job')).toMatchObject({ state: 'running' });
        } finally {
            close();
        }
    });

    test('an unknown run or key reads as null, never a throw', async () => {
        const { store, close } = await setup();
        try {
            expect(await store.get('run_missing', 'render:job')).toBeNull();
        } finally {
            close();
        }
    });
});

describe('readExternalJobs', () => {
    test('skips malformed entries instead of failing the read', () => {
        const jobs = readExternalJobs({
            externalJobs: {
                'render:job': record('render', 'job', 'j-1'),
                'broken:job': { node: 'broken', id: 'job' },
                'scalar:job': 'nope',
            },
        });
        expect(Object.keys(jobs)).toEqual(['render:job']);
    });

    test('a record persisted through json_patch (nulls stripped) still reads with explicit nulls', () => {
        const stripped = {
            node: 'render',
            id: 'job',
            attempt: 1,
            jobId: 'j-1',
            key: 'run_1:render:job',
            submittedAt: new Date(0).toISOString(),
            state: 'running',
            commandTimeoutMs: 60_000,
        };
        expect(readExternalJob({ externalJobs: { 'render:job': stripped } }, 'render:job')).toMatchObject({
            provider: null,
            progress: null,
            message: null,
            lastPolledAt: null,
            terminalAt: null,
            cancel: null,
        });
    });

    test('tolerates a missing, scalar or array metadata value', () => {
        expect(readExternalJobs(null)).toEqual({});
        expect(readExternalJobs({ externalJobs: [] })).toEqual({});
        expect(readExternalJobs({ externalJobs: 'x' })).toEqual({});
        expect(readExternalJob({}, 'render:job')).toBeNull();
    });
});
