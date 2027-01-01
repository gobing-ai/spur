import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { RunDao } from '../../src/dao/run-dao';
import { WorkspaceDao } from '../../src/dao/workspace-dao';
import { applyCliMigrations } from '../../src/migrations';

describe('RunDao', () => {
    async function setup() {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        return adapter;
    }

    test('creates and finds a run', async () => {
        const adapter = await setup();
        const ws = await new WorkspaceDao(adapter).add({ name: 'test-ws', root: '/tmp/test' });

        const dao = new RunDao(adapter);
        const run = await dao.open({ workspaceId: ws.id, agent: 'pi' });
        expect(run.agent).toBe('pi');
        expect(run.workspaceId).toBe(ws.id);
        expect(run.status).toBe('pending');
        expect(run.completedAt).toBeNull();
        expect(run.id).toStartWith('run_');

        const found = await dao.findById(run.id);
        expect(found?.id).toBe(run.id);
        expect(found?.agent).toBe('pi');

        adapter.close();
    });

    test('creates run with default values', async () => {
        const adapter = await setup();
        const dao = new RunDao(adapter);
        const run = await dao.open({});
        expect(run.workspaceId).toBeNull();
        expect(run.agent).toBeNull();
        expect(run.status).toBe('pending');
        expect(run.startedAt).toBeGreaterThan(0);
        expect(run.createdAt).toBeGreaterThan(0);
        expect(run.updatedAt).toBeGreaterThan(0);
        adapter.close();
    });

    test('creates run with custom status', async () => {
        const adapter = await setup();
        const dao = new RunDao(adapter);
        const run = await dao.open({ status: 'running' });
        expect(run.status).toBe('running');
        adapter.close();
    });

    test('returns undefined for non-existent run', async () => {
        const adapter = await setup();
        const dao = new RunDao(adapter);
        const found = await dao.findById('run_nonexistent');
        expect(found).toBeUndefined();
        adapter.close();
    });

    test('creates multiple runs', async () => {
        const adapter = await setup();
        const dao = new RunDao(adapter);
        const r1 = await dao.open({ agent: 'pi' });
        const r2 = await dao.open({ agent: 'claude' });
        expect(r1.id).not.toBe(r2.id);
        expect(await dao.findById(r1.id)).toBeDefined();
        expect(await dao.findById(r2.id)).toBeDefined();
        adapter.close();
    });

    // Stale-run finalization (orphaned-run cleanup): the engine writes `started_at` as
    // a TEXT ISO string, so these tests insert rows in that representation to exercise
    // the real comparison path the `spur workflow clean` command relies on.
    describe('stale runs', () => {
        async function insertRun(
            adapter: Awaited<ReturnType<typeof setup>>,
            id: string,
            status: string,
            startedAtIso: string,
        ) {
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'state-machine', ?, ?, '{}', 0, 0)`,
                id,
                status,
                startedAtIso,
            );
        }

        test('listStaleRuns returns only non-terminal runs older than the cutoff', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const old = '2026-06-01T00:00:00.000Z';
            const recent = new Date().toISOString();
            await insertRun(adapter, 'run_old_running', 'running', old);
            await insertRun(adapter, 'run_old_pending', 'pending', old);
            await insertRun(adapter, 'run_old_done', 'done', old); // terminal — excluded
            await insertRun(adapter, 'run_recent_running', 'running', recent); // not stale — excluded

            const cutoff = '2026-06-15T00:00:00.000Z';
            const stale = await dao.listStaleRuns(cutoff);
            expect(stale.map((r) => r.id).sort()).toEqual(['run_old_pending', 'run_old_running']);
            adapter.close();
        });

        test('finalizeStale marks a running run failed with a stamped reason', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_x', 'running', '2026-06-01T00:00:00.000Z');

            await dao.finalizeStale('run_x', 'timeout');

            const row = await dao.traceRowById('run_x');
            expect(row?.status).toBe('failed');
            expect(row?.completed_at).not.toBeNull();
            expect(JSON.parse(row?.metadata_json ?? '{}').staleReason).toBe('timeout');
            adapter.close();
        });

        test('finalizeStale does not clobber an already-terminal run', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_done', 'done', '2026-06-01T00:00:00.000Z');

            await dao.finalizeStale('run_done', 'should-not-apply');

            const row = await dao.traceRowById('run_done');
            expect(row?.status).toBe('done'); // unchanged — status guard in WHERE
            adapter.close();
        });
    });

    // Task 1048: explicit operator cancellation owns a wider, reason-stamped writer.
    // `clean`'s finalizeStale keeps its narrow stale sweep (running/pending) — R3.
    describe('cancelRun (task 1048)', () => {
        async function insertRun(
            adapter: Awaited<ReturnType<typeof setup>>,
            id: string,
            status: string,
            metadataJson = '{}',
        ) {
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'state-machine', ?, '2026-06-01T00:00:00.000Z', ?, 0, 0)`,
                id,
                status,
                metadataJson,
            );
        }

        test.each(['running', 'pending', 'paused', 'interrupted'])(
            'finalizes %s with terminal_reason cancelled',
            async (status) => {
                const adapter = await setup();
                const dao = new RunDao(adapter);
                await insertRun(adapter, `run_${status}`, status);

                await dao.cancelRun(`run_${status}`);

                const row = await dao.traceRowById(`run_${status}`);
                expect(row?.status).toBe('failed');
                expect(row?.terminal_reason).toBe('cancelled');
                expect(row?.completed_at).not.toBeNull();
                expect(JSON.parse(row?.metadata_json ?? '{}').staleReason).toBe(
                    'cancelled by operator (spur workflow cancel)',
                );
                adapter.close();
            },
        );

        test('preserves pre-existing metadata keys', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_meta', 'paused', '{"launchSource":"cli"}');

            await dao.cancelRun('run_meta');

            const meta = JSON.parse((await dao.traceRowById('run_meta'))?.metadata_json ?? '{}');
            expect(meta.launchSource).toBe('cli'); // json_set keeps untouched keys
            expect(meta.staleReason).toBe('cancelled by operator (spur workflow cancel)');
            adapter.close();
        });

        test.each(['done', 'failed', 'cancelled'])('does not clobber an already-terminal %s run', async (status) => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, `run_${status}`, status);

            await dao.cancelRun(`run_${status}`);

            const row = await dao.traceRowById(`run_${status}`);
            expect(row?.status).toBe(status); // unchanged — status guard in WHERE
            expect(row?.terminal_reason).toBeNull(); // no terminal metadata written
            expect(row?.completed_at).toBeNull();
            adapter.close();
        });
    });

    describe('mergeMetadataIfStatus (1319 R2)', () => {
        async function insertRun(adapter: Awaited<ReturnType<typeof setup>>, id: string, status: string) {
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'state-machine', ?, '2026-06-01T00:00:00.000Z', '{}', 0, 0)`,
                id,
                status,
            );
        }

        test('patches a row that still holds the guarded status', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_guard_ok', 'interrupted');

            await dao.mergeMetadataIfStatus('run_guard_ok', { staleReason: 'worker-lost: pid 1 not alive' }, [
                'interrupted',
            ]);

            const row = await dao.traceRowById('run_guard_ok');
            expect(JSON.parse(row?.metadata_json ?? '{}').staleReason).toBe('worker-lost: pid 1 not alive');
            adapter.close();
        });

        test('refuses a row that settled into another status (the race fence)', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_guard_done', 'done');

            await dao.mergeMetadataIfStatus('run_guard_done', { staleReason: 'worker-lost: pid 1 not alive' }, [
                'interrupted',
            ]);

            // The terminal row keeps its own metadata: a late reason never lands on a settled run.
            const row = await dao.traceRowById('run_guard_done');
            expect(JSON.parse(row?.metadata_json ?? '{}').staleReason).toBeUndefined();
            expect(row?.status).toBe('done');
            adapter.close();
        });

        test('an empty status set refuses every write', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await insertRun(adapter, 'run_guard_empty', 'interrupted');

            await dao.mergeMetadataIfStatus('run_guard_empty', { staleReason: 'x' }, []);

            expect(
                JSON.parse((await dao.traceRowById('run_guard_empty'))?.metadata_json ?? '{}').staleReason,
            ).toBeUndefined();
            adapter.close();
        });

        test('traceRowById carries the recorded pid (one read for the worker probe)', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ status: 'running' });
            await dao.setPid(run.id, 4242);

            expect((await dao.traceRowById(run.id))?.pid).toBe(4242);
            adapter.close();
        });
    });

    describe('trace queries', () => {
        test('traceRows returns runs matching status filter', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const r1 = await dao.open({ agent: 'pi', status: 'running' });
            await dao.open({ agent: 'claude', status: 'done' });

            const rows = await dao.traceRows({ status: 'running', limit: 10 });
            expect(rows.length).toBeGreaterThanOrEqual(1);
            expect(rows.some((r) => r.id === r1.id)).toBe(true);
            adapter.close();
        });

        test('traceRows filters by workflow when specified', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, created_at, updated_at)
                 VALUES ('run_wf', 'deploy', 'state-machine', 'running', 0, 0, 0)`,
            );

            const rows = await dao.traceRows({ workflow: 'deploy', limit: 10 });
            expect(rows.length).toBe(1);
            expect(rows[0]?.id).toBe('run_wf');
            adapter.close();
        });

        test('traceRows applies limit', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await dao.open({ agent: 'pi' });
            await dao.open({ agent: 'pi' });

            const rows = await dao.traceRows({ limit: 1 });
            expect(rows.length).toBe(1);
            adapter.close();
        });

        test('traceRows projects agent and supports exclusive keyset before (task 0373)', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, agent, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES
                   ('run_a', 'pipe', 'state-machine', 'done', 'omp', '2026-07-01T10:00:00.000Z', '2026-07-01T10:01:00.000Z', '{}', 1, 1),
                   ('run_b', 'pipe', 'state-machine', 'done', 'pi', '2026-07-01T11:00:00.000Z', '2026-07-01T11:01:00.000Z', '{}', 2, 2),
                   ('run_c', 'pipe', 'state-machine', 'running', 'claude', '2026-07-01T12:00:00.000Z', NULL, '{}', 3, 3)`,
            );

            const first = await dao.traceRows({ limit: 1 });
            expect(first).toHaveLength(1);
            const head = first[0];
            expect(head?.id).toBe('run_c');
            expect(head?.agent).toBe('claude');
            expect(head).toBeDefined();

            const next = await dao.traceRows({
                limit: 10,
                before: { started_at: head?.started_at ?? '', id: head?.id ?? '' },
            });
            expect(next.map((r) => r.id)).toEqual(['run_b', 'run_a']);
            expect(next[0]?.agent).toBe('pi');
            adapter.close();
        });

        // 1326 R1/R2: `since` selects instants, so a local-offset bound and its UTC equivalent
        // admit the same rows, and a seconds-only `started_at` inside the window is selected.
        // The old TEXT predicate put `2026-11-08T05:00:00Z` after the `-08:00` upper bound.
        test('traceRows `since` selects instants across offset form and stored precision', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            await adapter.run(
                `INSERT INTO runs (id, workflow_name, mode, status, agent, started_at, metadata_json, created_at, updated_at)
                 VALUES
                   ('run_shifted', 'pipe', 'state-machine', 'done', 'pi', '2026-11-07T05:00:00.000Z', '{}', 1, 1),
                   ('run_inside_ms', 'pipe', 'state-machine', 'done', 'pi', '2026-11-08T10:00:00.000Z', '{}', 2, 2),
                   ('run_inside_seconds', 'pipe', 'state-machine', 'done', 'pi', '2026-11-08T11:00:00Z', '{}', 3, 3),
                   ('run_legacy_numeric', 'pipe', 'state-machine', 'done', 'pi', 0, '{}', 4, 4)`,
            );

            // 2026-11-08 local day in America/Los_Angeles (PST, UTC-8), both bound forms.
            const offsetForm = await dao.traceRows({
                since: '2026-11-08T00:00:00.000-08:00',
                limit: 10,
            });
            const utcForm = await dao.traceRows({ since: '2026-11-08T08:00:00.000Z', limit: 10 });

            expect(offsetForm.map((r) => r.id).sort()).toEqual(['run_inside_ms', 'run_inside_seconds']);
            expect(utcForm.map((r) => r.id).sort()).toEqual(offsetForm.map((r) => r.id).sort());
            adapter.close();
        });

        test('traceRowById returns run-level fields', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const ws = await new WorkspaceDao(adapter).add({ name: 'test-ws', root: '/tmp/test' });
            const run = await dao.open({ workspaceId: ws.id, agent: 'pi', status: 'running' });

            const row = await dao.traceRowById(run.id);
            expect(row).toBeDefined();
            expect(row?.id).toBe(run.id);
            expect(row?.status).toBe('running');
            expect(row?.workflow_name).toBeDefined();
            expect(row?.agent).toBe('pi');
            adapter.close();
        });

        test('traceRowById returns undefined for missing run', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const row = await dao.traceRowById('run_nonexistent');
            // queryFirst returns undefined for no row (SQLite null → undefined).
            expect(row).toBeUndefined();
            adapter.close();
        });
    });

    describe('metadata and pid', () => {
        test('stampMetadata writes and persists JSON metadata', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });

            await dao.stampMetadata(run.id, { dryRun: true, version: 2 });

            const found = await dao.findById(run.id);
            const meta = JSON.parse(found?.metadataJson ?? '{}');
            expect(meta.dryRun).toBe(true);
            expect(meta.version).toBe(2);
            adapter.close();
        });

        test('mergeMetadata merges patch and preserves existing keys', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });

            await dao.mergeMetadata(run.id, { dryRun: true, unknownKey: 'custom-val' });
            await dao.mergeMetadata(run.id, { definitionDigest: 'sha256:abcd' });
            await dao.stampFailureReason(run.id, 'no-passing-transition');

            const found = await dao.findById(run.id);
            const meta = JSON.parse(found?.metadataJson ?? '{}');
            expect(meta).toEqual({
                dryRun: true,
                unknownKey: 'custom-val',
                definitionDigest: 'sha256:abcd',
                failureReason: 'no-passing-transition',
            });
            adapter.close();
        });

        test('stampFailureReason merges with existing metadata', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });
            await dao.stampMetadata(run.id, { dryRun: true });

            await dao.stampFailureReason(run.id, 'no-passing-transition');

            const row = await dao.traceRowById(run.id);
            expect(JSON.parse(row?.metadata_json ?? '{}')).toEqual({
                dryRun: true,
                failureReason: 'no-passing-transition',
            });
            adapter.close();
        });

        test('setPid and getPid round-trip', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });

            await dao.setPid(run.id, 12345);

            const pid = await dao.getPid(run.id);
            expect(pid).toBe(12345);
            adapter.close();
        });

        test('getPid returns null for unset pid', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });

            const pid = await dao.getPid(run.id);
            expect(pid).toBeNull();
            adapter.close();
        });

        test('setPid accepts null to clear', async () => {
            const adapter = await setup();
            const dao = new RunDao(adapter);
            const run = await dao.open({ agent: 'pi' });
            await dao.setPid(run.id, 12345);
            await dao.setPid(run.id, null);

            const pid = await dao.getPid(run.id);
            expect(pid).toBeNull();
            adapter.close();
        });
    });
});

describe('RunDao.runsWithExternalJobs (D93 R1)', () => {
    test('returns only rows whose metadata carries an externalJobs map', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const dao = new RunDao(adapter);
            const withJobs = await dao.open({ status: 'running' });
            const withoutJobs = await dao.open({});
            await dao.mergeMetadata(withJobs.id, {
                externalJobs: { 'render:job': { node: 'render', id: 'job', state: 'running' } },
            });
            await dao.mergeMetadata(withoutJobs.id, { hostPauses: [] });

            const rows = await dao.runsWithExternalJobs();
            expect(rows.map((row) => row.id)).toEqual([withJobs.id]);
            expect(rows[0]?.status).toBe('running');
        } finally {
            adapter.close();
        }
    });

    test('an empty or malformed metadata_json is skipped, not an error', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const dao = new RunDao(adapter);
            const empty = await dao.open({});
            await adapter.run("UPDATE runs SET metadata_json = '' WHERE id = ?1", empty.id);
            expect(await dao.runsWithExternalJobs()).toEqual([]);
        } finally {
            adapter.close();
        }
    });
});

describe('RunDao.failPausedRun (D94 R2)', () => {
    test('fails a paused run with the reason and reports the transition', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const dao = new RunDao(adapter);
            const run = await dao.open({ status: 'paused' });
            expect(await dao.failPausedRun(run.id, 'external job j-1 failed')).toBe(true);
            const row = await dao.traceRowById(run.id);
            expect(row?.status).toBe('failed');
            expect(row?.terminal_reason).toContain('j-1');
        } finally {
            adapter.close();
        }
    });

    test('a non-paused run keeps its own outcome (CAS)', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const dao = new RunDao(adapter);
            const running = await dao.open({ status: 'running' });
            const done = await dao.open({ status: 'done' });
            expect(await dao.failPausedRun(running.id, 'nope')).toBe(false);
            expect(await dao.failPausedRun(done.id, 'nope')).toBe(false);
            expect((await dao.traceRowById(running.id))?.status).toBe('running');
            expect((await dao.traceRowById(done.id))?.status).toBe('done');
        } finally {
            adapter.close();
        }
    });

    // 1765: the wake claim is a conditional UPDATE — only one consumer's token can land.
    test('claims a waiting resource-preflight owner exactly once', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const dao = new RunDao(adapter);
            const run = await dao.open({ status: 'paused' });
            await dao.mergeMetadata(run.id, {
                resourcePreflight: { status: 'waiting', state: 'verify', generation: 2, owner: null },
            });
            const expected = { state: 'verify', generation: 2, owner: null };
            expect(await dao.claimResourcePreflightOwner(run.id, expected, 'token-a')).toBe(true);
            expect(await dao.claimResourcePreflightOwner(run.id, expected, 'token-b')).toBe(false);
            expect(await dao.claimResourcePreflightOwner(run.id, { ...expected, generation: 3 }, 'token-c')).toBe(
                false,
            );
            const after = JSON.parse((await dao.findById(run.id))?.metadataJson ?? '{}') as {
                resourcePreflight?: { owner?: string; status?: string; generation?: number };
            };
            expect(after.resourcePreflight).toMatchObject({ owner: 'token-a', status: 'waiting', generation: 2 });
        } finally {
            adapter.close();
        }
    });
});
