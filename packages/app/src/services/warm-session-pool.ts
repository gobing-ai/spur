/**
 * The lazy warm-session pool (G82 1550 R2).
 *
 * A pooled session is opened on FIRST use and reused for compatible subsequent turns, keyed by
 * `{memberId, workspace, role, policyDigest}`. A sweeper closes sessions that have been idle for
 * `idleTtlMs`, and it never touches a session with an in-flight turn — eviction is a resource
 * decision, never an interruption.
 *
 * The pool owns no agent runtime: it holds opaque sessions and calls the caller's `close`.
 */

/** What makes two turns share one pooled session. */
export interface WarmSessionKey {
    memberId: string;
    /** Absolute project path the session runs against. */
    workspace: string;
    role: string;
    /** Digest of the turn policy that produced the session; a different policy needs its own. */
    policyDigest: string;
}

/** One pooled session plus its bookkeeping. */
interface PooledSession<Session> {
    session: Session;
    key: WarmSessionKey;
    openedAt: number;
    lastUsedAt: number;
    inFlight: number;
}

/** What a sweep did, so a caller can emit its own events. */
export interface WarmPoolSweep {
    closed: Array<{ key: WarmSessionKey; idleMs: number }>;
    /** Idle-but-busy sessions the sweep left alone. */
    retained: WarmSessionKey[];
}

/** Injected seams: the clock and the close hook (the runtime owns how a session ends). */
export interface WarmSessionPoolDeps<Session> {
    open: (key: WarmSessionKey) => Promise<Session>;
    close: (session: Session, key: WarmSessionKey, reason: 'idle-ttl' | 'shutdown') => Promise<void>;
    idleTtlMs: number;
    now?: () => number;
    /** Roles that must never share a pooled session (ADR-121): they open and close per turn. */
    freshRoles?: readonly string[];
}

/** A lease on one pooled session; `release` is what the sweeper reads for idleness. */
export interface WarmSessionLease<Session> {
    session: Session;
    key: WarmSessionKey;
    release: () => void;
}

/** The pool surface `spur self serve` and the member loop use. */
export class WarmSessionPool<Session> {
    private readonly sessions = new Map<string, PooledSession<Session>>();
    private readonly now: () => number;
    private readonly pending = new Map<string, Promise<Session>>();

    constructor(private readonly deps: WarmSessionPoolDeps<Session>) {
        this.now = deps.now ?? (() => Date.now());
    }

    private id(key: WarmSessionKey): string {
        return `${key.memberId}\u0000${key.workspace}\u0000${key.role}\u0000${key.policyDigest}`;
    }

    /**
     * Take a lease for one turn. A compatible session is reused; otherwise one is opened lazily,
     * exactly once even under concurrent turns (the second caller awaits the first's open).
     */
    async acquire(key: WarmSessionKey): Promise<WarmSessionLease<Session>> {
        const id = this.id(key);
        if (this.deps.freshRoles?.includes(key.role) === true) {
            // Fresh-role turns never share a session: open, hand out, close on release.
            const session = await this.deps.open(key);
            return { session, key, release: () => undefined };
        }
        let pooled = this.sessions.get(id);
        if (pooled === undefined) {
            const opening = this.pending.get(id) ?? this.openOnce(id, key);
            this.pending.set(id, opening);
            const session = await opening;
            this.pending.delete(id);
            pooled = this.sessions.get(id);
            if (pooled === undefined) return { session, key, release: () => undefined };
        }
        pooled.inFlight += 1;
        pooled.lastUsedAt = this.now();
        let released = false;
        return {
            session: pooled.session,
            key,
            release: () => {
                if (released) return;
                released = true;
                pooled.inFlight = Math.max(0, pooled.inFlight - 1);
                pooled.lastUsedAt = this.now();
            },
        };
    }

    private async openOnce(id: string, key: WarmSessionKey): Promise<Session> {
        const session = await this.deps.open(key);
        this.sessions.set(id, {
            session,
            key,
            openedAt: this.now(),
            lastUsedAt: this.now(),
            inFlight: 0,
        });
        return session;
    }

    /**
     * Close every session idle for at least `idleTtlMs`. A session with an in-flight turn is
     * retained — never interrupted — and reported so the caller can log why.
     */
    async sweep(): Promise<WarmPoolSweep> {
        const cutoff = this.now() - this.deps.idleTtlMs;
        const sweep: WarmPoolSweep = { closed: [], retained: [] };
        for (const [id, pooled] of [...this.sessions.entries()]) {
            if (pooled.lastUsedAt > cutoff && pooled.inFlight === 0) continue;
            if (pooled.inFlight > 0) {
                sweep.retained.push(pooled.key);
                continue;
            }
            this.sessions.delete(id);
            await this.deps.close(pooled.session, pooled.key, 'idle-ttl');
            sweep.closed.push({ key: pooled.key, idleMs: this.now() - pooled.lastUsedAt });
        }
        return sweep;
    }

    /** Close everything (graceful server shutdown). In-flight turns end with the process. */
    async closeAll(): Promise<void> {
        for (const [id, pooled] of [...this.sessions.entries()]) {
            this.sessions.delete(id);
            await this.deps.close(pooled.session, pooled.key, 'shutdown');
        }
    }

