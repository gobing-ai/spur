import { describe, expect, test } from 'bun:test';
import type { DecisionLogBreakdownRow } from '@gobing-ai/spur-contracts';
import { MAX_BREAKDOWN_ROWS, prepareBreakdownRows } from '../../../src/modules/observability/DecisionBreakdownCard';

function item(key: string, accepted: number, fallback: number, rejected = 0): DecisionLogBreakdownRow {
    return { key, total: accepted + fallback + rejected, accepted, fallback, rejected };
}

describe('prepareBreakdownRows', () => {
    test('sorts by volume or problem rate (fallback + rejected ratio)', () => {
        const rows = [item('healthy-big', 95, 5), item('noisy-small', 1, 2, 1), item('mid', 6, 4)];
        expect(prepareBreakdownRows(rows, 'volume').map((r) => r.key)).toEqual(['healthy-big', 'mid', 'noisy-small']);
        expect(prepareBreakdownRows(rows, 'problem').map((r) => r.key)).toEqual(['noisy-small', 'mid', 'healthy-big']);
    });

    test('caps rows at MAX_BREAKDOWN_ROWS and folds the tail into Other', () => {
        const rows = Array.from({ length: MAX_BREAKDOWN_ROWS + 3 }, (_, i) => item(`d-${i}`, i + 1, 1));
        const prepared = prepareBreakdownRows(rows, 'volume');
        expect(prepared).toHaveLength(MAX_BREAKDOWN_ROWS + 1);
        const other = prepared.at(-1);
        expect(other?.key).toBe('Other');
        // Smallest 3 rows: accepted 1,2,3 (sum 6), fallback 1,1,1 (sum 3)
        expect(other).toEqual({ key: 'Other', total: 9, accepted: 6, fallback: 3, rejected: 0 });
    });
});
