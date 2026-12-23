import type { DbAdapter } from '@gobing-ai/ts-db';
import { InboxDao } from '../dao/inbox-dao';
import { average, measuredDuration, nearestRank, selectBucketMs } from './operational-mcp';
import { buildTimeRangeClauses } from './selector-time-range';

/**
 * Operational A2A aggregation over the retained `system_events` ledger (task 1667, feature J95 R3/R4).
 *
 * Mirrors `operational-mcp.ts`: one bounded parameterized read of the cataloged
 * `a2a.request.completed` name, folded in TypeScript over half-open `[since, until)` buckets so
 * adjacent buckets never count one request twice. Legacy `a2a.message.received` /
 * `a2a.task.cancelled` rows are counted separately and never folded into request totals.
 *
 * A row whose `direction` is neither `inbound` nor `outbound` (malformed legacy payload) cannot be
 * attributed to either directional denominator, so it is left out of totals/rows instead of guessed.
 *
 * `ponytail: in-memory percentile; push into SQL or a rollup if a window exceeds ~1e6 A2A events.`
 */

/** Direction of one recorded A2A request. */
export type OperationalA2aDirection = 'inbound' | 'outbound';
/** Normalized A2A operation token; only `subscribe` is outbound (connection establishment). */
export type OperationalA2aOperation = 'card' | 'send' | 'get' | 'cancel' | 'subscribe' | 'other';
/** Outcome vocabulary shared by listener and native client telemetry. */
export type OperationalA2aOutcome = 'success' | 'failed' | 'refused' | 'cancelled' | 'unknown';

/** Dense outcome counts for one direction in one bucket (zero-filled when quiet). */
export interface OperationalA2aOutcomeCounts {
    success: number;
    failed: number;
    refused: number;
    cancelled: number;
    unknown: number;
    total: number;
}

/** One dense time bucket split by direction. */
export interface OperationalA2aVolumeBucket {
    timestamp: string;
    inbound: OperationalA2aOutcomeCounts;
    outbound: OperationalA2aOutcomeCounts;
    /** Request count per `<direction>/<operation>`; values add up to both direction totals. */
    byOperation: Record<string, number>;
}

/** Outcome counts plus measured latency for the whole window in one direction. */
export interface OperationalA2aDirectionTotals extends OperationalA2aOutcomeCounts {
    /** Mean over measured `durationMs`; null when nothing was measured, never 0. */
    avgDurationMs: number | null;
    /** Nearest-rank p95 over measured `durationMs`; null when nothing was measured, never 0. */
    p95DurationMs: number | null;
    /** Rows with no finite nonnegative `durationMs` — counted in outcomes, excluded from latency. */
    durationUnmeasured: number;
}

/** One `(direction, operation, outcome, member)` detail row in the window. */
export interface OperationalA2aRow {
    direction: OperationalA2aDirection;
    operation: OperationalA2aOperation;
    outcome: OperationalA2aOutcome;
    /** Safe peer/member label; null when the emitter did not record one. */
    member: string | null;
    /** Recorded failure reason, else `http_<status>` for a non-2xx answer; null on success or when unknown. */
    reason: string | null;
    total: number;
    avgDurationMs: number | null;
    p95DurationMs: number | null;
    durationUnmeasured: number;
    /** Latest `occurred_at` over this row's events; null when none. */
    lastRecordedAt: string | null;
}

/** Legacy intake/cancel row counts over the same window (partial coverage, never request counts). */
export interface OperationalA2aLegacy {
    messageReceived: number;
    taskCancelled: number;
}

/** Local inbox messages created in the window by current status; deliveries, never A2A requests. */
export interface OperationalA2aInbox {
    queued: number;
    claimed: number;
    delivered: number;
    failed: number;
    total: number;
}

/** Truthful coverage marking for directional request counts versus legacy rows. */
export interface OperationalA2aCoverage {
    label: string;
    notes: string[];
}

/** Truthful retention and measurement notes shown beside the operational A2A counts. */
export interface OperationalA2aRetention {
    label: string;
    notes: string[];
}

