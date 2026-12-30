import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { WorkerPullClaimDao, type WorkerPullClaimRow } from '../../src/dao/worker-pull-claim-dao';
import { applyCliMigrations } from '../../src/migrations';

/** Task 1656 R3: worker_pull_claims DAO (migration 0070) CRUD, active listings and member scoping. */

async function setup() {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    return db;
}

function row(overrides: Partial<WorkerPullClaimRow> = {}): WorkerPullClaimRow {
    return {
        projectPath: '/p',
        taskId: 'msg-1',
        memberId: 'hub-coder',
        ownerCallerId: 'worker-1',
        attemptToken: 'attempt-1',
        attempts: 1,
        state: 'active',
        outcome: null,
        artifactsJson: null,
        messageJson: '{"id":"msg-1"}',
        expiresAt: 1_000,
        createdAt: 100,
        updatedAt: 100,
        dispatchIntentJson: null,
        providerBindingJson: null,
        waitingJson: null,
        quarantineJson: null,
        ...overrides,
    };
}

describe('WorkerPullClaimDao', () => {
    test('put/getByTask round-trips and upserts state transitions', async () => {
        const db = await setup();
        try {
            const dao = new WorkerPullClaimDao(db);
            expect(await dao.getByTask('/p', 'msg-1')).toBeUndefined();
            await dao.put(row());
            expect(await dao.getByTask('/p', 'msg-1')).toEqual(row());
            await dao.put(row({ state: 'completed', outcome: 'completed', artifactsJson: '["a"]', updatedAt: 300 }));
            const settled = await dao.getByTask('/p', 'msg-1');
            expect(settled?.state).toBe('completed');
            expect(settled?.outcome).toBe('completed');
            expect(settled?.artifactsJson).toBe('["a"]');
            expect(settled?.createdAt).toBe(100);
            expect(settled?.updatedAt).toBe(300);
        } finally {
            await db.close();
        }
    });

    test('lists active claims per member and per project, never settled or foreign ones', async () => {
        const db = await setup();
        try {
            const dao = new WorkerPullClaimDao(db);
            await dao.put(row({ taskId: 'msg-old', expiresAt: 200 }));
            await dao.put(row({ taskId: 'msg-new', expiresAt: 400 }));
            await dao.put(row({ taskId: 'msg-done', state: 'completed' }));
            await dao.put(row({ taskId: 'msg-other-member', memberId: 'hub-reviewer' }));
            await dao.put(row({ taskId: 'msg-other-project', projectPath: '/q' }));

            expect((await dao.listActiveByMember('/p', 'hub-coder')).map((item) => item.taskId)).toEqual([
                'msg-old',
                'msg-new',
            ]);
            expect((await dao.listActive('/p')).map((item) => item.taskId)).toEqual([
                'msg-old',
                'msg-new',
                'msg-other-member',
            ]);
            expect((await dao.listActive('/q')).map((item) => item.taskId)).toEqual(['msg-other-project']);
        } finally {
            await db.close();
        }
    });

    test('migration 0070 applies on a fresh database with its index', async () => {
        const db = await setup();
        try {
            const indexes = await db.queryAll<{ name: string }>(
                "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'worker_pull_claims'",
            );
            expect(indexes.map((item) => item.name)).toContain('worker_pull_claims_member_state_idx');
        } finally {
            await db.close();
        }
    });
});
