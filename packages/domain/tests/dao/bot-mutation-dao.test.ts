import { describe, expect, test } from 'bun:test';
import { BotMutationDao } from '../../src/dao/bot-mutation-dao';
import { createMigratedDb } from '../../src/db';

describe('G95 1751 BotMutationDao', () => {
    test('stores one receipt per (project, mutationId) and reads it back verbatim', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const dao = new BotMutationDao(db);
            const row = {
                projectPath: '/tmp/proj',
                mutationId: 'mut-1',
                actor: 'pull-worker',
                operation: 'bot_task_complete',
                digest: 'abc123',
                receiptJson: JSON.stringify({ taskId: 'msg_1', outcome: 'completed' }),
                createdAt: 1_800_000_000_000,
            };
            expect(await dao.get('/tmp/proj', 'mut-1')).toBeUndefined();
            await dao.put(row);
            expect(await dao.get('/tmp/proj', 'mut-1')).toEqual(row);
            // The ledger is project-scoped: another project never sees this mutation id.
            expect(await dao.get('/tmp/other', 'mut-1')).toBeUndefined();
            // A second put for the same key is a no-op (the first receipt is authoritative).
            await dao.put({ ...row, actor: 'someone-else', receiptJson: '{"leaked":true}' });
            expect(await dao.get('/tmp/proj', 'mut-1')).toEqual(row);
        } finally {
            await db.close?.();
        }
    });
});