/** Resolved operational A2A summary returned by `GET /api/observability/a2a`. */
export interface OperationalA2aSummary {
    window: { since: string; until: string; bucketMs: number };
    totals: { inbound: OperationalA2aDirectionTotals; outbound: OperationalA2aDirectionTotals };
    buckets: OperationalA2aVolumeBucket[];
    rows: OperationalA2aRow[];
    legacy: OperationalA2aLegacy;
    inbox: OperationalA2aInbox;
    /** First recorded request over the whole ledger, whatever the window; null when none. */
    recordedSince: string | null;
    coverage: OperationalA2aCoverage;
    retention: OperationalA2aRetention;
}

/** Options for {@link operationalA2aSummary}; omitted `since` resolves to the earliest retained request row. */
export interface OperationalA2aSummarySpec {
    since?: string;
    until: string;
    bucketMs?: number;
}

const REQUEST_EVENT = 'a2a.request.completed';
const LEGACY_EVENT_NAMES = ['a2a.message.received', 'a2a.task.cancelled'] as const;
const LEGACY_EVENT_NAMES_SQL = LEGACY_EVENT_NAMES.map((name) => `'${name}'`).join(', ');

const COVERAGE_LABEL = 'Coverage: A2A request counts cover directional a2a.request.completed telemetry only';
const COVERAGE_NOTES = [
    'A2A request counts cover only directional a2a.request.completed rows; earlier a2a.message.received and a2a.task.cancelled rows are partial legacy coverage and are not request counts.',
    "Inbound counts come from this project's listener and outbound counts from this project's native client; remote peers' private storage is outside this denominator.",
];
const RETENTION_LABEL = 'Retention: every A2A request row is retained; no row limit applies by default';
const RETENTION_NOTES = [
    'Requests made before recording began, and rows trimmed by older Spur versions, are not recoverable.',
    'Members on this machine are reached through the local inbox, which is counted separately from A2A requests.',
    'Rows without a measured duration are counted in outcomes but excluded from average and p95 latency.',
];

interface OperationalA2aEventRow {
    event_name: string;
    occurred_at: string;
    direction: string | null;
    operation: string | null;
    outcome: string | null;
    duration_ms: number | null;
    member: string | null;
    reason: string | null;
    status_code: number | null;
}

interface Accumulator {
    success: number;
    failed: number;
    refused: number;
    cancelled: number;
    unknown: number;
    total: number;
    durations: number[];
    unmeasured: number;
    lastRecordedAt: string | null;
}

function emptyAccumulator(): Accumulator {
    return {
        success: 0,
        failed: 0,
        refused: 0,
        cancelled: 0,
        unknown: 0,
        total: 0,
        durations: [],
        unmeasured: 0,
        lastRecordedAt: null,
    };
}

function emptyCounts(): OperationalA2aOutcomeCounts {
    return { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0 };
}

function emptyDirectionTotals(): OperationalA2aDirectionTotals {
    return { ...emptyCounts(), avgDurationMs: null, p95DurationMs: null, durationUnmeasured: 0 };
}

function totalsOf(acc: Accumulator): OperationalA2aDirectionTotals {
    return {
        success: acc.success,
        failed: acc.failed,
        refused: acc.refused,
        cancelled: acc.cancelled,
        unknown: acc.unknown,
        total: acc.total,
        avgDurationMs: average(acc.durations),
        p95DurationMs: nearestRank(acc.durations, 95),
        durationUnmeasured: acc.unmeasured,
    };
}

/** Payload outcome with legacy synonyms (`ok`/`error`); absent or unrecognized is honestly `unknown`. */
function classifyOutcome(value: string | null): OperationalA2aOutcome {
    if (value === 'success' || value === 'ok') return 'success';
    if (value === 'failed' || value === 'error') return 'failed';
    if (value === 'refused') return 'refused';
    if (value === 'cancelled') return 'cancelled';
    return 'unknown';
}

function classifyOperation(value: string | null): OperationalA2aOperation {
    if (value === 'card' || value === 'send' || value === 'get' || value === 'cancel' || value === 'subscribe') {
        return value;
    }
    return 'other';
}

function classifyDirection(value: string | null): OperationalA2aDirection | null {
    if (value === 'inbound' || value === 'outbound') return value;
    return null;
}

function memberLabel(value: string | null): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

