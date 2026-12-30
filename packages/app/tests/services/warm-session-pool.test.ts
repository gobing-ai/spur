import { describe, expect, test } from 'bun:test';
import {
    createLoopWarmPool,
    type WarmSessionKey,
    WarmSessionPool,
    warmPoolHolder,
} from '../../src/services/warm-session-pool';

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

    test('releasing a fresh-role lease leaves nothing pooled or busy', async () => {
        const p = pool({ freshRoles: ['reviewer'] });
        const lease = await p.instance.acquire({ ...KEY, role: 'reviewer' });
        await lease.release();
        await lease.release();
        expect(p.closed).toEqual([{ reason: 'shutdown', key: lease.key }]);
        expect(p.instance.size()).toBe(0);
        expect((await p.instance.sweep()).retained).toEqual([]);
    });

    test('closeAll ends every pooled session at shutdown', async () => {
        const p = pool();
        await p.instance.acquire(KEY);
        await p.instance.closeAll();
        expect(p.closed.map((entry) => entry.reason)).toEqual(['shutdown']);
        expect(p.instance.size()).toBe(0);
    });
});

describe('pool adopt/evict surface (used by the member-loop holder)', () => {
    test('put/take adopt a dispatcher-opened session and evict closes it', async () => {
        const p = pool();
        const session = { id: 99 };
        p.instance.put(KEY, session);
        expect(p.instance.take(KEY)).toBe(session);
        expect(p.instance.peek(KEY)).toMatchObject({ inFlight: 0 });
        await p.instance.evict(KEY);
        expect(p.instance.take(KEY)).toBeNull();
        expect(p.closed.map((entry) => entry.reason)).toEqual(['shutdown']);
    });

    test('put replaces an adopted session and closes the superseded one', async () => {
        const p = pool();
        const first = await p.instance.acquire(KEY);
        const second = p.instance.leaseExisting(KEY);
        const replacement = { id: 7 };
        await p.instance.put(KEY, replacement);
        await first.release();
        expect(p.closed).toHaveLength(0);
        await second?.release();
        await second?.release();
        expect(p.closed).toHaveLength(1);
        await p.instance.put(KEY, replacement);
        expect(p.closed).toHaveLength(1);
        await p.instance.put(KEY, { id: 8 });
        expect(p.closed).toHaveLength(2);
        expect(p.instance.take(KEY)?.id).toBe(8);
        expect(p.instance.size()).toBe(1);
    });

    test('a lease releases once; a second release is a no-op', async () => {
        const p = pool();
        const lease = await p.instance.acquire(KEY);
        lease.release();
        lease.release();
        const busy = await p.instance.acquire(KEY);
        expect(p.instance.peek(KEY)?.inFlight).toBe(1);
        busy.release();
    });
});

describe('warmPoolHolder (the member loop adapter)', () => {
    test('adopt then read: the holder is what makes the next drain find the session', async () => {
        const p = pool();
        const holder = warmPoolHolder(p.instance, KEY, {
            memberId: 'proj-coder',
            ownerEpoch: 1,
            occupantGeneration: 2,
        });
        expect(holder.turnSession()).toBeUndefined();
        expect(holder.turnBinding()).toBeUndefined();
        const session = { id: 5 };
        holder.adoptTurnSession(session as never, {
            memberId: 'proj-coder',
            ownerEpoch: 1,
            occupantGeneration: 2,
        });
        expect(holder.turnSession()).toBe(session as never);
        expect(holder.turnBinding()).toEqual({ memberId: 'proj-coder', ownerEpoch: 1, occupantGeneration: 2 });
        await holder.closeTurnSession();
        expect(holder.turnSession()).toBeUndefined();
        expect(p.closed.map((entry) => entry.reason)).toEqual(['shutdown']);
    });
});

describe('concurrent acquisition opens one session per key', () => {
    test('a rejected open does not poison subsequent turns', async () => {
        let attempts = 0;
        const instance = new WarmSessionPool({
            idleTtlMs: 1000,
            open: async () => {
                if (++attempts === 1) throw new Error('offline');
                return attempts;
            },
            close: async () => undefined,
        });
        await expect(instance.acquire(KEY)).rejects.toThrow('offline');
        expect((await instance.acquire(KEY)).session).toBe(2);
    });

    test('adoption while opening keeps the adopted session and closes the unused one', async () => {
        const closed: number[] = [];
        const instance = new WarmSessionPool({
            idleTtlMs: 1000,
            open: async () => 1,
            close: async (session) => {
                closed.push(session);
            },
        });
        const pending = instance.acquire(KEY);
        await instance.put(KEY, 2);
        const lease = await pending;
        expect(lease.session).toBe(2);
        expect(closed).toEqual([1]);
        await lease.release();
        await instance.closeAll();
        expect(closed).toEqual([1, 2]);
    });

    test('two simultaneous acquires share the same lazily-opened session', async () => {
        let opens = 0;
        const instance = new WarmSessionPool<{ id: number }>({
            idleTtlMs: 1_000,
            open: async () => {
                opens += 1;
                // Yield so both callers are in flight before the open resolves.
                await Promise.resolve();
                return { id: opens };
            },
            close: async () => undefined,
        });
        const [a, b] = await Promise.all([instance.acquire(KEY), instance.acquire(KEY)]);
        expect(opens).toBe(1);
        expect(a.session).toBe(b.session);
        a.release();
        b.release();
        expect(instance.peek(KEY)?.inFlight).toBe(0);
    });
});

