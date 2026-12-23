import { describe, expect, test } from 'bun:test';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { operationalA2aSummary } from '../../src/analytics/operational-a2a';
import { operationalMcpSummary } from '../../src/analytics/operational-mcp';
import { operationalWorkflowSummary } from '../../src/analytics/operational-workflow';
import { applyCliMigrations, SystemEventDao } from '../../src/index';

/**
 * Task 1666 — operational MCP aggregation over the retained `system_events` ledger.
 *
 * Rows are the v2 envelopes the MCP emitter persists, seeded through `SystemEventDao`, so the
 * assertions cover the real payload shape (`$.data.*`) and bucket boundaries.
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

describe('operationalMcpSummary (1666 R1/R2)', () => {
    test('all operational summaries normalize fractional buckets to unique millisecond timestamps', async () => {
        const db = await setupDb();
        try {
            const until = '2026-11-17T10:00:00.003Z';
            for (const summarize of [operationalMcpSummary, operationalA2aSummary, operationalWorkflowSummary]) {
                const summary = await summarize(db, { since: T0, until, bucketMs: 0.25 });
                expect(summary.window.bucketMs).toBe(1);
                expect(summary.buckets.map((bucket) => bucket.timestamp)).toEqual([
                    T0,
                    '2026-11-17T10:00:00.001Z',
                    '2026-11-17T10:00:00.002Z',
                ]);
                const empty = await summarize(db, { since: T0, until: T0, bucketMs: 0.25 });
                expect(empty.window.bucketMs).toBe(1);
                expect(empty.buckets).toEqual([]);
            }
        } finally {
            await db.close();
        }
    });

    test('counts outcomes per bucket and tool over half-open [since, until)', async () => {
        const db = await setupDb();
        try {
            await emit(db, 'c1', 'mcp.tool.called', '2026-11-17T10:00:00.000Z', {
                tool: 'sp_task_show',
                outcome: 'ok',
                durationMs: 10,
            });
            await emit(db, 'c2', 'mcp.tool.called', '2026-11-17T10:00:30.000Z', {
                tool: 'sp_task_show',
                outcome: 'success',
                durationMs: 30,
            });
            await emit(db, 'f1', 'mcp.tool.failed', '2026-11-17T10:01:00.000Z', {
                tool: 'sp_task_show',
                outcome: 'error',
                errorCode: 'tool_error',
                durationMs: 20,
            });
            await emit(db, 'r1', 'mcp.tool.failed', '2026-11-17T10:01:30.000Z', {
                tool: 'sp_task_update',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                durationMs: 5,
            });
            // Event-name fallback: no payload outcome ⇒ called is success, failed is failed.
            await emit(db, 'f2', 'mcp.tool.failed', '2026-11-17T10:02:00.000Z', {
                tool: 'sp_task_show',
                errorCode: 'unknown_tool',
            });
            await emit(db, 'c3', 'mcp.tool.called', '2026-11-17T10:02:30.000Z', {
                tool: 'sp_task_update',
                durationMs: 7,
            });
            // Payload outcome wins over the event name.
            await emit(db, 'c4', 'mcp.tool.called', '2026-11-17T10:03:30.000Z', {
                tool: 'sp_task_show',
                outcome: 'failed',
                durationMs: 2,
            });
            // Half-open boundaries: at `until` excluded, before `since` excluded.
            await emit(db, 'x-until', 'mcp.tool.called', T5, { tool: 'sp_task_show', durationMs: 1 });
            await emit(db, 'x-before', 'mcp.tool.called', BEFORE, { tool: 'sp_task_show', durationMs: 1 });

            const summary = await operationalMcpSummary(db, { since: T0, until: T5 });

            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 60_000 });
            expect(summary.buckets).toHaveLength(5);
            expect(summary.buckets.map((b) => b.timestamp)).toEqual([
                '2026-11-17T10:00:00.000Z',
                '2026-11-17T10:01:00.000Z',
                '2026-11-17T10:02:00.000Z',
                '2026-11-17T10:03:00.000Z',
                '2026-11-17T10:04:00.000Z',
            ]);
            expect(summary.buckets[0]).toEqual({
                timestamp: '2026-11-17T10:00:00.000Z',
                success: 2,
                failed: 0,
                refused: 0,
                total: 2,
                byTool: { sp_task_show: 2 },
            });
            expect(summary.buckets[1]).toEqual({
                timestamp: '2026-11-17T10:01:00.000Z',
                success: 0,
                failed: 1,
                refused: 1,
                total: 2,
                byTool: { sp_task_show: 1, sp_task_update: 1 },
            });
            expect(summary.buckets[2]).toEqual({
                timestamp: '2026-11-17T10:02:00.000Z',
                success: 1,
                failed: 1,
                refused: 0,
                total: 2,
                byTool: { sp_task_show: 1, sp_task_update: 1 },
            });
            expect(summary.buckets[3]).toEqual({
                timestamp: '2026-11-17T10:03:00.000Z',
                success: 0,
                failed: 1,
                refused: 0,
                total: 1,
                byTool: { sp_task_show: 1 },
            });
            // Dense buckets: a quiet minute is present and zero-filled.
            expect(summary.buckets[4]).toEqual({
                timestamp: '2026-11-17T10:04:00.000Z',
                success: 0,
                failed: 0,
                refused: 0,
                total: 0,
                byTool: {},
            });

            expect(summary.totals.success).toBe(3);
            expect(summary.totals.failed).toBe(3);
            expect(summary.totals.refused).toBe(1);
            expect(summary.totals.total).toBe(7);

            // Busiest tool first, then name.
            expect(summary.tools.map((row) => row.tool)).toEqual(['sp_task_show', 'sp_task_update']);
            const show = summary.tools[0];
            const update = summary.tools[1];
            if (show === undefined || update === undefined) throw new Error('expected two tool rows');
            expect(show).toMatchObject({
                tool: 'sp_task_show',
                success: 2,
                failed: 3,
                refused: 0,
                total: 5,
                avgDurationMs: 15.5,
                p95DurationMs: 30,
                durationUnmeasured: 1,
                lastCalledAt: '2026-11-17T10:03:30.000Z',
            });
            expect(update).toMatchObject({
                tool: 'sp_task_update',
                success: 1,
                failed: 0,
                refused: 1,
                total: 2,
                durationUnmeasured: 0,
                lastCalledAt: '2026-11-17T10:02:30.000Z',
            });

            expect(summary.retention.label).toContain('retained');
            expect(summary.retention.notes.join(' ')).toContain('duration');
        } finally {
            await db.close();
        }
    });

    test('latency uses measured nonnegative numbers only and is null when nothing was measured', async () => {
        const db = await setupDb();
        try {
            // measured: 10, 20, 30, 40, 50 → nearest-rank p95 = 50, avg = 30.
            for (const [index, durationMs] of [10, 20, 30, 40, 50].entries()) {
                await emit(db, `m${index}`, 'mcp.tool.called', `2026-11-17T10:0${index}:00.000Z`, {
                    tool: 'measured_tool',
                    outcome: 'ok',
                    durationMs,
                });
            }
            // Unmeasured forms: absent, non-numeric string, negative number.
            await emit(db, 'u1', 'mcp.tool.failed', '2026-11-17T10:06:00.000Z', {
                tool: 'measured_tool',
                outcome: 'error',
            });
            await emit(db, 'u2', 'mcp.tool.called', '2026-11-17T10:06:30.000Z', {
                tool: 'measured_tool',
                outcome: 'ok',
                durationMs: 'slow',
            });
            await emit(db, 'u3', 'mcp.tool.called', '2026-11-17T10:07:00.000Z', {
                tool: 'measured_tool',
                outcome: 'ok',
                durationMs: -5,
            });
            await emit(db, 'n1', 'mcp.tool.failed', '2026-11-17T10:07:30.000Z', {
                tool: 'unmeasured_tool',
                outcome: 'error',
            });

            const summary = await operationalMcpSummary(db, { since: T0, until: '2026-11-17T11:00:00.000Z' });
            const measured = summary.tools.find((row) => row.tool === 'measured_tool');
            const unmeasured = summary.tools.find((row) => row.tool === 'unmeasured_tool');
            if (measured === undefined || unmeasured === undefined) throw new Error('expected both tool rows');
            expect(measured.avgDurationMs).toBe(30);
            expect(measured.p95DurationMs).toBe(50);
            expect(measured.durationUnmeasured).toBe(3);

            expect(unmeasured.avgDurationMs).toBeNull();
            expect(unmeasured.p95DurationMs).toBeNull();
            expect(unmeasured.durationUnmeasured).toBe(1);

            expect(summary.totals.avgDurationMs).toBe(30);
            expect(summary.totals.p95DurationMs).toBe(50);
            expect(summary.totals.durationUnmeasured).toBe(4);
        } finally {
            await db.close();
        }
    });

    test('outcome classification prefers payload outcome and falls back to the event name', async () => {
        const db = await setupDb();
        try {
            await emit(db, 'o1', 'mcp.tool.called', '2026-11-17T10:00:00.000Z', {
                tool: 't',
                outcome: 'refused',
            });
            await emit(db, 'o2', 'mcp.tool.called', '2026-11-17T10:00:01.000Z', {
                tool: 't',
                outcome: 'error',
            });
            await emit(db, 'o3', 'mcp.tool.failed', '2026-11-17T10:00:02.000Z', {
                tool: 't',
                outcome: 'ok',
            });
            await emit(db, 'o4', 'mcp.tool.failed', '2026-11-17T10:00:03.000Z', { tool: 't' });
            await emit(db, 'o5', 'mcp.tool.called', '2026-11-17T10:00:04.000Z', { tool: 't' });
            await emit(db, 'o6', 'mcp.tool.failed', '2026-11-17T10:00:05.000Z', {
                tool: 't',
                outcome: 'nonsense',
            });

            const summary = await operationalMcpSummary(db, { since: T0, until: T5 });
            expect(summary.totals).toMatchObject({ success: 2, failed: 3, refused: 1, total: 6 });
        } finally {
            await db.close();
        }
    });

    test('default bucket sizing mirrors eventSummary and never exceeds 240 buckets', async () => {
        const db = await setupDb();
        try {
            const cases: Array<{ since: string; until: string; bucketMs: number }> = [
                // width 1h → 60s (60 buckets)
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-17T01:00:00.000Z', bucketMs: 60_000 },
                // width 6h → 300s (72 buckets)
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-17T06:00:00.000Z', bucketMs: 300_000 },
                // width 24h → 900s (96 buckets)
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-18T00:00:00.000Z', bucketMs: 900_000 },
                // width 7d → 1h (168 buckets)
                { since: '2026-11-17T00:00:00.000Z', until: '2026-11-24T00:00:00.000Z', bucketMs: 3_600_000 },
                // width 30d → 1d (30 buckets)
                { since: '2026-11-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z', bucketMs: 86_400_000 },
            ];
            for (const entry of cases) {
                const summary = await operationalMcpSummary(db, { since: entry.since, until: entry.until });
                expect(summary.window.bucketMs).toBe(entry.bucketMs);
                expect(summary.buckets.length).toBeLessThanOrEqual(240);
                expect(summary.buckets.length).toBe(
                    Math.ceil((Date.parse(entry.until) - Date.parse(entry.since)) / entry.bucketMs),
                );
                expect(summary.totals.total).toBe(0);
            }

            // 400d at 1d would be 400 buckets → doubled to 2d (200).
            const wide = await operationalMcpSummary(db, {
                since: '2025-01-01T00:00:00.000Z',
                until: '2026-02-05T00:00:00.000Z',
            });
            expect(wide.window.bucketMs).toBe(172_800_000);
            expect(wide.buckets.length).toBe(200);

            // Explicit tiny bucket over 7d doubles until it fits under 240.
            const explicit = await operationalMcpSummary(db, {
                since: '2026-11-17T00:00:00.000Z',
                until: '2026-11-24T00:00:00.000Z',
                bucketMs: 60_000,
            });
            expect(explicit.window.bucketMs).toBe(3_840_000);
            expect(explicit.buckets.length).toBe(158);

            // Explicit valid bucket is honored.
            const honored = await operationalMcpSummary(db, { since: T0, until: T5, bucketMs: 30_000 });
            expect(honored.window.bucketMs).toBe(30_000);
            expect(honored.buckets.length).toBe(10);

            // Invalid explicit bucket falls back to the default sizing.
            const invalid = await operationalMcpSummary(db, { since: T0, until: T5, bucketMs: 0 });
            expect(invalid.window.bucketMs).toBe(60_000);
            expect(invalid.buckets.length).toBe(5);
        } finally {
            await db.close();
        }
    });

    test('since omitted resolves to the earliest retained matching row; no rows yields an empty window', async () => {
        const db = await setupDb();
        try {
            const empty = await operationalMcpSummary(db, { until: T20 });
            expect(empty.window).toEqual({ since: T20, until: T20, bucketMs: 60_000 });
            expect(empty.totals).toEqual({
                success: 0,
                failed: 0,
                refused: 0,
                total: 0,
                avgDurationMs: null,
                p95DurationMs: null,
                durationUnmeasured: 0,
            });
            expect(empty.buckets).toEqual([]);
            expect(empty.tools).toEqual([]);

            await emit(db, 'a1', 'mcp.tool.called', '2026-11-17T10:10:00.000Z', {
                tool: 'sp_task_show',
                outcome: 'ok',
                durationMs: 10,
            });
            await emit(db, 'a2', 'mcp.tool.failed', '2026-11-17T10:15:00.000Z', {
                tool: 'sp_task_update',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                durationMs: 4,
            });
            // Non-MCP rows must not move the resolved start.
            await emit(db, 'other', 'task.updated', '2026-11-17T09:00:00.000Z', { wbs: '1666' });

            const summary = await operationalMcpSummary(db, { until: T20 });
            expect(summary.window).toEqual({ since: '2026-11-17T10:10:00.000Z', until: T20, bucketMs: 60_000 });
            expect(summary.buckets).toHaveLength(10);
            expect(summary.buckets[0]?.total).toBe(1);
            expect(summary.buckets[5]?.total).toBe(1);
            expect(summary.totals).toMatchObject({ success: 1, refused: 1, total: 2 });
        } finally {
            await db.close();
        }
    });

    test('empty explicit window is dense zero-filled, and a missing tool name groups under unknown', async () => {
        const db = await setupDb();
        try {
            const empty = await operationalMcpSummary(db, { since: T0, until: T5 });
            expect(empty.window.bucketMs).toBe(60_000);
            expect(empty.buckets).toHaveLength(5);
            expect(empty.buckets.every((bucket) => bucket.total === 0)).toBe(true);

            await emit(db, 'u1', 'mcp.tool.called', '2026-11-17T10:00:10.000Z', { outcome: 'ok', durationMs: 3 });
            const summary = await operationalMcpSummary(db, { since: T0, until: T5 });
            expect(summary.tools.map((row) => row.tool)).toEqual(['unknown']);
            expect(summary.tools[0]?.total).toBe(1);
        } finally {
            await db.close();
        }
    });

    test('invalid ranges return zero totals and empty buckets/tools without querying, never throwing', async () => {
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
            const summary = await operationalMcpSummary(broken, spec);
            expect(summary.totals.total).toBe(0);
            expect(summary.totals.avgDurationMs).toBeNull();
            expect(summary.totals.p95DurationMs).toBeNull();
            expect(summary.buckets).toEqual([]);
            expect(summary.tools).toEqual([]);
            expect(summary.retention.notes.length).toBeGreaterThan(0);
            expect(summary.window.until).toBe(spec.until);
        }
    });

    test('a malformed legacy payload row is counted with unknown tool and event-name outcome, not failing the window', async () => {
        const db = await setupDb();
        try {
            await new SystemEventDao(db).insert({
                id: 'bad1',
                event_name: 'mcp.tool.called',
                occurred_at: '2026-11-17T10:00:00.000Z',
                actor: null,
                payload_json: '{not-json',
                run_id: null,
                entity_kind: null,
                entity_id: null,
                sequence: null,
            });
            const summary = await operationalMcpSummary(db, { since: T0, until: T5 });
            expect(summary.totals.total).toBe(1);
            expect(summary.totals.success).toBe(1);
            expect(summary.totals.durationUnmeasured).toBe(1);
            expect(summary.tools.map((row) => row.tool)).toEqual(['unknown']);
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
        await expect(operationalMcpSummary(broken, { since: T0, until: T5 })).rejects.toThrow('ledger unavailable');
        await expect(operationalMcpSummary(broken, { until: T5 })).rejects.toThrow('ledger unavailable');
    });
});