function failureReason(row: OperationalA2aEventRow, outcome: OperationalA2aOutcome): string | null {
    if (outcome === 'success') return null;
    if (typeof row.reason === 'string' && row.reason !== '') return row.reason;
    const status = row.status_code;
    return typeof status === 'number' && (status < 200 || status >= 300) ? `http_${status}` : null;
}

async function inboxCounts(db: DbAdapter, sinceMs: number, untilMs: number): Promise<OperationalA2aInbox> {
    const inbox: OperationalA2aInbox = { queued: 0, claimed: 0, delivered: 0, failed: 0, total: 0 };
    const rows = await new InboxDao(db).countByStatus(sinceMs, untilMs);
    for (const { status, count } of rows) {
        inbox.total += count;
        if (status === 'queued' || status === 'claimed' || status === 'delivered' || status === 'failed') {
            inbox[status] += count;
        }
    }
    return inbox;
}

function emptySummary(
    since: string,
    until: string,
    requestedBucketMs: number | undefined,
    inbox: OperationalA2aInbox = { queued: 0, claimed: 0, delivered: 0, failed: 0, total: 0 },
    recordedSince: string | null = null,
): OperationalA2aSummary {
    const bucketMs = selectBucketMs(0, requestedBucketMs);
    return {
        window: { since, until, bucketMs },
        totals: { inbound: emptyDirectionTotals(), outbound: emptyDirectionTotals() },
        buckets: [],
        rows: [],
        legacy: { messageReceived: 0, taskCancelled: 0 },
        inbox,
        recordedSince,
        coverage: { label: COVERAGE_LABEL, notes: [...COVERAGE_NOTES] },
        retention: { label: RETENTION_LABEL, notes: [...RETENTION_NOTES] },
    };
}

/**
 * Aggregate directional A2A request outcomes and measured latency over `[since, until)`.
 *
 * An invalid or empty range (`since`/`until` unparseable, or `until <= since`) returns zero totals
 * with no buckets or rows and never throws. A database failure propagates so the route can answer
 * 500 distinctly from an empty 200.
 */
