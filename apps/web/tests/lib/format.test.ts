import { describe, expect, test } from 'bun:test';
import { formatDuration, formatLocalTime, statusBadgeVariant } from '../../src/lib/format';

describe('format helpers', () => {
    test('formatLocalTime formats valid ISO strings and falls back for unparseable input', () => {
        expect(formatLocalTime('not-a-date')).toBe('not-a-date');
        const formatted = formatLocalTime('2026-06-15T12:34:56.000Z');
        expect(formatted).toMatch(/^[A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}:\d{2}$/);
    });

    test('formatDuration renders ms, seconds, and null for invalid values', () => {
        expect(formatDuration(450)).toBe('450ms');
        expect(formatDuration(1500)).toBe('1.5s');
        expect(formatDuration(Number.NaN)).toBeNull();
        expect(formatDuration(Number.POSITIVE_INFINITY)).toBeNull();
        expect(formatDuration('100')).toBeNull();
    });

    test('statusBadgeVariant maps known status families to semantic variants', () => {
        expect(statusBadgeVariant('done')).toBe('success');
        expect(statusBadgeVariant('FAILED')).toBe('error');
        expect(statusBadgeVariant('running')).toBe('info');
        expect(statusBadgeVariant('paused')).toBe('warning');
        expect(statusBadgeVariant('custom')).toBe('neutral');
    });
});
