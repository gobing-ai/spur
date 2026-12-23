import type { DbAdapter } from '@gobing-ai/ts-db';
import { buildTimeRangeClauses } from './selector-time-range';

/**
 * Operational MCP aggregation over the retained `system_events` ledger (task 1666, feature J95 R1/R2).
 *
 * Mirrors `protocol-usage.ts`: one bounded parameterized read of the existing `mcp.tool.called` /
 * `mcp.tool.failed` catalog names, folded in TypeScript. Unlike the inclusive protocol-usage window,
 * this query is half-open `[since, until)` so adjacent buckets never count one attempt twice.
 *
 * `ponytail: in-memory percentile; push into SQL or a rollup if a window exceeds ~1e6 protocol events.`
 */

/** One dense time bucket of MCP tool-call outcomes (all fields zero-filled when quiet). */
export interface OperationalMcpVolumeBucket {
    timestamp: string;
    success: number;
    failed: number;
    refused: number;
    total: number;
    /** Call count per tool; values add up to `total`. */
    byTool: Record<string, number>;
}

/** Outcome counts plus measured latency for the whole window or one tool. */
export interface OperationalMcpOutcomeTotals {
    success: number;
    failed: number;
    refused: number;
    total: number;
    /** Mean over measured `durationMs`; null when nothing was measured, never 0. */
    avgDurationMs: number | null;
    /** Nearest-rank p95 over measured `durationMs`; null when nothing was measured, never 0. */
    p95DurationMs: number | null;
    /** Rows with no finite nonnegative `durationMs` — counted in outcomes, excluded from latency. */
    durationUnmeasured: number;
}

/** Per-tool outcome breakdown, measured latency and latest call time in the window. */
export interface OperationalMcpToolRow extends OperationalMcpOutcomeTotals {
    tool: string;
    /** Latest `occurred_at` over this tool's rows in the window; null when none. */
    lastCalledAt: string | null;
}

/** Truthful retention and measurement notes shown beside the operational MCP counts. */
export interface OperationalMcpRetention {
    label: string;
    notes: string[];
}

/** Resolved operational MCP summary returned by `GET /api/observability/mcp`. */
export interface OperationalMcpSummary {
    window: { since: string; until: string; bucketMs: number };
    totals: OperationalMcpOutcomeTotals;
    buckets: OperationalMcpVolumeBucket[];
    tools: OperationalMcpToolRow[];
    /** First recorded call over the whole ledger, whatever the window; null when none. */
    recordedSince: string | null;
    retention: OperationalMcpRetention;
}

/** Options for {@link operationalMcpSummary}; omitted `since` resolves to the earliest retained row. */
export interface OperationalMcpSummarySpec {
    since?: string;
    until: string;
    bucketMs?: number;
}

const MCP_EVENT_NAMES = ['mcp.tool.called', 'mcp.tool.failed'] as const;
const MCP_EVENT_NAMES_SQL = MCP_EVENT_NAMES.map((name) => `'${name}'`).join(', ');
const MAX_BUCKETS = 240;

const RETENTION_LABEL = 'Retention: every MCP tool call row is retained; no row limit applies by default';
const RETENTION_NOTES = [
    'Counts cover calls addressed to this project; every project keeps its own ledger.',
    'Calls made before recording began, and rows trimmed by older Spur versions, are not recoverable.',
    'Rows without a measured duration are counted in outcomes but excluded from average and p95 latency.',
];

type McpOutcome = 'success' | 'failed' | 'refused';

interface OperationalMcpEventRow {
    event_name: string;
    occurred_at: string;
    tool: string | null;
    outcome: string | null;
    duration_ms: number | null;
}

interface Accumulator {
    success: number;
    failed: number;
    refused: number;
    total: number;
    durations: number[];
    unmeasured: number;
    lastCalledAt: string | null;
}

function emptyAccumulator(): Accumulator {
    return { success: 0, failed: 0, refused: 0, total: 0, durations: [], unmeasured: 0, lastCalledAt: null };
}

/** Payload outcome wins; absent or unrecognized values fall back to the event name. */
function classifyOutcome(eventName: string, outcome: string | null): McpOutcome {
    if (outcome === 'ok' || outcome === 'success') return 'success';
    if (outcome === 'refused') return 'refused';
    if (outcome === 'error' || outcome === 'failed') return 'failed';
    return eventName === 'mcp.tool.called' ? 'success' : 'failed';
}

/** Measure one duration: finite nonnegative numbers only; everything else is counted, never timed. */
export function measuredDuration(value: number | null): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Mean over measured durations; null when nothing was measured. */
export function average(values: readonly number[]): number | null {
    if (values.length === 0) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Nearest-rank percentile over measured durations; null when nothing was measured. */
export function nearestRank(values: readonly number[], percentile: number): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const rank = Math.ceil((percentile / 100) * sorted.length);
    return sorted[Math.min(Math.max(rank - 1, 0), sorted.length - 1)] ?? null;
}

/** Millisecond timestamps require integral widths; double the default or requested width under the 240 cap. */
export function selectBucketMs(width: number, requested: number | undefined): number {
    let bucketMs =
        requested !== undefined && Number.isFinite(requested) && requested > 0
            ? Math.ceil(requested)
            : width <= 3_600_000
              ? 60_000
              : width <= 21_600_000
                ? 300_000
                : width <= 86_400_000
                  ? 900_000
                  : width <= 604_800_000
                    ? 3_600_000
                    : 86_400_000;
    while (Math.ceil(width / bucketMs) > MAX_BUCKETS) {
        bucketMs *= 2;
    }
    return bucketMs;
}

function retention(): OperationalMcpRetention {
    return { label: RETENTION_LABEL, notes: [...RETENTION_NOTES] };
}

