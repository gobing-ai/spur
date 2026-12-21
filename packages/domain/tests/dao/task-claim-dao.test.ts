import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { TaskClaimDao, type TaskClaimRow } from '../../src/dao/task-claim-dao';
import { applyCliMigrations } from '../../src/migrations';

/** Task 1656 R4: task_claims DAO (migration 0069) CRUD and per-project listing. */

async function setup() {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    return db;
}

function row(overrides: Partial<TaskClaimRow> = {}): TaskClaimRow {
    return {
        projectPath: '/p',
        wbs: '1001',
        ownerCallerId: 'operator',
        attemptToken: 'attempt-1',
        generation: 1,
        state: 'active',
        priorStatus: 'todo',
        expiresAt: 1_000,
        createdAt: 100,
        updatedAt: 100,
        ...overrides,
    };
}

describe('TaskClaimDao', () => {
    test('put/get/delete round-trips one row per (project, WBS) and upserts', async () => {
        const db = await setup();
        try {
            const dao = new TaskClaimDao(db);
            expect(await dao.get('/p', '1001')).toBeUndefined();
            await dao.put(row());
            expect(await dao.get('/p', '1001')).toEqual({ ...row(), expiresAt: 1000 });
            await dao.put(row({ state: 'released', updatedAt: 200 }));
            const updated = await dao.get('/p', '1001');
            expect(updated?.state).toBe('released');
            expect(updated?.updatedAt).toBe(200);
            await dao.put(row({ projectPath: '/q' }));
            expect((await dao.get('/q', '1001'))?.projectPath).toBe('/q');
            await dao.delete('/p', '1001');
            expect(await dao.get('/p', '1001')).toBeUndefined();
            expect(await dao.get('/q', '1001')).toBeDefined();
        } finally {
            await db.close();
        }
    });

    test('listByProject returns only that project ordered by WBS', async () => {
        const db = await setup();
        try {
            const dao = new TaskClaimDao(db);
            await dao.put(row({ wbs: '1003' }));
            await dao.put(row({ wbs: '1001' }));
            await dao.put(row({ wbs: '1002', projectPath: '/other' }));
            expect((await dao.listByProject('/p')).map((item) => item.wbs)).toEqual(['1001', '1003']);
        } finally {
            await db.close();
        }
    });
});
