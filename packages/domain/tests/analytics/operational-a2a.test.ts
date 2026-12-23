import { describe, expect, test } from 'bun:test';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { operationalA2aSummary } from '../../src/analytics/operational-a2a';
import { applyCliMigrations, SystemEventDao } from '../../src/index';

/**
 * Task 1667 — directional operational A2A aggregation over the retained `system_events` ledger.
 *
 * Rows are the v2 envelopes the listener/client emitters persist, seeded through `SystemEventDao`,
 * so the assertions cover the real `$.data.*` payload shape and half-open bucket boundaries.
 */

function envelope(data: Record<string, unknown>): string {
    return JSON.stringify({ schemaVersion: 2, data, context: {}, presentation: {} });
}

async function setupDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

async function emit(db: DbAdapter, id: string, name: string, at: string, data: Record<string, unknown>): Promise<void> {
    await new SystemEventDao(db).insert({
        id,
        event_name: name,
        occurred_at: at,
        actor: null,
        payload_json: envelope(data),
        run_id: null,
        entity_kind: null,
        entity_id: null,
        sequence: null,
    });
}

const T0 = '2026-11-17T10:00:00.000Z';
const T5 = '2026-11-17T10:05:00.000Z';
const T20 = '2026-11-17T10:20:00.000Z';
const BEFORE = '2026-11-17T09:59:59.999Z';

const EMPTY_COUNTS = { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0 };
const EMPTY_DIRECTION_TOTALS = {
    ...EMPTY_COUNTS,
    avgDurationMs: null,
    p95DurationMs: null,
    durationUnmeasured: 0,
};

