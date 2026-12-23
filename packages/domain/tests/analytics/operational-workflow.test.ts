import { describe, expect, test } from 'bun:test';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { operationalWorkflowSummary } from '../../src/analytics/operational-workflow';
import { applyCliMigrations, SystemEventDao } from '../../src/index';

/**
 * Task 1668 — operational workflow aggregation over the durable `runs` table.
 *
 * Runs are seeded as raw durable rows (the PK guarantees one row per run id); duplicate
 * lifecycle events are seeded into `system_events` to prove they never add volume.
 */

async function setupDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

const T0 = '2026-11-17T10:00:00.000Z';
const T5 = '2026-11-17T10:05:00.000Z';
const T20 = '2026-11-17T10:20:00.000Z';
const T0_MS = Date.parse(T0);
const T5_MS = Date.parse(T5);

interface SeedRun {
    id: string;
    workflowName?: string | null;
    status: string;
    startedAt: number | string;
    completedAt?: number | string | null;
    metadataJson?: string;
    externalKey?: string;
}

async function seedRun(db: DbAdapter, run: SeedRun): Promise<void> {
    await db.run(
        `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, external_key)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        run.id,
        run.workflowName ?? null,
        run.status,
        run.startedAt,
        run.completedAt ?? null,
        run.metadataJson ?? '{}',
        run.externalKey ?? null,
    );
}

function at(seconds: number): number {
    return T0_MS + seconds * 1000;
}

async function emitLifecycleEvent(db: DbAdapter, id: string, name: string, runId: string, offsetSeconds: number) {
    await new SystemEventDao(db).insert({
        id,
        event_name: name,
        occurred_at: new Date(at(offsetSeconds)).toISOString(),
        actor: null,
        payload_json: JSON.stringify({
            schemaVersion: 2,
            data: { runId, workflowName: 'task-pipeline' },
            context: {},
            presentation: {},
        }),
        run_id: runId,
        entity_kind: null,
        entity_id: null,
        sequence: null,
    });
}

describe('operationalWorkflowSummary (1668 R1/R2/R3/R4)', () => {
    // Failure modes: names leak between buckets (shared map), split does not add up to `total`,
    // unnamed runs are dropped, quiet buckets lack the map.
    test('splits each bucket by workflow name, adding up to the bucket total', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'a1', workflowName: 'wf-alpha', status: 'done', startedAt: at(10) });
            await seedRun(db, { id: 'a2', workflowName: 'wf-alpha', status: 'failed', startedAt: at(20) });
            await seedRun(db, { id: 'b1', workflowName: 'wf-beta', status: 'running', startedAt: at(30) });
            await seedRun(db, { id: 'n1', workflowName: null, status: 'done', startedAt: at(70) });
            const { buckets } = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(buckets.map((bucket) => bucket.byWorkflow)).toEqual([
                { 'wf-alpha': 2, 'wf-beta': 1 },
                { unknown: 1 },
                {},
                {},
                {},
            ]);
        } finally {
            await db.close();
        }
    });

    // Failure modes: the link join duplicates a run, the link overrides the run's own key,
    // a run with neither gets a guessed subject.
    test('names the related object from external_key, else the newest task link, else null', async () => {
        const db = await setupDb();
        try {
            const link = (id: string, wbs: string, runId: string, createdAt: string) =>
                db.run(
                    'INSERT INTO task_run_links (id, wbs, run_id, kind, created_at) VALUES (?, ?, ?, ?, ?)',
                    id,
                    wbs,
                    runId,
                    'pipeline',
                    createdAt,
                );
            await seedRun(db, { id: 'keyed', status: 'done', startedAt: at(10), externalKey: 'feature:F12' });
            await seedRun(db, { id: 'linked', status: 'done', startedAt: at(20) });
            await seedRun(db, { id: 'bare', status: 'done', startedAt: at(30) });
            await link('l1', '0001', 'keyed', T0);
            await link('l2', '0002', 'linked', T0);
            await link('l3', '0003', 'linked', T5);
            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.totals.total).toBe(3);
            expect(summary.recentRuns.map((run) => [run.id, run.relatedTo])).toEqual([
                ['bare', null],
                ['linked', 'task:0003'],
                ['keyed', 'feature:F12'],
            ]);
        } finally {
            await db.close();
        }
    });

    // Failure modes: a stored link loses to workflow vars, malformed snapshot JSON fails the whole
    // query, empty-string vars yield "task:", an unparseable task list is shown raw.
    test('falls back to the task or feature the run was started with', async () => {
        const db = await setupDb();
        try {
            const state = (runId: string, dataJson: string) =>
                db.run(
                    'INSERT INTO workflow_states (id, run_id, state, data_json) VALUES (?, ?, ?, ?)',
                    `${runId}:s`,
                    runId,
                    'start',
                    dataJson,
                );
            const seeds: Array<[string, string, string | null]> = [
                ['wbs', '{"effectiveVars":{"wbs":"1682","featureId":"J95"}}', 'task:1682'],
                ['feature', '{"effectiveVars":{"wbs":"","feature":"J95","tasks":"[\\"1666\\"]"}}', 'feature:J95'],
                ['feature-id', '{"effectiveVars":{"featureId":"A88"}}', 'feature:A88'],
                ['tasks', '{"effectiveVars":{"feature":"","tasks":"[\\"1669\\", \\"1670\\"]"}}', 'task:1669, 1670'],
                ['bad-tasks', '{"effectiveVars":{"tasks":"all open"}}', null],
                ['bad-json', '{oops', null],
                ['no-vars', '{}', null],
            ];
            for (const [id, dataJson] of seeds) {
                await seedRun(db, { id, status: 'done', startedAt: at(10) });
                await state(id, dataJson);
            }
            await seedRun(db, { id: 'keyed', status: 'done', startedAt: at(10), externalKey: 'feature:F12' });
            await state('keyed', '{"effectiveVars":{"wbs":"9999"}}');
            const { recentRuns } = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(Object.fromEntries(recentRuns.map((run) => [run.id, run.relatedTo]))).toEqual({
                ...Object.fromEntries(seeds.map(([id, , expected]) => [id, expected])),
                keyed: 'feature:F12',
            });
        } finally {
            await db.close();
        }
    });

    // Failure modes: malformed metadata fails the whole query, an empty id yields "feature:".
    test('reads the feature a verification pass recorded in run metadata', async () => {
        const db = await setupDb();
        try {
            const seeds: Array<[string, string, string | null]> = [
                ['verified', '{"featureId":"J95"}', 'feature:J95'],
                ['empty', '{"featureId":""}', null],
                ['bad', '{oops', null],
            ];
            for (const [id, metadataJson] of seeds) {
                await seedRun(db, { id, status: 'done', startedAt: at(10), metadataJson });
            }
            const { recentRuns } = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(Object.fromEntries(recentRuns.map((run) => [run.id, run.relatedTo]))).toEqual(
                Object.fromEntries(seeds.map(([id, , expected]) => [id, expected])),
            );
        } finally {
            await db.close();
        }
    });

    // Fleet members run under a generated `spur-member-<runId>` name, one name per run.
    test('counts one-off member workflows as one "spur-member" workflow', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'm1', workflowName: 'spur-member-aaa', status: 'done', startedAt: at(10) });
            await seedRun(db, { id: 'm2', workflowName: 'spur-member-bbb', status: 'failed', startedAt: at(20) });
            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.workflows.map((row) => [row.workflowName, row.total])).toEqual([['spur-member', 2]]);
            expect(summary.buckets[0]?.byWorkflow).toEqual({ 'spur-member': 2 });
        } finally {
            await db.close();
        }
    });

    test('counts each unique run id once under its workflow name and current outcome', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, {
                id: 'run-1',
                workflowName: 'wf-alpha',
                status: 'done',
                startedAt: at(10),
                completedAt: at(40),
            });
            await seedRun(db, {
                id: 'run-2',
                workflowName: 'wf-alpha',
                status: 'failed',
                startedAt: at(70),
                completedAt: at(100),
            });
            await seedRun(db, {
                id: 'run-3',
                workflowName: 'wf-alpha',
                status: 'cancelled',
                startedAt: at(130),
                completedAt: at(133),
            });
            await seedRun(db, {
                id: 'run-4',
                workflowName: 'wf-alpha',
                status: 'running',
                startedAt: at(190),
            });
            await seedRun(db, {
                id: 'run-5',
                workflowName: 'wf-beta',
                status: 'paused',
                startedAt: at(200),
                // A paused row can carry a stale completed_at; only terminal rows are measured.
                completedAt: at(205),
            });
            await seedRun(db, { id: 'run-6', workflowName: 'wf-beta', status: 'interrupted', startedAt: at(210) });
            await seedRun(db, { id: 'run-7', workflowName: 'wf-beta', status: 'pending', startedAt: at(220) });
            await seedRun(db, { id: 'run-8', workflowName: null, status: 'mystery', startedAt: at(230) });
            await seedRun(db, {
                id: 'run-9',
                workflowName: '',
                status: 'done',
                startedAt: at(240),
                completedAt: at(250),
            });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });

            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 60_000 });
            expect(summary.totals).toMatchObject({
                done: 2,
                failed: 1,
                cancelled: 1,
                nonterminal: 5,
                total: 9,
                durationUnmeasured: 5,
                nonterminalStates: { running: 1, paused: 1, interrupted: 1, pending: 1, unknown: 1 },
            });
            // Measured terminal durations: 30000, 30000, 3000, 10000.
            expect(summary.totals.avgDurationMs).toBe(18_250);
            expect(summary.totals.p95DurationMs).toBe(30_000);

            expect(summary.buckets).toHaveLength(5);
            expect(summary.buckets.map((bucket) => bucket.timestamp)).toEqual([
                '2026-11-17T10:00:00.000Z',
                '2026-11-17T10:01:00.000Z',
                '2026-11-17T10:02:00.000Z',
                '2026-11-17T10:03:00.000Z',
                '2026-11-17T10:04:00.000Z',
            ]);
            expect(summary.buckets[0]).toMatchObject({ done: 1, total: 1 });
            expect(summary.buckets[1]).toMatchObject({ failed: 1, total: 1 });
            expect(summary.buckets[2]).toMatchObject({ cancelled: 1, total: 1 });
            expect(summary.buckets[3]).toMatchObject({ nonterminal: 5, total: 5 });
            expect(summary.buckets[4]).toMatchObject({ done: 1, total: 1 });

            expect(summary.workflows.map((row) => row.workflowName)).toEqual(['wf-alpha', 'wf-beta', 'unknown']);
            expect(summary.workflows[0]).toMatchObject({
                workflowName: 'wf-alpha',
                done: 1,
                failed: 1,
                cancelled: 1,
                nonterminal: 1,
                total: 4,
                avgDurationMs: 21_000,
                p95DurationMs: 30_000,
                durationUnmeasured: 1,
                lastStartedAt: new Date(at(190)).toISOString(),
            });
            expect(summary.workflows[1]).toMatchObject({
                workflowName: 'wf-beta',
                done: 0,
                failed: 0,
                cancelled: 0,
                nonterminal: 3,
                total: 3,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 3,
                lastStartedAt: new Date(at(220)).toISOString(),
            });
            expect(summary.workflows[2]).toMatchObject({
                workflowName: 'unknown',
                done: 1,
                nonterminal: 1,
                total: 2,
                avgDurationMs: 10_000,
                p95DurationMs: 10_000,
                durationUnmeasured: 1,
                lastStartedAt: new Date(at(240)).toISOString(),
            });

            const recent = new Map(summary.recentRuns.map((run) => [run.id, run]));
            expect(summary.recentRuns).toHaveLength(9);
            expect(summary.recentRuns[0]?.id).toBe('run-9');
            expect(recent.get('run-1')).toEqual({
                id: 'run-1',
                workflowName: 'wf-alpha',
                status: 'done',
                outcome: 'success',
                startedAt: new Date(at(10)).toISOString(),
                completedAt: new Date(at(40)).toISOString(),
                durationMs: 30_000,
                relatedTo: null,
            });
            expect(recent.get('run-2')?.outcome).toBe('failed');
            expect(recent.get('run-3')?.outcome).toBe('cancelled');
            expect(recent.get('run-4')).toMatchObject({
                status: 'running',
                outcome: 'nonterminal',
                completedAt: null,
                durationMs: null,
            });
            expect(recent.get('run-5')).toMatchObject({
                status: 'paused',
                outcome: 'nonterminal',
                completedAt: new Date(at(205)).toISOString(),
                durationMs: null,
            });
            expect(recent.get('run-8')).toMatchObject({
                workflowName: 'unknown',
                status: 'mystery',
                outcome: 'unknown',
                durationMs: null,
            });

            expect(summary.coverage.label).toContain('durable runs');
            expect(summary.coverage.notes.join(' ')).toContain('lifecycle events');
            expect(summary.coverage.notes.join(' ')).toContain('dry runs');
            expect(summary.retention.label).toContain('runs');
            expect(summary.retention.notes.join(' ')).toContain('completed_at');
        } finally {
            await db.close();
        }
    });

    test('duplicate lifecycle events and pause/resume updates never increase the run count', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, {
                id: 'run-resumed',
                workflowName: 'task-pipeline',
                status: 'paused',
                startedAt: at(20),
                completedAt: at(30),
            });
            // Adapter and engine both emit started/finalized events; paused runs finalize again.
            await emitLifecycleEvent(db, 'ev-1', 'workflow.run.started', 'run-resumed', 20);
            await emitLifecycleEvent(db, 'ev-2', 'workflow.run.finalized', 'run-resumed', 30);
            await emitLifecycleEvent(db, 'ev-3', 'workflow.run.started', 'run-resumed', 40);
            await emitLifecycleEvent(db, 'ev-4', 'workflow.run.finalized', 'run-resumed', 50);

            const paused = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(paused.totals).toMatchObject({ done: 0, failed: 0, cancelled: 0, nonterminal: 1, total: 1 });
            expect(paused.totals.nonterminalStates).toEqual({
                running: 0,
                paused: 1,
                interrupted: 0,
                pending: 0,
                unknown: 0,
            });

            // Resume keeps the same run id/row; only the current status counts.
            await db.run('UPDATE runs SET status = ?, completed_at = ? WHERE id = ?', 'done', at(90), 'run-resumed');
            const done = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(done.totals).toMatchObject({ done: 1, nonterminal: 0, total: 1 });
            expect(done.totals.nonterminalStates).toEqual({
                running: 0,
                paused: 0,
                interrupted: 0,
                pending: 0,
                unknown: 0,
            });
            expect(done.recentRuns.map((run) => run.outcome)).toEqual(['success']);
        } finally {
            await db.close();
        }
    });

    test('windows the run start time half-open [since, until) and excludes outside runs', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'at-since', status: 'done', startedAt: T0_MS, completedAt: T0_MS + 1000 });
            await seedRun(db, { id: 'at-until', status: 'done', startedAt: T5_MS, completedAt: T5_MS + 1000 });
            await seedRun(db, { id: 'before', status: 'done', startedAt: T0_MS - 1, completedAt: T0_MS + 500 });
            await seedRun(db, { id: 'after', status: 'done', startedAt: T5_MS + 1000, completedAt: T5_MS + 2000 });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.totals.total).toBe(1);
            expect(summary.recentRuns.map((run) => run.id)).toEqual(['at-since']);
            expect(summary.workflows.map((row) => row.workflowName)).toEqual(['unknown']);
        } finally {
            await db.close();
        }
    });

    test('excludes dry runs like eventSummary and tolerates malformed metadata and timestamps', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'real', status: 'done', startedAt: at(10), completedAt: at(20) });
            await seedRun(db, {
                id: 'dry-flag',
                status: 'done',
                startedAt: at(11),
                completedAt: at(21),
                metadataJson: JSON.stringify({ dryRun: true }),
            });
            await seedRun(db, {
                id: 'dry-num',
                status: 'failed',
                startedAt: at(12),
                completedAt: at(22),
                metadataJson: JSON.stringify({ dryRun: 1 }),
            });
            await seedRun(db, {
                id: 'not-dry',
                status: 'done',
                startedAt: at(13),
                completedAt: at(23),
                metadataJson: JSON.stringify({ dryRun: false }),
            });
            await seedRun(db, {
                id: 'malformed-meta',
                status: 'done',
                startedAt: at(14),
                completedAt: at(24),
                metadataJson: 'not-json',
            });
            await seedRun(db, {
                id: 'malformed-with-dry-word',
                status: 'done',
                startedAt: at(15),
                completedAt: at(25),
                metadataJson: 'not-json dryRun',
            });
            await seedRun(db, { id: 'malformed-started', status: 'done', startedAt: 'not-a-date' });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.totals.total).toBe(4);
            expect(summary.totals.done).toBe(4);
            expect(summary.recentRuns.map((run) => run.id).sort()).toEqual([
                'malformed-meta',
                'malformed-with-dry-word',
                'not-dry',
                'real',
            ]);
        } finally {
            await db.close();
        }
    });

    test('dense buckets use width-based sizing and stay within the 240-bucket cap', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'r1', status: 'done', startedAt: T0_MS, completedAt: T0_MS + 1000 });

            const twentyMinutes = await operationalWorkflowSummary(db, { since: T0, until: T20 });
            expect(twentyMinutes.window.bucketMs).toBe(60_000);
            expect(twentyMinutes.buckets).toHaveLength(20);
            expect(twentyMinutes.buckets[0]?.timestamp).toBe('2026-11-17T10:00:00.000Z');
            expect(twentyMinutes.buckets[1]?.timestamp).toBe('2026-11-17T10:01:00.000Z');
            expect(twentyMinutes.buckets[0]).toMatchObject({ done: 1, total: 1 });
            expect(twentyMinutes.buckets.slice(1).every((bucket) => bucket.total === 0)).toBe(true);

            const capped = await operationalWorkflowSummary(db, { since: T0, until: T20, bucketMs: 1000 });
            expect(capped.window.bucketMs).toBe(8000);
            expect(capped.buckets).toHaveLength(150);
            expect(capped.buckets.length).toBeLessThanOrEqual(240);
        } finally {
            await db.close();
        }
    });

    test('omitted since resolves the earliest retained non-dry run, or until when none', async () => {
        const db = await setupDb();
        try {
            const empty = await operationalWorkflowSummary(db, { until: T5 });
            expect(empty.window).toEqual({ since: T5, until: T5, bucketMs: 60_000 });
            expect(empty.totals.total).toBe(0);
            expect(empty.buckets).toEqual([]);
            expect(empty.workflows).toEqual([]);
            expect(empty.recentRuns).toEqual([]);

            await seedRun(db, {
                id: 'dry-earlier',
                status: 'done',
                startedAt: '2026-11-17T09:00:00.000Z',
                completedAt: '2026-11-17T09:00:05.000Z',
                metadataJson: JSON.stringify({ dryRun: true }),
            });
            await seedRun(db, {
                id: 'earliest-real',
                status: 'done',
                startedAt: '2026-11-17T09:30:00.000Z',
                completedAt: '2026-11-17T09:30:05.000Z',
            });
            await seedRun(db, { id: 'later', status: 'running', startedAt: at(60) });

            const summary = await operationalWorkflowSummary(db, { until: T5 });
            expect(summary.window.since).toBe('2026-11-17T09:30:00.000Z');
            expect(summary.window.until).toBe(T5);
            expect(summary.totals).toMatchObject({ done: 1, nonterminal: 1, total: 2 });
            expect(summary.recentRuns.map((run) => run.id)).toEqual(['later', 'earliest-real']);
        } finally {
            await db.close();
        }
    });

    test('invalid ranges return zero totals and empty arrays without querying, never throwing', async () => {
        const broken = {
            queryAll: async () => {
                throw new Error('should not query for an invalid range');
            },
        } as unknown as DbAdapter;
        for (const spec of [
            { since: 'not-a-date', until: T5 },
            { until: 'not-a-date' },
            { since: T5, until: T0 },
            { since: T0, until: T0 },
        ]) {
            const summary = await operationalWorkflowSummary(broken, spec);
            expect(summary.totals).toMatchObject({
                done: 0,
                failed: 0,
                cancelled: 0,
                nonterminal: 0,
                total: 0,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 0,
                nonterminalStates: { running: 0, paused: 0, interrupted: 0, pending: 0, unknown: 0 },
            });
            expect(summary.buckets).toEqual([]);
            expect(summary.workflows).toEqual([]);
            expect(summary.recentRuns).toEqual([]);
            expect(summary.coverage.notes.length).toBeGreaterThan(0);
            expect(summary.retention.notes.length).toBeGreaterThan(0);
        }
    });

    test('duration is measured only for terminal rows with completed_at >= started_at', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, { id: 'equal', status: 'done', startedAt: at(10), completedAt: at(10) });
            await seedRun(db, { id: 'valid', status: 'done', startedAt: at(20), completedAt: at(25) });
            await seedRun(db, { id: 'reversed', status: 'done', startedAt: at(30), completedAt: at(31) - 5000 });
            await seedRun(db, { id: 'missing', status: 'done', startedAt: at(40) });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.totals.done).toBe(4);
            expect(summary.totals.durationUnmeasured).toBe(2);
            expect(summary.totals.avgDurationMs).toBe(2500);
            expect(summary.totals.p95DurationMs).toBe(5000);

            const recent = new Map(summary.recentRuns.map((run) => [run.id, run]));
            expect(recent.get('equal')?.durationMs).toBe(0);
            expect(recent.get('valid')?.durationMs).toBe(5000);
            expect(recent.get('reversed')?.durationMs).toBeNull();
            expect(recent.get('missing')).toMatchObject({ completedAt: null, durationMs: null });
        } finally {
            await db.close();
        }
    });

    test('counts ISO-8601 text started_at/completed_at rows written by the workflow engine', async () => {
        const db = await setupDb();
        try {
            await seedRun(db, {
                id: 'engine-run',
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: '2026-11-17T10:00:00.000Z',
                completedAt: '2026-11-17T10:00:05.000Z',
            });
            await seedRun(db, {
                id: 'engine-running',
                workflowName: 'task-pipeline',
                status: 'running',
                startedAt: '2026-11-17T10:02:00.000Z',
                completedAt: null,
            });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.totals).toMatchObject({
                done: 1,
                nonterminal: 1,
                total: 2,
                avgDurationMs: 5000,
                p95DurationMs: 5000,
                durationUnmeasured: 1,
            });
            const recent = new Map(summary.recentRuns.map((run) => [run.id, run]));
            expect(recent.get('engine-run')).toMatchObject({
                startedAt: '2026-11-17T10:00:00.000Z',
                completedAt: '2026-11-17T10:00:05.000Z',
                durationMs: 5000,
                outcome: 'success',
            });
        } finally {
            await db.close();
        }
    });

    test('recentRuns is bounded to 50 in newest-first stable order with id descending ties', async () => {
        const db = await setupDb();
        try {
            for (let i = 0; i < 50; i++) {
                await seedRun(db, {
                    id: `run-${String(i).padStart(2, '0')}`,
                    status: 'done',
                    startedAt: at(i),
                    completedAt: at(i) + 1000,
                });
            }
            await seedRun(db, { id: 'run-tie-a', status: 'done', startedAt: at(60), completedAt: at(61) });
            await seedRun(db, { id: 'run-tie-b', status: 'done', startedAt: at(60), completedAt: at(61) });

            const summary = await operationalWorkflowSummary(db, { since: T0, until: T5 });
            expect(summary.recentRuns).toHaveLength(50);
            expect(summary.recentRuns.slice(0, 3).map((run) => run.id)).toEqual(['run-tie-b', 'run-tie-a', 'run-49']);
            expect(summary.recentRuns[summary.recentRuns.length - 1]?.id).toBe('run-02');
            expect(summary.totals.total).toBe(52);
        } finally {
            await db.close();
        }
    });

    test('database query failures propagate instead of reading as empty', async () => {
        const broken = {
            queryAll: async () => {
                throw new Error('runs unavailable');
            },
        } as unknown as DbAdapter;
        await expect(operationalWorkflowSummary(broken, { since: T0, until: T5 })).rejects.toThrow('runs unavailable');
        await expect(operationalWorkflowSummary(broken, { until: T5 })).rejects.toThrow('runs unavailable');
    });
});

test('a start time stored in epoch seconds lands on its real date (1681 R10)', async () => {
    const db = await setupDb();
    try {
        await seedRun(db, { id: 'secs', workflowName: 'wf', status: 'done', startedAt: Math.floor(T0_MS / 1000) });
        const summary = await operationalWorkflowSummary(db, { until: new Date(T0_MS + 60_000).toISOString() });
        expect(summary.recordedSince).toBe(new Date(Math.floor(T0_MS / 1000) * 1000).toISOString());
        expect(summary.totals.total).toBe(1);
    } finally {
        await db.close();
    }
});