export async function operationalA2aSummary(
    db: DbAdapter,
    spec: OperationalA2aSummarySpec,
): Promise<OperationalA2aSummary> {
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
         WHERE event_name = '${REQUEST_EVENT}'`,
    );
    const recordedSince = earliestRows[0]?.earliest ?? null;
    const inbox = await inboxCounts(db, spec.since === undefined ? 0 : Date.parse(spec.since), untilMs);
    // "All" reflects retained records: the window starts at the earliest matching row.
    const since = spec.since ?? recordedSince ?? until;
    const sinceMs = Date.parse(since);
    if (Number.isNaN(sinceMs) || untilMs <= sinceMs) {
        return emptySummary(since, until, spec.bucketMs, inbox, recordedSince);
    }

    const width = untilMs - sinceMs;
    const bucketMs = selectBucketMs(width, spec.bucketMs);
    const bucketCount = Math.max(1, Math.ceil(width / bucketMs));
    const buckets: OperationalA2aVolumeBucket[] = [];
    for (let i = 0; i < bucketCount; i++) {
        buckets.push({
            timestamp: new Date(sinceMs + i * bucketMs).toISOString(),
            inbound: emptyCounts(),
            outbound: emptyCounts(),
            byOperation: {},
        });
    }

    // `buildTimeRangeClauses` supplies the inclusive `since` lower bound and its sargable prefilter;
    // the window is half-open, so `until` is an exclusive `<`.
    const range = buildTimeRangeClauses({ since, until: null }, { column: 'occurred_at', grain: 'instant' });
    const clauses = [...range.clauses, 'julianday(occurred_at) < julianday(?)'];
    const params = [...range.params, until];
    const rows = await db.queryAll<OperationalA2aEventRow>(
        // `json_valid` guards mirror `operational-mcp.ts`: a malformed legacy payload row is counted
        // as unknown metadata instead of failing the whole window (1667 review parity).
        `SELECT occurred_at,
                event_name,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.direction') END AS direction,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.operation') END AS operation,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.outcome') END AS outcome,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.durationMs') END AS duration_ms,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.member') END AS member,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.reason') END AS reason,
                CASE WHEN json_valid(payload_json) = 1 THEN json_extract(payload_json, '$.data.statusCode') END AS status_code
         FROM system_events
         WHERE event_name = '${REQUEST_EVENT}'
           AND ${clauses.join(' AND ')}`,
        ...params,
    );

    const legacyRows = await db.queryAll<{ event_name: string; count: number }>(
        `SELECT event_name, COUNT(*) AS count
         FROM system_events
         WHERE event_name IN (${LEGACY_EVENT_NAMES_SQL})
           AND ${clauses.join(' AND ')}
         GROUP BY event_name`,
        ...params,
    );
    const legacy: OperationalA2aLegacy = { messageReceived: 0, taskCancelled: 0 };
    for (const row of legacyRows) {
        if (row.event_name === 'a2a.message.received') legacy.messageReceived = Number(row.count) || 0;
        if (row.event_name === 'a2a.task.cancelled') legacy.taskCancelled = Number(row.count) || 0;
    }

    const totals: Record<OperationalA2aDirection, Accumulator> = {
        inbound: emptyAccumulator(),
        outbound: emptyAccumulator(),
    };
    const byRow = new Map<string, { acc: Accumulator; row: OperationalA2aRow }>();

    for (const row of rows) {
        const direction = classifyDirection(row.direction);
        // A row with no recognized direction cannot be attributed; json_valid kept the window alive.
        if (direction === null) continue;
        const operation = classifyOperation(row.operation);
        const outcome = classifyOutcome(row.outcome);
        const member = memberLabel(row.member);
        const reason = failureReason(row, outcome);
        const key = JSON.stringify([direction, operation, outcome, member, reason]);
        let entry = byRow.get(key);
        if (entry === undefined) {
            entry = {
                row: {
                    direction,
                    operation,
                    outcome,
                    member,
                    reason,
                    total: 0,
                    avgDurationMs: null,
                    p95DurationMs: null,
                    durationUnmeasured: 0,
                    lastRecordedAt: null,
                },
                acc: emptyAccumulator(),
            };
            byRow.set(key, entry);
        }
        const duration = measuredDuration(row.duration_ms);
        for (const acc of [totals[direction], entry.acc]) {
            acc[outcome] += 1;
            acc.total += 1;
            if (duration === null) {
                acc.unmeasured += 1;
            } else {
                acc.durations.push(duration);
            }
            if (acc.lastRecordedAt === null || row.occurred_at > acc.lastRecordedAt) {
                acc.lastRecordedAt = row.occurred_at;
            }
        }
        const occurredMs = Date.parse(row.occurred_at);
        if (Number.isFinite(occurredMs)) {
            const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((occurredMs - sinceMs) / bucketMs)));
            const bucket = buckets[index];
            if (bucket !== undefined) {
                const counts = bucket[direction];
                counts[outcome] += 1;
                counts.total += 1;
                const name = `${direction}/${operation}`;
                bucket.byOperation[name] = (bucket.byOperation[name] ?? 0) + 1;
            }
        }
    }

    const detailRows: OperationalA2aRow[] = [...byRow.values()]
        .map(({ row, acc }) => ({
            direction: row.direction,
            operation: row.operation,
            outcome: row.outcome,
            member: row.member,
            reason: row.reason,
            total: acc.total,
            avgDurationMs: average(acc.durations),
            p95DurationMs: nearestRank(acc.durations, 95),
            durationUnmeasured: acc.unmeasured,
            lastRecordedAt: acc.lastRecordedAt,
        }))
        .sort(
            (a, b) =>
                b.total - a.total ||
                a.direction.localeCompare(b.direction) ||
                a.operation.localeCompare(b.operation) ||
                a.outcome.localeCompare(b.outcome) ||
                (a.member ?? '').localeCompare(b.member ?? '') ||
                (a.reason ?? '').localeCompare(b.reason ?? ''),
        );

    return {
        window: { since, until, bucketMs },
        totals: { inbound: totalsOf(totals.inbound), outbound: totalsOf(totals.outbound) },
        buckets,
        rows: detailRows,
        legacy,
        inbox,
        recordedSince,
        coverage: { label: COVERAGE_LABEL, notes: [...COVERAGE_NOTES] },
        retention: { label: RETENTION_LABEL, notes: [...RETENTION_NOTES] },
    };
}
