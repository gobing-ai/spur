import { describe, expect, test } from 'bun:test';
import { SessionSignInRateLimiter } from '../../src/services/session-rate-limit';

describe('failed sign-in rate limiter (G93 1706 R4)', () => {
    test('blocks after the configured failures inside the window and clears on success or window rollover', () => {
        let now = 1_000;
        const limiter = new SessionSignInRateLimiter({ maxFailures: 3, windowMs: 60_000, now: () => now });
        expect(limiter.isBlocked('client-a')).toBeFalse();
        limiter.recordFailure('client-a');
        limiter.recordFailure('client-a');
        expect(limiter.isBlocked('client-a')).toBeFalse();
        limiter.recordFailure('client-a');
        expect(limiter.isBlocked('client-a')).toBeTrue();
        // A different client identity has its own budget.
        expect(limiter.isBlocked('client-b')).toBeFalse();
        limiter.recordSuccess('client-a');
        expect(limiter.isBlocked('client-a')).toBeFalse();
        limiter.recordFailure('client-a');
        limiter.recordFailure('client-a');
        limiter.recordFailure('client-a');
        expect(limiter.isBlocked('client-a')).toBeTrue();
        // Window rollover drops the stale counter.
        now += 60_001;
        expect(limiter.isBlocked('client-a')).toBeFalse();
        limiter.reset();
        expect(limiter.isBlocked('client-a')).toBeFalse();
    });
});
