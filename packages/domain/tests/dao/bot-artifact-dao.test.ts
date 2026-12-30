import { describe, expect, test } from 'bun:test';
import { BotArtifactDao, type BotArtifactRow } from '../../src/dao/bot-artifact-dao';
import { createMigratedDb } from '../../src/db';

const row = (overrides: Partial<BotArtifactRow> = {}): BotArtifactRow => ({
    reference: `art_${'a'.repeat(32)}`,
    projectPath: '/p',
    taskId: 'msg_1',
    creator: 'operator-1',
    recipient: 'proj-sink',
    size: 4,
    digest: 'b'.repeat(64),
    mediaType: 'text/plain',
    expiresAt: 2_000,
    revokedAt: null,
    createdAt: 1_000,
    ...overrides,
});

describe('G95 1753 BotArtifactDao', () => {
    test('stores metadata, lists by task, and revokes without deleting history', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const dao = new BotArtifactDao(db);
            expect(await dao.get('/p', row().reference)).toBeUndefined();
            await dao.put(row());
            expect(await dao.get('/p', row().reference)).toEqual(row());
            await dao.put(row({ reference: `art_${'c'.repeat(32)}`, taskId: 'msg_2' }));
            expect((await dao.listByTask('/p', 'msg_1')).map((entry) => entry.reference)).toEqual([row().reference]);
            expect(await dao.listByTask('/p', 'msg_2')).toHaveLength(1);
            expect(await dao.get('/other', row().reference)).toBeUndefined();
            expect(await dao.revoke('/p', row().reference, 1_500)).toBe(true);
            const revoked = await dao.get('/p', row().reference);
            expect(revoked?.revokedAt).toBe(1_500);
            expect(revoked?.size).toBe(4);
            expect(await dao.revoke('/p', `art_${'f'.repeat(32)}`, 1_500)).toBe(false);
        } finally {
            await db.close?.();
        }
    });
});
