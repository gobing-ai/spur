import { describe, expect, test } from 'bun:test';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { roleTokenSummary } from '../../src/analytics/role-tokens';
import {
    applyCliMigrations,
    CoordinationRunDao,
    PlanningEventDao,
    RunSessionDao,
    SystemEventDao,
    TaskRunLinkDao,
} from '../../src/index';

/**
 * How a ledger read can fail, and what each caller must see:
 *   1. The table does not exist yet (fresh or unmigrated project): an empty result, never a throw.
 *   2. The table exists but the query fails (schema skew, corruption): the error propagates.
 *      Reading that as "empty" would report lost history as no history.
 */
const SINCE = '2026-07-04T00:00:00.000Z';
const UNTIL = '2026-07-04T01:00:00.000Z';
const WINDOW = { since: SINCE, until: UNTIL };
const ZERO_KPIS = { window: WINDOW, totalEvents: 0, errorEventCount: 0, warningEventCount: 0 };

interface ReadCase {
    name: string;
    tables: string[];
    read: (db: DbAdapter) => Promise<unknown>;
    empty: unknown;
}

const planning = (db: DbAdapter) => new PlanningEventDao(db);
const links = (db: DbAdapter) => new TaskRunLinkDao(db);
const runs = (db: DbAdapter) => new CoordinationRunDao(db);
const sessions = (db: DbAdapter) => new RunSessionDao(db);
const events = (db: DbAdapter) => new SystemEventDao(db);

const CASES: ReadCase[] = [
    {
        name: 'planning listByEntity',
        tables: ['planning_events'],
        read: (db) => planning(db).listByEntity('task', '0001', 5),
        empty: [],
    },
    { name: 'planning listAll', tables: ['planning_events'], read: (db) => planning(db).listAll(5), empty: [] },
    {
        name: 'planning countByEntity',
        tables: ['planning_events'],
        read: (db) => planning(db).countByEntity('task', '0001'),
        empty: 0,
    },
    { name: 'links listByWbs', tables: ['task_run_links'], read: (db) => links(db).listByWbs('0001', 5), empty: [] },
    { name: 'links listByRun', tables: ['task_run_links'], read: (db) => links(db).listByRun('r1', 5), empty: [] },
    {
        name: 'links listByRunIds',
        tables: ['task_run_links'],
        read: (db) => links(db).listByRunIds(['r1'], 5),
        empty: new Map([['r1', []]]),
    },
    {
        name: 'links listWithRunsByWbsBatch',
        tables: ['task_run_links'],
        read: (db) => links(db).listWithRunsByWbsBatch(['0001'], 5),
        empty: new Map([['0001', []]]),
    },
    {
        name: 'runs listByParentRunId',
        tables: ['coordination_runs'],
        read: (db) => runs(db).listByParentRunId('r1'),
        empty: [],
    },
    { name: 'runs getByRunId', tables: ['coordination_runs'], read: (db) => runs(db).getByRunId('r1'), empty: null },
    {
        name: 'runs reapOrphanedRunning',
        tables: ['coordination_runs'],
        read: (db) => runs(db).reapOrphanedRunning('coder', UNTIL),
        empty: [],
    },
    {
        name: 'runs getLatestBySpecId',
        tables: ['coordination_runs'],
        read: (db) => runs(db).getLatestBySpecId('coder'),
        empty: null,
    },
    {
        name: 'runs maxGeneration',
        tables: ['coordination_runs'],
        read: (db) => runs(db).maxGeneration('coder'),
        empty: null,
    },
    {
        name: 'sessions getByRunId',
        tables: ['history_run_session'],
        read: (db) => sessions(db).getByRunId('r1'),
        empty: [],
    },
    {
        name: 'sessions getBySession',
        tables: ['history_run_session'],
        read: (db) => sessions(db).getBySession('pi', 's1'),
        empty: [],
    },
    {
        name: 'sessions listRunSources',
        tables: ['history_run_session'],
        read: (db) => sessions(db).listRunSources(),
        empty: [],
    },
    {
        name: 'sessions observeImportedSessions',
        tables: ['history_message', 'history_run_session'],
        read: (db) =>
            sessions(db).observeImportedSessions({
                runId: 'r1',
                source: 'pi',
                sourceFilePrefix: '/runs/r1/',
                resolvedAt: UNTIL,
            }),
        empty: undefined,
    },
    {
        name: 'sessions alignMessageProvenance',
        tables: ['history_message', 'history_run_session'],
        read: (db) => sessions(db).alignMessageProvenance(),
        empty: undefined,
    },
    { name: 'events query', tables: ['system_events'], read: (db) => events(db).query(), empty: [] },
    {
        name: 'events countByPrefix',
        tables: ['system_events'],
        read: (db) => events(db).countByPrefix({ since: SINCE }),
        empty: [],
    },
    { name: 'events latestSequence', tables: ['system_events'], read: (db) => events(db).latestSequence(), empty: 0 },
    {
        name: 'events routingSummary',
        tables: ['system_events'],
        read: (db) => events(db).routingSummary(WINDOW),
        empty: { window: WINDOW, pairs: [] },
    },
    {
        name: 'events decisionSummary',
        tables: ['system_events'],
        read: (db) => events(db).decisionSummary(),
        empty: [],
    },
    {
        name: 'events eventSummaryKpis',
        tables: ['system_events'],
        read: (db) => events(db).eventSummaryKpis(WINDOW),
        empty: ZERO_KPIS,
    },
    {
        name: 'roleTokenSummary',
        tables: ['system_events'],
        read: (db) => roleTokenSummary(db, WINDOW),
        empty: { window: WINDOW, roles: [] },
    },
];

