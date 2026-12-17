import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { pairingSummary } from '../../src/analytics/pairings';
import { roleTokenSummary } from '../../src/analytics/role-tokens';
import { buildTimeRangeClauses } from '../../src/analytics/selector-time-range';
import { applyCliMigrations, RunSessionDao, SystemEventDao } from '../../src/index';
import { arb, checkProperty } from './pbt';

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

/** Format an epoch ms as an RFC 3339 timestamp with a given UTC offset in minutes (-720..+840). */
function formatWithOffset(epochMs: number, offsetMinutes: number): string {
    const shifted = new Date(epochMs + offsetMinutes * 60_000);
    const yyyy = shifted.getUTCFullYear();
    const mm = pad2(shifted.getUTCMonth() + 1);
    const dd = pad2(shifted.getUTCDate());
    const hh = pad2(shifted.getUTCHours());
    const mi = pad2(shifted.getUTCMinutes());
    const ss = pad2(shifted.getUTCSeconds());
    if (offsetMinutes === 0) return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}Z`;
    const sign = offsetMinutes < 0 ? '-' : '+';
    const abs = Math.abs(offsetMinutes);
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

describe('Round 4 domain analytics invariants (property tests)', () => {
    test('P1: instant-grain sargable TEXT prefilter NEVER drops any in-range RFC 3339 timestamp across UTC-12..UTC+14', async () => {
        const baseMs = Date.UTC(2026, 10, 8, 12, 0, 0);
        const offsetArb = arb.oneOf(-720, -480, -300, -180, 0, 60, 330, 480, 540, 720, 840);
        await checkProperty(
            'sargable prefilter is sound for every RFC 3339 offset',
            arb.record({
                sinceDeltaSec: arb.integer(-86_400, 86_400),
                spanSec: arb.integer(0, 172_800),
                rowOffsetSec: arb.integer(0, 172_800),
                sinceTz: offsetArb,
                untilTz: offsetArb,
                rowTz: offsetArb,
            }),
            ({ sinceDeltaSec, spanSec, rowOffsetSec, sinceTz, untilTz, rowTz }) => {
                const sinceMs = baseMs + sinceDeltaSec * 1000;
                const untilMs = sinceMs + spanSec * 1000;
                const rowMs = sinceMs + (spanSec === 0 ? 0 : rowOffsetSec % (spanSec + 1)) * 1000;
                const sinceStr = formatWithOffset(sinceMs, sinceTz);
                const untilStr = formatWithOffset(untilMs, untilTz);
                const rowStr = formatWithOffset(rowMs, rowTz);

                const { params } = buildTimeRangeClauses(
                    { since: sinceStr, until: untilStr },
                    { column: 'ts', grain: 'instant' },
                );
                const [lowText, , highText] = params as [string, string, string, string];
                // Row is mathematically inside [sinceMs, untilMs], so TEXT prefilter MUST admit it.
                expect(rowStr >= lowText).toBe(true);
                expect(rowStr <= highText).toBe(true);
                return undefined;
            },
            { seed: 4201, numRuns: 300 },
        );
    });

    test('P2: roleTokenSummary counts null-role matchedRuns via IS join and survives malformed until', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const events = new SystemEventDao(db);
            await events.insert({
                id: 'ev-null-1',
                event_name: 'agent.invoke.start',
                occurred_at: '2026-06-01T10:00:00Z',
                run_id: 'run-null-role',
                payload_json: JSON.stringify({
                    schemaVersion: 2,
                    data: { agent: 'claude', operation: 'prompt', routing: { executor: 'claude', source: 'claude' } },
                }),
            });
            await new RunSessionDao(db).insert({
                runId: 'run-null-role',
                source: 'claude',
                sessionId: 'sess-1',
                exactness: 'exact',
                mechanism: 'observed',
                resolvedAt: '2026-06-01T10:00:00Z',
            });
            await db.run(
                `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                     role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                     cache_write_tokens, provenance, duration_ms, imported_at)
                 VALUES ('h1', 'claude', 'f.jsonl', 1, 'sess-1', 1, 1, 'assistant', 'message', 'ok',
                         '2026-06-01T10:00:10Z', 'claude-opus-4.6', 120, 30, 0, 0, 'agent', 100, '2026-06-01T10:00:20Z')`,
            );

            const summary = await roleTokenSummary(db, {
                since: '2026-06-01T00:00:00Z',
                until: '2026-06-02T00:00:00Z',
            });
            const nullRole = summary.roles.find((r) => r.role === null);
            expect(nullRole).toBeDefined();
            expect(nullRole?.totalRuns).toBe(1);
            expect(nullRole?.matchedRuns).toBe(1);
            expect(nullRole?.exact?.inputTokens).toBe(120);

            // Invalid `until` must not throw RangeError
            await expect(roleTokenSummary(db, { until: 'not-a-date' })).resolves.toBeDefined();
        } finally {
            await db.close();
        }
    });

    test('P3: pairingSummary resists prototype-property and null escalation triggers', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const events = new SystemEventDao(db);
            await events.insert({
                id: 'ev-pair-start',
                event_name: 'agent.invoke.start',
                occurred_at: '2026-06-01T10:00:00Z',
                run_id: 'r1',
                payload_json: JSON.stringify({
                    schemaVersion: 2,
                    data: {
                        agent: 'claude',
                        model: 'haiku',
                        routing: { executor: 'claude-fast', role: 'coder' },
                    },
                }),
            });
            await events.insert({
                id: 'ev-pair-end',
                event_name: 'agent.invoke.end',
                occurred_at: '2026-06-01T10:00:05Z',
                run_id: 'r1',
                payload_json: JSON.stringify({
                    schemaVersion: 2,
                    data: {
                        agent: 'claude',
                        model: 'haiku',
                        exitCode: 0,
                        durationMs: 100,
                        routing: { executor: 'claude-fast', role: 'coder' },
                    },
                }),
            });
            const triggers: Array<string | null> = ['toString', '__proto__', 'constructor', null];
            for (const [idx, trigger] of triggers.entries()) {
                await events.insert({
                    id: `ev-esc-${idx}`,
                    event_name: 'agent.invoke.escalated',
                    occurred_at: '2026-06-01T10:01:00Z',
                    run_id: 'r1',
                    payload_json: JSON.stringify({
                        schemaVersion: 2,
                        data: { fromExecutor: 'claude-fast', trigger },
                    }),
                });
            }

            const pairings = await pairingSummary(db, {
                since: '2026-06-01T00:00:00Z',
                until: '2026-06-02T00:00:00Z',
            });
            expect(pairings).toHaveLength(1);
            const esc = pairings[0]?.escalations ?? {};
            expect(Object.getOwnPropertyDescriptor(esc, 'toString')?.value).toBe(1);
            expect(Object.getOwnPropertyDescriptor(esc, 'constructor')?.value).toBe(1);
            expect(Object.hasOwn(esc, '__proto__')).toBe(true);
            expect(Object.getOwnPropertyDescriptor(esc, '__proto__')?.value).toBe(1);
            expect(Object.hasOwn(esc, 'null')).toBe(false);
            // Global Object.prototype must remain unpolluted
            expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        } finally {
            await db.close();
        }
    });
});