describe('createLoopWarmPool (G83 1552 F1)', () => {
    test('sweeps idle sessions and closes all on dispose', async () => {
        let closed = 0;
        const { pool, dispose } = createLoopWarmPool<{ close(): Promise<void> }>(10, 5);
        try {
            await expect(pool.acquire(KEY)).rejects.toThrow('createLoopWarmPool');
            pool.put(KEY, {
                close: async () => {
                    closed += 1;
                },
            });
            await new Promise((r) => setTimeout(r, 25));
            expect(closed).toBeGreaterThanOrEqual(1);
            pool.put(KEY, {
                close: async () => {
                    closed += 1;
                },
            });
        } finally {
            await dispose();
        }
        expect(closed).toBeGreaterThanOrEqual(2);
    });
});

// 1555 R1 (F1): the pool's read path (`take`) never marks the entry busy, so a sweeper running
// while a turn executes saw `inFlight: 0` and closed the session underneath it. A caller that
// starts work must lease.
describe('warm session pool lease (1555 R1)', () => {
    test('an adopted session leased for a turn is retained by a sweep past its TTL', async () => {
        const p = pool({ idleTtlMs: 1_000 });
        const acquired = await p.instance.acquire(KEY);
        acquired.release();
        await p.instance.evict(KEY);
        p.instance.put(KEY, { id: 99 });

        const lease = p.instance.leaseExisting(KEY);
        expect(lease?.session).toEqual({ id: 99 });
        expect(p.instance.peek(KEY)?.inFlight).toBe(1);
        p.tick(5_000);
        const sweep = await p.instance.sweep();
        expect(sweep.closed).toEqual([]);
        expect(sweep.retained.map((key) => key.memberId)).toEqual(['proj-coder']);
        expect(p.instance.size()).toBe(1);
    });

    test('release is idempotent and the idle TTL starts at settlement, not at turn start', async () => {
        const p = pool({ idleTtlMs: 1_000 });
        p.instance.put(KEY, { id: 1 });
        const lease = p.instance.leaseExisting(KEY);
        if (lease === null) throw new Error('lease missing');
        p.tick(2_000);
        lease.release();
        lease.release();
        expect(p.instance.peek(KEY)?.inFlight).toBe(0);
        // The sweep at settlement time sees a session that was just used.
        expect((await p.instance.sweep()).closed).toEqual([]);
        p.tick(1_001);
        expect((await p.instance.sweep()).closed.map((entry) => entry.key.memberId)).toEqual(['proj-coder']);
    });

    test('a stale lease cannot decrement a replacement entry', async () => {
        const p = pool({ idleTtlMs: 1_000 });
        p.instance.put(KEY, { id: 1 });
        const stale = p.instance.leaseExisting(KEY);
        if (stale === null) throw new Error('lease missing');
        await p.instance.evict(KEY);
        p.instance.put(KEY, { id: 2 });
        const current = p.instance.leaseExisting(KEY);
        if (current === null) throw new Error('lease missing');
        stale.release();
        expect(p.instance.peek(KEY)?.inFlight).toBe(1);
        current.release();
        expect(p.instance.peek(KEY)?.inFlight).toBe(0);
    });

    test('leasing a key the pool does not hold leases nothing', () => {
        const p = pool();
        expect(p.instance.leaseExisting(KEY)).toBeNull();
    });

    test('the member-loop holder leases the pooled session it hands out', async () => {
        const p = pool({ idleTtlMs: 1_000 });
        p.instance.put(KEY, { id: 7 });
        const holder = warmPoolHolder(p.instance, KEY, {
            memberId: KEY.memberId,
            ownerEpoch: 1,
            occupantGeneration: 1,
        });
        const lease = holder.leaseTurnSession?.();
        expect(lease).toBeDefined();
        expect(p.instance.peek(KEY)?.inFlight).toBe(1);
        p.tick(5_000);
        expect((await p.instance.sweep()).retained).toHaveLength(1);
        lease?.release();
        expect(p.instance.peek(KEY)?.inFlight).toBe(0);
    });
});
