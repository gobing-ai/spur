import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    ExternalJobStore,
    listExternalJobs,
    readExternalJob,
    readExternalJobs,
} from '../../src/workflow/external-job-store';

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

describe('listExternalJobs (D93 R1)', () => {
    /** Two runs, each holding one external job with a distinct submittedAt. */
    async function seed() {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dao = new RunDao(adapter);
        const older = await dao.open({ status: 'running' });
        const newer = await dao.open({ status: 'failed' });
        const store = new ExternalJobStore(async () => adapter);
        await store.put(older.id, {
            ...record('render', 'job', 'j-old'),
            submittedAt: '2026-01-01T00:00:00.000Z',
        });
        await store.put(newer.id, {
            ...record('transcode', 'job', 'j-new'),
            submittedAt: '2026-01-02T00:00:00.000Z',
            state: 'succeeded',
            terminalAt: '2026-01-02T00:00:10.000Z',
        });
        return { adapter, older: older.id, newer: newer.id };
    }

    test('active lists only non-terminal jobs, newest submittedAt first', async () => {
        const { adapter, older } = await seed();
        try {
            const items = await listExternalJobs(adapter, { now: Date.parse('2026-01-03T00:00:00.000Z') });
            expect(items).toHaveLength(1);
            expect(items[0]).toMatchObject({ runId: older, jobId: 'j-old', state: 'running', key: 'render:job' });
            expect(items[0]?.elapsedMs).toBe(
                Date.parse('2026-01-03T00:00:00.000Z') - Date.parse('2026-01-01T00:00:00.000Z'),
            );
        } finally {
            adapter.close();
        }
    });

    test('all includes settled jobs, ordered by submittedAt descending', async () => {
        const { adapter } = await seed();
        try {
            const items = await listExternalJobs(adapter, { status: 'all', now: 0 });
            expect(items.map((item) => item.jobId)).toEqual(['j-new', 'j-old']);
            expect(items[0]).toMatchObject({ state: 'succeeded', elapsedMs: 10_000, runStatus: 'failed' });
        } finally {
            adapter.close();
        }
    });

    test('the limit caps the list and never exceeds the server cap', async () => {
        const { adapter } = await seed();
        try {
            expect(await listExternalJobs(adapter, { status: 'all', limit: 1, now: 0 })).toHaveLength(1);
            expect(await listExternalJobs(adapter, { status: 'all', limit: 10_000, now: 0 })).toHaveLength(2);
        } finally {
            adapter.close();
        }
    });

    test('a project with no recorded jobs lists nothing', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            expect(await listExternalJobs(adapter, { now: 0 })).toEqual([]);
        } finally {
            adapter.close();
        }
    });
});

describe('listExternalJobs — admitting records (D95 R1)', () => {
    test('active includes a record that is still waiting for a resource slot', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const run = await new RunDao(adapter).open({ status: 'running' });
            await new ExternalJobStore(async () => adapter).put(run.id, {
                ...record('render', 'job', ''),
                jobId: null,
                state: 'admitting',
                admission: { resource: 'colab-gpu', state: 'waiting', held: 1, max: 1 },
            });
            const active = await listExternalJobs(adapter, { now: 0 });
            expect(active).toHaveLength(1);
            expect(active[0]).toMatchObject({ jobId: null, state: 'admitting' });
            expect(active[0]?.admission).toMatchObject({ resource: 'colab-gpu', state: 'waiting' });
        } finally {
            adapter.close();
        }
    });
});
