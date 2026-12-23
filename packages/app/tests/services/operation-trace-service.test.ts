/**
 * E722 task 1688 — operation read model helpers (turn/work/cause/identity).
 */
import { describe, expect, test } from 'bun:test';
import { boundAndRedactCause, mapTurn } from '../../src/services/operation-trace-service';

describe('1688 — turn vocabulary', () => {
    test('each stored status maps to its turn value and unknown is not-recorded', () => {
        expect(mapTurn('exited')).toBe('completed');
        expect(mapTurn('completed')).toBe('completed');
        expect(mapTurn('done')).toBe('completed');
        expect(mapTurn('errored')).toBe('failed');
        expect(mapTurn('failed')).toBe('failed');
        expect(mapTurn('interrupted')).toBe('failed');
        expect(mapTurn('running')).toBe('running');
        expect(mapTurn('pending')).toBe('running');
        expect(mapTurn('paused')).toBe('input-required');
        expect(mapTurn('cancelled')).toBe('cancelled');
        expect(mapTurn('something-else')).toBe('not-recorded');
        expect(mapTurn(null)).toBe('not-recorded');
    });
});

describe('1688 — cause bound and redaction', () => {
    test('a cause is redacted and longer values keep both ends within 2,000 characters', () => {
        expect(boundAndRedactCause('short', [])).toBe('short');
        expect(boundAndRedactCause('token sk-live-secret-0001 here', ['sk-live-secret-0001'])).toBe(
            'token [REDACTED] here',
        );
        const bounded = boundAndRedactCause(`${'a'.repeat(3000)}`, []);
        expect(bounded.length).toBe(2000);
        expect(bounded).toContain('…');
    });
});