describe('operationalA2aSummary (1667 R3/R4)', () => {
    test('counts directional outcomes per bucket and dimension row over half-open [since, until)', async () => {
        const db = await setupDb();
        try {
            await emit(db, 'i1', 'a2a.request.completed', '2026-11-17T10:00:00.000Z', {
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 10,
                member: 'proj-coder',
                statusCode: 200,
            });
            await emit(db, 'i2', 'a2a.request.completed', '2026-11-17T10:00:30.000Z', {
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 30,
                member: 'proj-coder',
            });
            await emit(db, 'i3', 'a2a.request.completed', '2026-11-17T10:01:00.000Z', {
                direction: 'inbound',
                operation: 'get',
                outcome: 'failed',
                durationMs: 20,
                member: 'proj-coder',
                statusCode: 404,
            });
            await emit(db, 'i4', 'a2a.request.completed', '2026-11-17T10:01:30.000Z', {
                direction: 'inbound',
                operation: 'send',
                outcome: 'refused',
                durationMs: 4,
                member: 'proj-coder',
                statusCode: 401,
            });
            await emit(db, 'o1', 'a2a.request.completed', '2026-11-17T10:02:00.000Z', {
                direction: 'outbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 5,
                member: 'proj-remote',
            });
            await emit(db, 'o2', 'a2a.request.completed', '2026-11-17T10:02:30.000Z', {
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 7,
            });
            await emit(db, 'o3', 'a2a.request.completed', '2026-11-17T10:03:30.000Z', {
                direction: 'outbound',
                operation: 'subscribe',
                outcome: 'cancelled',
                durationMs: 100,
                member: 'proj-remote',
            });
            // Legacy intake/cancel rows are NOT request counts (R4).
            await emit(db, 'leg1', 'a2a.message.received', '2026-11-17T10:00:20.000Z', {
                member: 'proj-coder',
                messageId: 'm-1',
                outcome: 'accepted',
            });
            await emit(db, 'leg2', 'a2a.message.received', '2026-11-17T10:00:40.000Z', {
                member: 'proj-coder',
                messageId: 'm-2',
                outcome: 'accepted',
            });
            await emit(db, 'leg3', 'a2a.task.cancelled', '2026-11-17T10:01:10.000Z', {
                member: 'proj-coder',
                taskId: 'm-1',
                runStopped: true,
            });
            // Half-open boundaries: at `until` excluded, before `since` excluded.
            await emit(db, 'x-until', 'a2a.request.completed', T5, {
                direction: 'inbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 1,
            });
            await emit(db, 'x-before', 'a2a.request.completed', BEFORE, {
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 1,
            });

            const summary = await operationalA2aSummary(db, { since: T0, until: T5 });

            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 60_000 });
            expect(summary.buckets).toHaveLength(5);
            expect(summary.buckets.map((bucket) => bucket.timestamp)).toEqual([
                '2026-11-17T10:00:00.000Z',
                '2026-11-17T10:01:00.000Z',
                '2026-11-17T10:02:00.000Z',
                '2026-11-17T10:03:00.000Z',
                '2026-11-17T10:04:00.000Z',
            ]);
            expect(summary.buckets[0]).toEqual({
                timestamp: '2026-11-17T10:00:00.000Z',
                inbound: { success: 2, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 2 },
                outbound: EMPTY_COUNTS,
                byOperation: { 'inbound/send': 2 },
            });
            expect(summary.buckets[1]).toEqual({
                timestamp: '2026-11-17T10:01:00.000Z',
                inbound: { success: 0, failed: 1, refused: 1, cancelled: 0, unknown: 0, total: 2 },
                outbound: EMPTY_COUNTS,
                byOperation: { 'inbound/get': 1, 'inbound/send': 1 },
            });
            expect(summary.buckets[2]).toEqual({
                timestamp: '2026-11-17T10:02:00.000Z',
                inbound: EMPTY_COUNTS,
                outbound: { success: 2, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 2 },
                byOperation: { 'outbound/send': 1, 'outbound/card': 1 },
            });
            expect(summary.buckets[3]).toEqual({
                timestamp: '2026-11-17T10:03:00.000Z',
                inbound: EMPTY_COUNTS,
                outbound: { success: 0, failed: 0, refused: 0, cancelled: 1, unknown: 0, total: 1 },
                byOperation: { 'outbound/subscribe': 1 },
            });
            // Dense buckets: a quiet minute is present and zero-filled.
            expect(summary.buckets[4]).toEqual({
                timestamp: '2026-11-17T10:04:00.000Z',
                inbound: EMPTY_COUNTS,
                outbound: EMPTY_COUNTS,
                byOperation: {},
            });

            expect(summary.totals.inbound).toEqual({
                success: 2,
                failed: 1,
                refused: 1,
                cancelled: 0,
                unknown: 0,
                total: 4,
                avgDurationMs: 16,
                p95DurationMs: 30,
                durationUnmeasured: 0,
            });
            expect(summary.totals.outbound).toEqual({
                success: 2,
                failed: 0,
                refused: 0,
                cancelled: 1,
                unknown: 0,
                total: 3,
                avgDurationMs: 112 / 3,
                p95DurationMs: 100,
                durationUnmeasured: 0,
            });

            // Busiest row first, then direction / operation / outcome / member (null before labels).
            expect(
                summary.rows.map((row) => `${row.direction}|${row.operation}|${row.outcome}|${row.member ?? 'null'}`),
            ).toEqual([
                'inbound|send|success|proj-coder',
                'inbound|get|failed|proj-coder',
                'inbound|send|refused|proj-coder',
                'outbound|card|success|null',
                'outbound|send|success|proj-remote',
                'outbound|subscribe|cancelled|proj-remote',
            ]);
            expect(summary.rows[0]).toEqual({
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                member: 'proj-coder',
                reason: null,
                total: 2,
                avgDurationMs: 20,
                p95DurationMs: 30,
                durationUnmeasured: 0,
                lastRecordedAt: '2026-11-17T10:00:30.000Z',
            });

            // Legacy partial coverage is reported honestly beside the request counts (R4).
            expect(summary.legacy).toEqual({ messageReceived: 2, taskCancelled: 1 });
            expect(summary.coverage.label).toContain('a2a.request.completed');
            expect(summary.coverage.notes.join(' ')).toContain('legacy');
            expect(summary.coverage.notes.join(' ')).toContain('a2a.message.received');
            expect(summary.retention.label).toContain('retained');
            expect(summary.retention.notes.join(' ')).toContain('duration');
        } finally {
            await db.close();
        }
    });

    test('latency uses measured nonnegative numbers only, per direction, and is null when unmeasured', async () => {
        const db = await setupDb();
        try {
            // measured inbound: 10, 20, 30, 40, 50 → nearest-rank p95 = 50, avg = 30.
            for (const [index, durationMs] of [10, 20, 30, 40, 50].entries()) {
                await emit(db, `m${index}`, 'a2a.request.completed', `2026-11-17T10:0${index}:00.000Z`, {
                    direction: 'inbound',
                    operation: 'get',
                    outcome: 'success',
                    durationMs,
                });
            }
            // Unmeasured forms: absent, non-numeric string, negative number.
            await emit(db, 'u1', 'a2a.request.completed', '2026-11-17T10:06:00.000Z', {
                direction: 'inbound',
                operation: 'get',
                outcome: 'failed',
            });
            await emit(db, 'u2', 'a2a.request.completed', '2026-11-17T10:06:30.000Z', {
                direction: 'inbound',
                operation: 'get',
                outcome: 'success',
                durationMs: 'slow',
            });
            await emit(db, 'u3', 'a2a.request.completed', '2026-11-17T10:07:00.000Z', {
                direction: 'inbound',
                operation: 'get',
                outcome: 'success',
                durationMs: -5,
            });
            await emit(db, 'o-unmeasured', 'a2a.request.completed', '2026-11-17T10:07:30.000Z', {
                direction: 'outbound',
                operation: 'send',
                outcome: 'cancelled',
            });

            const summary = await operationalA2aSummary(db, { since: T0, until: '2026-11-17T11:00:00.000Z' });
            expect(summary.totals.inbound).toMatchObject({
                total: 8,
                avgDurationMs: 30,
                p95DurationMs: 50,
                durationUnmeasured: 3,
            });
            expect(summary.totals.outbound).toMatchObject({
                total: 1,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 1,
            });
            const outboundRow = summary.rows.find((row) => row.direction === 'outbound');
            expect(outboundRow?.avgDurationMs).toBeNull();
            expect(outboundRow?.p95DurationMs).toBeNull();
            expect(outboundRow?.durationUnmeasured).toBe(1);
        } finally {
            await db.close();
        }
    });

    test('normalizes outcome and operation values; unknown values and directions stay honest', async () => {
        const db = await setupDb();
        try {
            const cases: Array<[string, Record<string, unknown>]> = [
                ['c1', { direction: 'inbound', operation: 'send', outcome: 'ok' }],
                ['c2', { direction: 'inbound', operation: 'card', outcome: 'success' }],
                ['c3', { direction: 'inbound', operation: 'get', outcome: 'refused' }],
                ['c4', { direction: 'inbound', operation: 'cancel', outcome: 'error' }],
                ['c5', { direction: 'inbound', operation: 'subscribe', outcome: 'failed' }],
                ['c6', { direction: 'inbound', operation: 'subscribe', outcome: 'cancelled' }],
                ['c7', { direction: 'outbound', operation: 'delete', outcome: 'nonsense' }],
                ['c8', { direction: 'outbound', outcome: 'success' }],
                ['c9', { operation: 'send', outcome: 'success' }],
            ];
            for (const [index, [id, data]] of cases.entries()) {
                await emit(db, id, 'a2a.request.completed', `2026-11-17T10:00:0${index}.000Z`, data);
            }
            const summary = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(summary.totals.inbound).toMatchObject({
                success: 2,
                refused: 1,
                failed: 2,
                cancelled: 1,
                unknown: 0,
                total: 6,
            });
            expect(summary.totals.outbound).toMatchObject({
                success: 1,
                unknown: 1,
                total: 2,
            });
            // A row without a recognized direction cannot be attributed and is not guessed into one.
            expect(summary.rows.some((row) => row.operation === 'other' && row.outcome === 'unknown')).toBe(true);
            expect(summary.rows.some((row) => row.operation === 'other' && row.outcome === 'success')).toBe(true);
        } finally {
            await db.close();
        }
    });

    test('default bucket sizing mirrors operational-mcp and never exceeds 240 buckets', async () => {
        const db = await setupDb();
        try {
            const cases: Array<{ since: string; until: string; bucketMs: number }> = [
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-17T01:00:00.000Z', bucketMs: 60_000 },
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-17T06:00:00.000Z', bucketMs: 300_000 },
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-18T00:00:00.000Z', bucketMs: 900_000 },
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-24T00:00:00.000Z', bucketMs: 3_600_000 },
                { since: '2026-11-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z', bucketMs: 86_400_000 },
            ];
            for (const entry of cases) {
                const summary = await operationalA2aSummary(db, { since: entry.since, until: entry.until });
                expect(summary.window.bucketMs).toBe(entry.bucketMs);
                expect(summary.buckets.length).toBeLessThanOrEqual(240);
                expect(summary.buckets.length).toBe(
                    Math.ceil((Date.parse(entry.until) - Date.parse(entry.since)) / entry.bucketMs),
                );
                expect(summary.totals.inbound.total).toBe(0);
                expect(summary.totals.outbound.total).toBe(0);
            }

            const explicit = await operationalA2aSummary(db, {
                since: '2026-11-17T00:00:00.000Z',
                until: '2026-11-24T00:00:00.000Z',
                bucketMs: 60_000,
            });
            expect(explicit.window.bucketMs).toBe(3_840_000);
            expect(explicit.buckets.length).toBe(158);

            const honored = await operationalA2aSummary(db, { since: T0, until: T5, bucketMs: 30_000 });
            expect(honored.window.bucketMs).toBe(30_000);
            expect(honored.buckets.length).toBe(10);

            const invalid = await operationalA2aSummary(db, { since: T0, until: T5, bucketMs: 0 });
            expect(invalid.window.bucketMs).toBe(60_000);
            expect(invalid.buckets.length).toBe(5);
        } finally {
            await db.close();
        }
    });

    test('since omitted resolves to the earliest retained request row; legacy rows do not move it', async () => {
        const db = await setupDb();
        try {
            const empty = await operationalA2aSummary(db, { until: T20 });
            expect(empty.window).toEqual({ since: T20, until: T20, bucketMs: 60_000 });
            expect(empty.totals).toEqual({ inbound: EMPTY_DIRECTION_TOTALS, outbound: EMPTY_DIRECTION_TOTALS });
            expect(empty.buckets).toEqual([]);
            expect(empty.rows).toEqual([]);
            expect(empty.legacy).toEqual({ messageReceived: 0, taskCancelled: 0 });

            await emit(db, 'leg', 'a2a.message.received', '2026-11-17T09:00:00.000Z', {
                member: 'proj-coder',
                messageId: 'm-old',
            });
            await emit(db, 'a1', 'a2a.request.completed', '2026-11-17T10:10:00.000Z', {
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 10,
            });
            await emit(db, 'a2', 'a2a.request.completed', '2026-11-17T10:15:00.000Z', {
                direction: 'outbound',
                operation: 'card',
                outcome: 'failed',
                durationMs: 4,
            });
            await emit(db, 'other', 'mcp.tool.called', '2026-11-17T09:30:00.000Z', { tool: 'sp_task_show' });

            const summary = await operationalA2aSummary(db, { until: T20 });
            expect(summary.window).toEqual({ since: '2026-11-17T10:10:00.000Z', until: T20, bucketMs: 60_000 });
            expect(summary.buckets).toHaveLength(10);
            expect(summary.buckets[0]?.inbound.total).toBe(1);
            expect(summary.buckets[5]?.outbound.total).toBe(1);
            expect(summary.totals.inbound.total).toBe(1);
            expect(summary.totals.outbound.total).toBe(1);
            // Legacy row sits before the resolved start, so it is outside the window.
            expect(summary.legacy.messageReceived).toBe(0);
        } finally {
            await db.close();
        }
    });

    test('empty explicit window is dense zero-filled with null member and other operation fallbacks', async () => {
        const db = await setupDb();
        try {
            const empty = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(empty.buckets).toHaveLength(5);
            expect(empty.buckets.every((bucket) => bucket.inbound.total === 0 && bucket.outbound.total === 0)).toBe(
                true,
            );
            expect(empty.coverage.notes.length).toBeGreaterThan(0);
            expect(empty.retention.notes.length).toBeGreaterThan(0);

            await emit(db, 'u1', 'a2a.request.completed', '2026-11-17T10:00:10.000Z', {
                direction: 'outbound',
                outcome: 'success',
                durationMs: 3,
            });
            const summary = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(summary.rows).toEqual([
                {
                    direction: 'outbound',
                    operation: 'other',
                    outcome: 'success',
                    member: null,
                    reason: null,
                    total: 1,
                    avgDurationMs: 3,
                    p95DurationMs: 3,
                    durationUnmeasured: 0,
                    lastRecordedAt: '2026-11-17T10:00:10.000Z',
                },
            ]);
        } finally {
            await db.close();
        }
    });

    test('invalid ranges return zero totals and empty buckets/rows without querying, never throwing', async () => {
        const broken = {
            queryAll: async () => {
                throw new Error('should not query for an invalid range');
            },
        } as unknown as DbAdapter;
        for (const spec of [
            { since: 'not-a-date', until: T5 },
            { until: 'not-a-date' },
            { since: T5, until: T0 },
            { since: T0, until: T0 },
        ]) {
            const summary = await operationalA2aSummary(broken, spec);
            expect(summary.totals).toEqual({ inbound: EMPTY_DIRECTION_TOTALS, outbound: EMPTY_DIRECTION_TOTALS });
            expect(summary.buckets).toEqual([]);
            expect(summary.rows).toEqual([]);
            expect(summary.legacy).toEqual({ messageReceived: 0, taskCancelled: 0 });
            expect(summary.coverage.notes.length).toBeGreaterThan(0);
            expect(summary.retention.notes.length).toBeGreaterThan(0);
            expect(summary.window.until).toBe(spec.until);
        }
    });

    test('a malformed legacy payload row is tolerated without failing the window or being guessed', async () => {
        const db = await setupDb();
        try {
            await new SystemEventDao(db).insert({
                id: 'bad1',
                event_name: 'a2a.request.completed',
                occurred_at: '2026-11-17T10:00:00.000Z',
                actor: null,
                payload_json: '{not-json',
                run_id: null,
                entity_kind: null,
                entity_id: null,
                sequence: null,
            });
            await emit(db, 'ok1', 'a2a.request.completed', '2026-11-17T10:00:30.000Z', {
                direction: 'inbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 2,
            });
            const summary = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(summary.totals.inbound).toMatchObject({ success: 1, total: 1 });
            expect(summary.totals.outbound.total).toBe(0);
            expect(summary.rows).toHaveLength(1);
        } finally {
            await db.close();
        }
    });

    test('database query failures propagate instead of reading as empty', async () => {
        const broken = {
            queryAll: async () => {
                throw new Error('ledger unavailable');
            },
        } as unknown as DbAdapter;
        await expect(operationalA2aSummary(broken, { since: T0, until: T5 })).rejects.toThrow('ledger unavailable');
        await expect(operationalA2aSummary(broken, { until: T5 })).rejects.toThrow('ledger unavailable');
    });
});

