import { describe, expect, test } from 'bun:test';
import { previousCronTime } from '../../src/services/scheduler-misfire';

/** Local wall-clock epoch ms — the grammar matches in local time, so tests build local instants. */
const local = (y: number, mo: number, d: number, h: number, mi: number, s = 0): number =>
    new Date(y, mo - 1, d, h, mi, s).getTime();

describe('previousCronTime', () => {
    test('finds the most recent daily occurrence inside the window', () => {
        // 2026-12-18 08:30 local, daily 05:03 → 05:03 the same morning.
        const now = local(2026, 12, 18, 8, 30);
        expect(previousCronTime('3 5 * * *', now, 12 * 60 * 60_000)).toBe(local(2026, 12, 18, 5, 3));
    });

    test('the current minute is inclusive (05:03:15 catches the 05:03 tick)', () => {
        const now = local(2026, 12, 18, 5, 3, 15);
        expect(previousCronTime('3 5 * * *', now, 12 * 60 * 60_000)).toBe(local(2026, 12, 18, 5, 3));
    });

    test('returns null when the last occurrence is outside the lookback window', () => {
        const now = local(2026, 12, 18, 8, 30);
        // 05:03 is 3h27m ago; a 2h window does not reach it.
        expect(previousCronTime('3 5 * * *', now, 2 * 60 * 60_000)).toBeNull();
    });

    test('walks back to the previous day only when the window reaches it', () => {
        const now = local(2026, 12, 18, 4, 30);
        // Yesterday's 05:03 is 23h27m back: a 12 h window (the daily default) does not reach it.
        expect(previousCronTime('3 5 * * *', now, 12 * 60 * 60_000)).toBeNull();
        expect(previousCronTime('3 5 * * *', now, 30 * 60 * 60_000)).toBe(local(2026, 12, 17, 5, 3));
    });

    test('step wildcard and hour range resolve the last boundary in the waking band', () => {
        const now = local(2026, 12, 18, 9, 47);
        expect(previousCronTime('*/20 7-23 * * *', now, 12 * 60 * 60_000)).toBe(local(2026, 12, 18, 9, 40));
        // Before the band opens, the previous evening's last tick is found.
        const early = local(2026, 12, 18, 6, 5);
        expect(previousCronTime('*/20 7-23 * * *', early, 12 * 60 * 60_000)).toBe(local(2026, 12, 17, 23, 40));
    });

    test('day-of-week 7 aliases Sunday 0 and dom/dow restricted fields OR together', () => {
        // 2026-12-20 is a Sunday.
        const sunday = local(2026, 12, 20, 12, 0);
        expect(previousCronTime('0 6 * * 7', sunday, 7 * 24 * 60 * 60_000)).toBe(local(2026, 12, 20, 6, 0));
        expect(previousCronTime('0 6 * * 0', sunday, 7 * 24 * 60 * 60_000)).toBe(local(2026, 12, 20, 6, 0));
        // dom=1 OR dow=0 (Sunday): on 2026-12-16 (Wed) the most recent match is the Sunday 13th.
        const wed = local(2026, 12, 16, 12, 0);
        expect(previousCronTime('0 6 1 * 0', wed, 10 * 24 * 60 * 60_000)).toBe(local(2026, 12, 13, 6, 0));
    });

    test('comma lists and ranges parse, and an invalid expression throws RangeError', () => {
        const now = local(2026, 12, 18, 10, 0);
        expect(previousCronTime('30 4,9 * * *', now, 12 * 60 * 60_000)).toBe(local(2026, 12, 18, 9, 30));
        expect(() => previousCronTime('@daily', now, 60_000)).toThrow(RangeError);
        expect(() => previousCronTime('60 5 * * *', now, 60_000)).toThrow(RangeError);
        expect(() => previousCronTime('0 5 * *', now, 60_000)).toThrow(RangeError);
    });
});