    /**
     * Adopt a session the caller opened outside the pool (the member loop's dispatcher opens and
     * then adopts). A second adopt for the same key replaces the entry and closes the old one.
     */
    put(key: WarmSessionKey, session: Session): void {
        this.sessions.set(this.id(key), { session, key, openedAt: this.now(), lastUsedAt: this.now(), inFlight: 0 });
    }

    /** The pooled session for a key, without leasing it (the loop's holder reads this). */
    take(key: WarmSessionKey): Session | null {
        const pooled = this.sessions.get(this.id(key));
        if (pooled === undefined) return null;
        pooled.lastUsedAt = this.now();
        return pooled.session;
    }

    /**
     * Lease an ALREADY pooled session for one active turn (1555 R1).
     *
     * `take` is a read: it never marks the entry busy, so a sweeper running while a turn executes
     * saw `inFlight: 0` and closed the session underneath the turn. A caller that starts work on the
     * session must lease it instead. `release` is idempotent and bound to the exact entry it leased —
     * a replacement entry (re-adopted after eviction) is never decremented by a stale lease, and
     * `lastUsedAt` moves to settlement time, so the idle TTL starts at release.
     */
    leaseExisting(key: WarmSessionKey): WarmSessionLease<Session> | null {
        const id = this.id(key);
        const pooled = this.sessions.get(id);
        if (pooled === undefined) return null;
        pooled.inFlight += 1;
        pooled.lastUsedAt = this.now();
        let released = false;
        return {
            session: pooled.session,
            key,
            release: () => {
                if (released) return;
                released = true;
                if (this.sessions.get(id) !== pooled) return;
                pooled.inFlight = Math.max(0, pooled.inFlight - 1);
                pooled.lastUsedAt = this.now();
            },
        };
    }

    /** Remove one session from the pool and close it. */
    async evict(key: WarmSessionKey): Promise<void> {
        const id = this.id(key);
        const pooled = this.sessions.get(id);
        if (pooled === undefined) return;
        this.sessions.delete(id);
        await this.deps.close(pooled.session, pooled.key, 'shutdown');
    }

    /** Live pool size (diagnostics/tests). */
    size(): number {
        return this.sessions.size;
    }

    /** One session's bookkeeping, or null (tests and doctor output). */
    peek(key: WarmSessionKey): { openedAt: number; lastUsedAt: number; inFlight: number } | null {
        const pooled = this.sessions.get(this.id(key));
        if (pooled === undefined) return null;
        return { openedAt: pooled.openedAt, lastUsedAt: pooled.lastUsedAt, inFlight: pooled.inFlight };
    }
}

/**
 * The member loop's warm-session holder over a pool (G82 1550 R2). The dispatcher opens a session
 * and adopts it; the holder is what makes the NEXT drain find it — so pooling changes where the
 * session lives, never how a turn uses it.
 */
export function warmPoolHolder<Session>(
    pool: WarmSessionPool<Session>,
    key: WarmSessionKey,
    binding: import('./warm-turn-dispatch').TurnSessionBinding,
): import('./warm-turn-dispatch').WarmTurnSessionHolder {
    return {
        turnSession: () => (pool.take(key) ?? undefined) as import('@gobing-ai/ts-ai-runner').TurnSession | undefined,
        turnBinding: () => (pool.take(key) === null ? undefined : binding),
        closeTurnSession: async () => {
            await pool.evict(key);
        },
        adoptTurnSession: (session) => {
            pool.put(key, session as unknown as Session);
        },
        // 1555 R1: the adopted session is only lent to the turn once it is LEASED — otherwise the
        // sweeper cannot tell an idle session from one whose turn is still executing.
        leaseTurnSession: () => pool.leaseExisting(key) ?? undefined,
    };
}

/**
 * Create a self-sweeping {@link WarmSessionPool} for callers that want warm turns (G83 1552 F1).
 *
 * Returns the pool and a single `dispose()` callback that clears the unref'd idle sweep timer and
 * closes every pooled session on shutdown. 1558 R2/R6: production loops no longer call this — a
 * caller that wants warm execution injects the pool through `AgentLoopDeps.warmPool` and owns the
 * disposal.
 */
export function createLoopWarmPool<Session extends { close(): Promise<void> }>(
    idleTtlMs: number,
    sweepIntervalMs?: number,
): { pool: WarmSessionPool<Session>; dispose: () => Promise<void> } {
    const pool = new WarmSessionPool<Session>({
        open: async () => {
            throw new Error('createLoopWarmPool uses put/take via warmPoolHolder, not acquire');
        },
        close: async (session) => {
            await session.close();
        },
        idleTtlMs,
    });
    const intervalMs = sweepIntervalMs ?? Math.min(30_000, Math.max(1_000, Math.floor(idleTtlMs / 4)));
    const timer = setInterval(() => {
        void pool.sweep().catch(() => undefined);
    }, intervalMs);
    (timer as { unref?: () => void }).unref?.();
    return {
        pool,
        dispose: async () => {
            clearInterval(timer);
            await pool.closeAll();
        },
    };
}
