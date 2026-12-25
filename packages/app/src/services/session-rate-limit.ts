/**
 * Failed sign-in throttling (G93 1706 R4): common rate limiting at the sign-in ingress by trusted
 * client identity (the socket peer the ingress sees; never a spoofable header). One instance per
 * process; the limiter is keyed by client identity and resets on a successful sign-in.
 */

/** Options for one in-process failed sign-in limiter instance. */
export interface SessionSignInRateLimiterOptions {
    /** Failed attempts allowed inside one window before further attempts are refused. */
    maxFailures?: number;
    /** Window length in milliseconds. */
    windowMs?: number;
    /** Injectable clock for deterministic tests. */
    now?: () => number;
}

const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_WINDOW_MS = 60_000;

interface Counter {
    failures: number;
    resetAt: number;
}

/** Bounded in-memory failed-attempt limiter (clears stale entries on access). */
export class SessionSignInRateLimiter {
    private readonly counters = new Map<string, Counter>();
    private readonly maxFailures: number;
    private readonly windowMs: number;
    private readonly clock: () => number;

    constructor(options: SessionSignInRateLimiterOptions = {}) {
        this.maxFailures = options.maxFailures ?? DEFAULT_MAX_FAILURES;
        this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
        this.clock = options.now ?? (() => Date.now());
    }

    private active(client: string, now: number): Counter | undefined {
        const entry = this.counters.get(client);
        if (entry === undefined) return undefined;
        if (entry.resetAt <= now) {
            this.counters.delete(client);
            return undefined;
        }
        return entry;
    }

    /** True while the client has spent its failed-attempt budget in the current window. */
    isBlocked(client: string, now = this.clock()): boolean {
        const entry = this.active(client, now);
        return entry !== undefined && entry.failures >= this.maxFailures;
    }

    /** Count one failed sign-in for the client. */
    recordFailure(client: string, now = this.clock()): void {
        const entry = this.active(client, now);
        if (entry === undefined) {
            this.counters.set(client, { failures: 1, resetAt: now + this.windowMs });
            return;
        }
        entry.failures += 1;
    }

    /** A successful sign-in clears the client's failed-attempt counter. */
    recordSuccess(client: string): void {
        this.counters.delete(client);
    }

    /** Test seam: drop every counter. */
    reset(): void {
        this.counters.clear();
    }
}

const defaultLimiter = new SessionSignInRateLimiter();

/** True while the process-wide limiter has blocked this client identity. */
export function isSessionSignInBlocked(client: string, now?: number): boolean {
    return defaultLimiter.isBlocked(client, now);
}

/** Count one failed sign-in against the client identity in the process-wide limiter. */
export function recordSessionSignInFailure(client: string, now?: number): void {
    defaultLimiter.recordFailure(client, now);
}

/** Clear the client identity's failed-attempt counter after a successful sign-in. */
export function recordSessionSignInSuccess(client: string): void {
    defaultLimiter.recordSuccess(client);
}

/** Test seam: reset the process-wide sign-in limiter (fresh fixtures). */
export function resetSessionSignInRateLimiterForTests(): void {
    defaultLimiter.reset();
}
