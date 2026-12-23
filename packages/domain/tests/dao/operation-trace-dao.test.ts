import { describe, expect, test } from 'bun:test';
import { createMigratedDb, InboxDao, OperationTraceDao } from '../../src';

describe('OperationTraceDao', () => {
    test('reads only rows with an operation identity and their actions', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await db.run(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES ('r-op', 'task-pipeline', 'done', 10, 20, '{"operation":{"operationId":"op-1"}}', 1, 1)`,
            );
            await db.run(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES ('r-old', 'task-pipeline', 'done', 10, 20, '{}', 1, 1)`,
            );
            await db.run(
                `INSERT INTO action_runs (id, run_id, node, kind, status, ok, created_at, updated_at)
                 VALUES ('a1', 'r-op', 'implement', 'agent.run', 'done', 1, 5, 5)`,
            );
            await db.run(
                `INSERT INTO action_runs (id, run_id, node, kind, status, ok, created_at, updated_at)
                 VALUES ('a2', 'r-op', 'gate', 'shell', 'failed', 0, 6, 6)`,
            );
            await db.run(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES ('r-first', 'task-pipeline', 'done', 5, 20, '{"operation":{"operationId":"op-1"}}', 1, 1)`,
            );
            const dao = new OperationTraceDao(db);
            const runs = await dao.runsWithOperation();
            expect(runs.map((row) => row.id)).toEqual(['r-first', 'r-op']);
            expect((await dao.runById('r-old'))?.status).toBe('done');
            expect((await dao.actionRowsByRunId('r-op')).map((row) => row.id)).toEqual(['a1', 'a2']);
            expect(await dao.coordinationRows()).toEqual([]);
            expect(await new InboxDao(db).rowsWithOperation()).toEqual([]);
        } finally {
            await db.close();
        }
    });
});
