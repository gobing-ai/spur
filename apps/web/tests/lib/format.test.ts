import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatDuration, formatLocalTime, statusBadgeVariant } from '../../src/lib/format';
import { fmtDur, fmtMs, parseUtcDate } from '../../src/modules/history/charts';
import { getToolCategory, highlightBash } from '../../src/modules/history/ToolCallDetail';
import { parseHistoryRow } from '../../src/modules/observability/SystemEventsTab';
import { rangeLabel } from '../../src/modules/projects/DatabaseView';

describe('format helpers', () => {
    test('formatLocalTime formats valid ISO strings and falls back for unparseable input', () => {
        expect(formatLocalTime('not-a-date')).toBe('not-a-date');
        const formatted = formatLocalTime('2026-06-15T12:34:56.000Z');
        expect(formatted).toMatch(/^2026-06-1[456] \d{2}:34:56$|^2026-06-1[456] \d{2}:\d{2}:56$/);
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

    test('R3 invariants: parseUtcDate negative offsets, fmtDur/fmtMs overflow, mcp precedence, rangeLabel, bash & array payload safety', () => {
        // Negative UTC offsets must parse to exact UTC epoch (never append Z onto -08:00).
        expect(parseUtcDate('2026-12-16T10:00:00-08:00').toISOString()).toBe('2026-12-16T18:00:00.000Z');
        expect(parseUtcDate('2026-12-16T10:00:00+05:30').toISOString()).toBe('2026-12-16T04:30:00.000Z');
        expect(parseUtcDate('2026-12-16T10:00:00Z').toISOString()).toBe('2026-12-16T10:00:00.000Z');

        // fmtDur / fmtMs never emit 60m / 60s or NaN.
        expect(fmtDur(59.6)).toBe('1h 0m');
        expect(fmtDur(119.6)).toBe('2h 0m');
        expect(fmtDur(Number.NaN)).toBe('0m');
        expect(fmtMs(119_600)).toBe('2m 0s');
        expect(fmtMs(Number.POSITIVE_INFINITY)).toBe('0ms');

        // MCP precedence matches backend history-board-service.
        expect(getToolCategory('mcp_read_file')).toBe('mcp');
        expect(getToolCategory('read_file')).toBe('read');

        // rangeLabel clamps non-positive page / pageSize.
        expect(rangeLabel(0, 50, 100)).toBe('1–50 of 100');
        expect(rangeLabel(-3, 50, 100)).toBe('1–50 of 100');

        // highlightBash never drops single `&` (e.g. `2>&1`) or unmatched quotes.
        const html = renderToStaticMarkup(highlightBash("echo 'unclosed 2>&1 &") as never);
        const text = html
            .replace(/<[^>]+>/g, '')
            .replaceAll('&gt;', '>')
            .replaceAll('&amp;', '&')
            .replaceAll('&#x27;', "'");
        expect(text).toBe("echo 'unclosed 2>&1 &");

        // parseHistoryRow rejects JSON array payloads.
        expect(
            parseHistoryRow({
                id: 'e1',
                eventName: 'task.created',
                occurredAt: '2026-12-16T00:00:00Z',
                actor: null,
                payload: [],
            }),
        ).toBeNull();
    });
});
