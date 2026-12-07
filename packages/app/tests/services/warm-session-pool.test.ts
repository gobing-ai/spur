import { describe, expect, test } from 'bun:test';
import { type WarmSessionKey, WarmSessionPool } from '../../src/services/warm-session-pool';

/** G82 1550 R2: lazy open, compatible reuse, idle-TTL eviction, never interrupting a live turn. */

const KEY: WarmSessionKey = { memberId: 'proj-coder', workspace: '/w', role: 'coder', policyDigest: 'p1' };

function pool(options: { freshRoles?: string[]; idleTtlMs?: number } = {}) {
    let clock = 0;
    const opened: WarmSessionKey[] = [];
    const closed: Array<{ reason: string; key: WarmSessionKey }> = [];
    const instance = new WarmSessionPool<{ id: number }>({
        idleTtlMs: options.idleTtlMs ?? 1_000,
        now: () => clock,
        ...(options.freshRoles === undefined ? {} : { freshRoles: options.freshRoles }),
        open: async (key) => {
            opened.push(key);
            return { id: opened.length };
        },
        close: async (_session, key, reason) => {
            closed.push({ reason, key });
        },
    });
    return { instance, opened, closed, tick: (ms: number) => (clock += ms) };
}

describe('warm session pool', () => {
    test('opens on first use and reuses the session for a compatible turn', async () => {
        const p = pool();
        const first = await p.instance.acquire(KEY);
        first.release();
        const second = await p.instance.acquire(KEY);
        expect(second.session).toBe(first.session);
        expect(p.opened).toHaveLength(1);
        expect(p.instance.size()).toBe(1);
    });

    test('a different key (workspace, role or policy) gets its own session', async () => {
        const p = pool();
        await p.instance.acquire(KEY);
        await p.instance.acquire({ ...KEY, workspace: '/other' });
        await p.instance.acquire({ ...KEY, policyDigest: 'p2' });
        expect(p.opened).toHaveLength(3);
    });

    test('an idle session is closed after the TTL; a busy one is retained, never interrupted', async () => {
        const p = pool({ idleTtlMs: 1_000 });
        const idle = await p.instance.acquire(KEY);
        idle.release();
        const busy = await p.instance.acquire({ ...KEY, memberId: 'proj-reviewer' });
        p.tick(2_000);
        const sweep = await p.instance.sweep();
        expect(sweep.closed.map((entry) => entry.key.memberId)).toEqual(['proj-coder']);
        expect(sweep.retained.map((key) => key.memberId)).toEqual(['proj-reviewer']);
        expect(p.closed[0]?.reason).toBe('idle-ttl');
        busy.release();
        expect(p.instance.size()).toBe(1);
    });

    test('a fresh role never shares a pooled session', async () => {
        const p = pool({ freshRoles: ['reviewer'] });
        const reviewer = { ...KEY, role: 'reviewer' };
        await p.instance.acquire(reviewer);
        await p.instance.acquire(reviewer);
        expect(p.opened).toHaveLength(2);
        expect(p.instance.size()).toBe(0);
    });

    test('closeAll ends every pooled session at shutdown', async () => {
        const p = pool();
        await p.instance.acquire(KEY);
        await p.instance.closeAll();
        expect(p.closed.map((entry) => entry.reason)).toEqual(['shutdown']);
        expect(p.instance.size()).toBe(0);
    });
});