function emptyTotals(): OperationalMcpOutcomeTotals {
    return {
        success: 0,
        failed: 0,
        refused: 0,
        total: 0,
        avgDurationMs: null,
        p95DurationMs: null,
        durationUnmeasured: 0,
    };
}

function emptySummary(
    since: string,
    until: string,
    requestedBucketMs: number | undefined,
    recordedSince: string | null = null,
): OperationalMcpSummary {
    const bucketMs = selectBucketMs(0, requestedBucketMs);
    return {
        window: { since, until, bucketMs },
        totals: emptyTotals(),
        buckets: [],
        tools: [],
        recordedSince,
        retention: retention(),
    };
}

/**
 * Aggregate MCP tool-call outcomes and measured latency over `[since, until)`.
 *
 * An invalid or empty range (`since`/`until` unparseable, or `until <= since`) returns zero totals
 * with no buckets or tools and never throws. A database failure propagates so the route can answer
 * 500 distinctly from an empty 200.
 */
export async function operationalMcpSummary(
    db: DbAdapter,
    spec: OperationalMcpSummarySpec,
): Promise<OperationalMcpSummary> {
    const until = spec.until;
    const untilMs = Date.parse(until);
    if (Number.isNaN(untilMs)) {
        return emptySummary(spec.since ?? until, until, spec.bucketMs);
    }

    if (spec.since !== undefined && !(Date.parse(spec.since) < untilMs)) {
        return emptySummary(spec.since, until, spec.bucketMs);
    }

    const earliestRows = await db.queryAll<{ earliest: string | null }>(
        `SELECT MIN(occurred_at) AS earliest
         FROM system_events
         WHERE event_name IN (${MCP_EVENT_NAMES_SQL})`,
    );
    const recordedSince = earliestRows[0]?.earliest ?? null;
    // "All" reflects retained records: the window starts at the earliest matching row.
    const since = spec.since ?? recordedSince ?? until;
    const sinceMs = Date.parse(since);
    if (Number.isNaN(sinceMs) || untilMs <= sinceMs) {
        return emptySummary(since, until, spec.bucketMs, recordedSince);
    }

    const width = untilMs - sinceMs;
    const bucketMs = selectBucketMs(width, spec.bucketMs);
    const bucketCount = Math.max(1, Math.ceil(width / bucketMs));
    const buckets: OperationalMcpVolumeBucket[] = [];
    for (let i = 0; i < bucketCount; i++) {
        buckets.push({
            timestamp: new Date(sinceMs + i * bucketMs).toISOString(),
            success: 0,
            failed: 0,
            refused: 0,
            total: 0,
            byTool: {},
        });
    }

    // `buildTimeRangeClauses` supplies the inclusive `since` lower bound and its sargable prefilter;
    // the window is half-open, so `until` is an exclusive `<`.
    const range = buildTimeRangeClauses({ since, until: null }, { column: 'occurred_at', grain: 'instant' });
    const clauses = [...range.clauses, 'julianday(occurred_at) < julianday(?)'];
    const params = [...range.params, until];
    const rows = await db.queryAll<OperationalMcpEventRow>(
        // `json_valid` guards mirror `SystemEventDao.eventSummary`: a malformed legacy payload row is
        // counted with unknown tool / event-name outcome instead of failing the whole window (1666 review).
        `SELECT occurred_at,
                event_name,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.tool') END AS tool,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.outcome') END AS outcome,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.durationMs') END AS duration_ms
         FROM system_events
         WHERE event_name IN (${MCP_EVENT_NAMES_SQL})
           AND ${clauses.join(' AND ')}`,
        ...params,
    );

    const totals = emptyAccumulator();
    const byTool = new Map<string, Accumulator>();

    for (const row of rows) {
        const outcome = classifyOutcome(row.event_name, row.outcome);
        const tool = row.tool ?? 'unknown';
        let toolAcc = byTool.get(tool);
        if (toolAcc === undefined) {
            toolAcc = emptyAccumulator();
            byTool.set(tool, toolAcc);
        }
        const duration = measuredDuration(row.duration_ms);
        for (const acc of [totals, toolAcc]) {
            acc[outcome] += 1;
            acc.total += 1;
            if (duration === null) {
                acc.unmeasured += 1;
            } else {
                acc.durations.push(duration);
            }
            if (acc.lastCalledAt === null || row.occurred_at > acc.lastCalledAt) {
                acc.lastCalledAt = row.occurred_at;
            }
        }
        const occurredMs = Date.parse(row.occurred_at);
        if (Number.isFinite(occurredMs)) {
            const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((occurredMs - sinceMs) / bucketMs)));
            const bucket = buckets[index];
            if (bucket !== undefined) {
                bucket[outcome] += 1;
                bucket.total += 1;
                bucket.byTool[tool] = (bucket.byTool[tool] ?? 0) + 1;
            }
        }
    }

    const tools: OperationalMcpToolRow[] = [...byTool.entries()]
        .map(([tool, acc]) => ({
            tool,
            success: acc.success,
            failed: acc.failed,
            refused: acc.refused,
            total: acc.total,
            avgDurationMs: average(acc.durations),
            p95DurationMs: nearestRank(acc.durations, 95),
            durationUnmeasured: acc.unmeasured,
            lastCalledAt: acc.lastCalledAt,
        }))
        .sort((a, b) => b.total - a.total || a.tool.localeCompare(b.tool));

    return {
        window: { since, until, bucketMs },
        totals: {
            success: totals.success,
            failed: totals.failed,
            refused: totals.refused,
            total: totals.total,
            avgDurationMs: average(totals.durations),
            p95DurationMs: nearestRank(totals.durations, 95),
            durationUnmeasured: totals.unmeasured,
        },
        buckets,
        tools,
        recordedSince,
        retention: retention(),
    };
}