describe('operationalA2aSummary reasons, inbox and recordedSince (1681 R6-R8)', () => {
    test('splits rows by recorded reason and derives http_<status> when none was recorded', async () => {
        const db = await setupDb();
        try {
            const base = { direction: 'outbound', operation: 'card', member: 'm' };
            await emit(db, 'r1', 'a2a.request.completed', T0, { ...base, outcome: 'failed', statusCode: 502 });
            await emit(db, 'r2', 'a2a.request.completed', T0, { ...base, outcome: 'failed', reason: 'unreachable' });
            await emit(db, 'r3', 'a2a.request.completed', T0, { ...base, outcome: 'success', statusCode: 200 });
            await emit(db, 'r4', 'a2a.request.completed', T0, { ...base, outcome: 'failed' });
            const summary = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(summary.rows.map((row) => row.reason).sort()).toEqual(['http_502', null, null, 'unreachable']);
        } finally {
            await db.close();
        }
    });

    test('counts local inbox messages by status even when no request was ever recorded', async () => {
        const db = await setupDb();
        try {
            for (const [id, status, at] of [
                ['m1', 'delivered', T0],
                ['m2', 'failed', T0],
                ['m3', 'queued', T5],
                ['m4', 'delivered', BEFORE],
            ] as const) {
                await db.run(
                    `INSERT INTO inbox_messages (id, from_id, to_id, body, status, created_at, updated_at)
                     VALUES (?, 'a', 'b', 'x', ?, ?, ?)`,
                    id,
                    status,
                    Date.parse(at),
                    Date.parse(at),
                );
            }
            const windowed = await operationalA2aSummary(db, { since: T0, until: T5 });
            expect(windowed.inbox).toEqual({ queued: 0, claimed: 0, delivered: 1, failed: 1, total: 2 });
            expect(windowed.totals.outbound.total).toBe(0);
            const all = await operationalA2aSummary(db, { until: T20 });
            expect(all.inbox).toEqual({ queued: 1, claimed: 0, delivered: 2, failed: 1, total: 4 });
            expect(all.recordedSince).toBeNull();
        } finally {
            await db.close();
        }
    });

    test('recordedSince is the first request row, whatever the window', async () => {
        const db = await setupDb();
        try {
            await emit(db, 'e1', 'a2a.request.completed', T0, { direction: 'inbound', operation: 'get' });
            const summary = await operationalA2aSummary(db, { since: T5, until: T20 });
            expect(summary.recordedSince).toBe(T0);
            expect(summary.totals.inbound.total).toBe(0);
        } finally {
            await db.close();
        }
    });
});