async function withDb(prepare: (db: DbAdapter) => Promise<unknown>, body: (db: DbAdapter) => Promise<void>) {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    try {
        await prepare(db);
        await body(db);
    } finally {
        db.close();
    }
}

describe('ledger reads when the query cannot run', () => {
    for (const { name, tables, read, empty } of CASES) {
        test(`${name}: an unmigrated database reads as empty`, async () => {
            await withDb(
                async () => {},
                async (db) => expect(await read(db)).toEqual(empty as never),
            );
        });

        test(`${name}: a table with the wrong columns is an error, not an empty result`, async () => {
            await withDb(
                async (db) => {
                    await applyCliMigrations(db);
                    for (const table of tables) {
                        await db.run(`DROP TABLE ${table}`);
                        await db.run(`CREATE TABLE ${table} (unrelated TEXT)`);
                    }
                },
                async (db) => {
                    await expect(read(db)).rejects.toThrow(/no such column|has no column/);
                },
            );
        });
    }
});

test('roleTokenSummary without a window reads recent runs and not older ones', async () => {
    await withDb(applyCliMigrations, async (db) => {
        const payload_json = JSON.stringify({ data: { routing: { role: 'coder', executor: 'pi' } } });
        const invoke = (id: string, occurred_at: string) =>
            events(db).insert({ id, event_name: 'agent.invoke.start', occurred_at, payload_json, run_id: id });
        await invoke('recent', new Date(Date.now() - 60_000).toISOString());
        await invoke('ancient', '2020-01-01T00:00:00.000Z');
        expect((await roleTokenSummary(db)).roles).toMatchObject([{ role: 'coder', totalRuns: 1 }]);
    });
});

describe('eventSummary windows', () => {
    test('a reversed or unparseable window reads as zero events, not a query over everything', async () => {
        await withDb(applyCliMigrations, async (db) => {
            const dao = events(db);
            await dao.insert({ id: 'e1', event_name: 'task.done', occurred_at: SINCE, payload_json: '{}' });
            for (const window of [
                { since: UNTIL, until: SINCE },
                { since: 'not-a-date', until: UNTIL },
            ]) {
                expect(await dao.eventSummary(window)).toMatchObject({ totalEvents: 0, eventVolumeBuckets: [] });
                expect(await dao.eventSummaryKpis(window)).toMatchObject({ totalEvents: 0 });
            }
        });
    });

    test('every window size stays within 240 buckets and keeps the event', async () => {
        await withDb(applyCliMigrations, async (db) => {
            const dao = events(db);
            await dao.insert({ id: 'e1', event_name: 'task.done', occurred_at: SINCE, payload_json: '{}' });
            const start = Date.parse(SINCE);
            for (const hours of [1, 6, 24, 24 * 7, 24 * 30, 24 * 365]) {
                const until = new Date(start + hours * 3_600_000).toISOString();
                const { eventVolumeBuckets } = await dao.eventSummary({ since: SINCE, until });
                expect(eventVolumeBuckets.length).toBeLessThanOrEqual(240);
                expect(eventVolumeBuckets[0]?.total).toBe(1);
            }
        });
    });

    test('an unmigrated database keeps the empty buckets a chart needs', async () => {
        await withDb(
            async () => {},
            async (db) => {
                const summary = await events(db).eventSummary(WINDOW);
                expect(summary.totalEvents).toBe(0);
                expect(summary.eventVolumeBuckets).toHaveLength(60);
            },
        );
    });
});
