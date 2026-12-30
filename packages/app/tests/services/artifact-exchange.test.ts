import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { ArtifactExchangeService, MAX_ARTIFACT_BYTES } from '../../src/services/artifact-exchange';

function sha(content: string): string {
    return createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
}

async function harness() {
    const root = mkdtempSync(join(tmpdir(), 'spur-artifact-exchange-'));
    const db = await createMigratedDb({ url: ':memory:' });
    const service = new ArtifactExchangeService({
        getDb: async () => db,
        projectRoot: root,
        fs: createNodeFileSystem(root),
    });
    return {
        root,
        db,
        service,
        cleanup: async () => {
            await db.close?.();
            rmSync(root, { recursive: true, force: true });
        },
    };
}

const CONTENT = 'hello artifact';
const baseInput = () => ({
    taskId: 'msg_1',
    creator: 'operator-1',
    recipient: 'proj-sink',
    contentBase64: Buffer.from(CONTENT, 'utf8').toString('base64'),
    declaredSize: CONTENT.length,
    digest: sha(CONTENT),
    mediaType: 'text/plain',
    expiresAt: Date.now() + 60_000,
});

describe('G95 1753 ArtifactExchangeService', () => {
    test('validates before storage and publishes an opaque reference only for intact input', async () => {
        const h = await harness();
        try {
            await expect(h.service.put({ ...baseInput(), digest: 'f'.repeat(64) })).rejects.toMatchObject({
                code: 'digest-mismatch',
            });
            await expect(h.service.put({ ...baseInput(), declaredSize: 3 })).rejects.toMatchObject({
                code: 'size-mismatch',
            });
            await expect(h.service.put({ ...baseInput(), declaredSize: MAX_ARTIFACT_BYTES + 1 })).rejects.toMatchObject(
                { code: 'oversized' },
            );
            await expect(h.service.put({ ...baseInput(), contentBase64: '***notbase64***' })).rejects.toMatchObject({
                code: 'invalid-input',
            });
            await expect(h.service.put({ ...baseInput(), expiresAt: Date.now() - 1_000 })).rejects.toMatchObject({
                code: 'invalid-input',
            });
            // No partial reference survived the failed writes.
            expect(await h.service.listForTask('msg_1', { callerId: 'operator-1' })).toEqual([]);

            const stored = await h.service.put(baseInput());
            expect(stored.reference).toMatch(/^art_[a-f0-9]{32}$/);
            expect(stored.recipient).toBe('proj-sink');
            expect(await h.service.listForTask('msg_1', { callerId: 'operator-1' })).toHaveLength(1);
        } finally {
            await h.cleanup();
        }
    });

    test('authorized participants read intact bytes; outsiders, expired and revoked references are refused', async () => {
        const h = await harness();
        try {
            const stored = await h.service.put(baseInput());
            const creator = { callerId: 'operator-1' };
            const recipient = { callerId: 'sink-worker', boundMember: 'proj-sink' };
            const outsider = { callerId: 'someone-else' };

            const read = await h.service.get(stored.reference, recipient);
            expect(Buffer.from(read.contentBase64, 'base64').toString('utf8')).toBe(CONTENT);
            expect(read.digest).toBe(sha(CONTENT));
            expect((await h.service.get(stored.reference, creator)).reference).toBe(stored.reference);
            await expect(h.service.get(stored.reference, outsider)).rejects.toMatchObject({ code: 'forbidden' });
            await expect(h.service.get(`art_${'0'.repeat(32)}`, creator)).rejects.toMatchObject({
                code: 'not-found',
            });
            await expect(h.service.get('not-a-reference', creator)).rejects.toMatchObject({
                code: 'invalid-input',
            });

            // Only the creator may revoke; afterwards even the recipient is refused.
            await expect(h.service.revoke(stored.reference, 'sink-worker')).rejects.toMatchObject({
                code: 'forbidden',
            });
            await h.service.revoke(stored.reference, 'operator-1');
            await expect(h.service.get(stored.reference, recipient)).rejects.toMatchObject({ code: 'revoked' });

            // An expired reference is refused even for the creator.
            const short = await h.service.put({ ...baseInput(), expiresAt: Date.now() + 1 });
            await Bun.sleep(10);
            await expect(h.service.get(short.reference, creator)).rejects.toMatchObject({ code: 'expired' });
        } finally {
            await h.cleanup();
        }
    });

    test('tampered stored bytes fail the integrity check on read', async () => {
        const h = await harness();
        try {
            const stored = await h.service.put(baseInput());
            const path = join(h.root, '.spur', 'artifacts', `${stored.reference}.bin`);
            const tampered = Buffer.from('tampered', 'utf8').toString('base64');
            await createNodeFileSystem(h.root).writeFile(path, tampered);
            await expect(h.service.get(stored.reference, { callerId: 'operator-1' })).rejects.toMatchObject({
                code: 'tampered',
            });
        } finally {
            await h.cleanup();
        }
    });
});
