import type { DbAdapter } from '@gobing-ai/ts-db';
import { average, nearestRank, selectBucketMs } from './operational-mcp';

/**
 * Operational workflow aggregation over the durable `runs` table (task 1668, feature J95 R1/R2/R3/R4).
 *
 * Mirrors `operational-mcp.ts` / `operational-a2a.ts`: one bounded parameterized read over
 * `[since, until)` by run start time, folded in TypeScript. A run id is the primary key, so each
 * durable run contributes exactly once regardless of how many lifecycle events (`workflow.run.*`)
 * the adapter and engine emitted or how often a paused run was resumed. Dry runs are excluded with
 * the same `dry_runs` CTE as `SystemEventDao.eventSummary`.
 *
 * Stored `started_at`/`completed_at` are INTEGER epoch ms on Spur writes and ISO-8601 TEXT on
 * workflow-engine writes; both normalize to epoch ms so a window never silently drops engine runs.
 *
 * `ponytail: in-memory fold and percentile; push into SQL grouping if a window exceeds ~1e6 run rows.`
 */

/** Known nonterminal run statuses broken out in {@link OperationalWorkflowNonterminalStates}. */
export type OperationalWorkflowNonterminalState = 'running' | 'paused' | 'interrupted' | 'pending' | 'unknown';

/** Per-status nonterminal run counts; `unknown` holds any other unrecognized status. */
export interface OperationalWorkflowNonterminalStates {
    running: number;
    paused: number;
    interrupted: number;
    pending: number;
    unknown: number;
}

/** One dense time bucket of workflow run outcomes (zero-filled when quiet). */
export interface OperationalWorkflowVolumeBucket {
    timestamp: string;
    done: number;
    failed: number;
    cancelled: number;
    nonterminal: number;
    total: number;
    /** Run count per workflow name; values add up to `total`. */
    byWorkflow: Record<string, number>;
}

/** Outcome counts plus measured terminal latency for the whole window. */
export interface OperationalWorkflowTotals {
    done: number;
    failed: number;
    cancelled: number;
    nonterminal: number;
    total: number;
    nonterminalStates: OperationalWorkflowNonterminalStates;
    /** Mean over measured terminal `completed_at - started_at`; null when nothing was measured, never 0. */
    avgDurationMs: number | null;
    /** Nearest-rank p95 over measured terminal durations; null when nothing was measured, never 0. */
    p95DurationMs: number | null;
    /** Runs with no measured terminal duration — counted in outcomes, excluded from latency. */
    durationUnmeasured: number;
}

/** Per-workflow-name outcome breakdown, measured latency and latest start time in the window. */
export interface OperationalWorkflowRow {
    workflowName: string;
    done: number;
    failed: number;
    cancelled: number;
    nonterminal: number;
    total: number;
    avgDurationMs: number | null;
    p95DurationMs: number | null;
    durationUnmeasured: number;
    /** Latest `started_at` over this workflow's runs in the window; null when none. */
    lastStartedAt: string | null;
}

/** Outcome shown on one recent run row; `unknown` is an unrecognized persisted status. */
export type OperationalWorkflowRunOutcome = 'success' | 'failed' | 'cancelled' | 'nonterminal' | 'unknown';

/** One bounded recent durable run row, newest first; `id` feeds Trace navigation. */
export interface OperationalWorkflowRecentRun {
    id: string;
    workflowName: string;
    status: string;
    outcome: OperationalWorkflowRunOutcome;
    startedAt: string;
    completedAt: string | null;
    durationMs: number | null;
    /** Object the run works on, as `<kind>:<id>` (`task:1669`, `feature:F12`); null when none was recorded. */
    relatedTo: string | null;
}

/** Truthful coverage marking for durable-run volume versus lifecycle events. */
export interface OperationalWorkflowCoverage {
    label: string;
    notes: string[];
}

/** Truthful retention and duration-measurement notes shown beside the workflow counts. */
export interface OperationalWorkflowRetention {
    label: string;
    notes: string[];
}

/** Resolved operational workflow summary returned by `GET /api/observability/workflow`. */
export interface OperationalWorkflowSummary {
    window: { since: string; until: string; bucketMs: number };
    totals: OperationalWorkflowTotals;
    buckets: OperationalWorkflowVolumeBucket[];
    workflows: OperationalWorkflowRow[];
    recentRuns: OperationalWorkflowRecentRun[];
    /** Start of the first kept non-dry run, whatever the window; null when none. */
    recordedSince: string | null;
    coverage: OperationalWorkflowCoverage;
    retention: OperationalWorkflowRetention;
}

/** Options for {@link operationalWorkflowSummary}; omitted `since` resolves to the earliest retained non-dry run. */
export interface OperationalWorkflowSummarySpec {
    since?: string;
    until: string;
    bucketMs?: number;
}

type RunOutcomeBucket = 'done' | 'failed' | 'cancelled' | 'nonterminal';

const RECENT_RUN_LIMIT = 50;

const COVERAGE_LABEL = 'Coverage: workflow volume counts come from durable runs rows (one per run id, current status)';
const COVERAGE_NOTES = [
    'Each counted run is one durable runs row for its run id, placed by its started_at in the window; its current status is counted once, so pausing, resuming or duplicate lifecycle events never add volume.',
    'Rows whose metadata marks dry runs (metadata_json.dryRun true/1) are excluded; malformed metadata is treated as a normal run.',
    'Workflow lifecycle events (workflow.run.started, workflow.run.finalized) remain for diagnostics and are not counted as run volume.',
];
const RETENTION_LABEL = 'Retention: every durable runs row of this project is kept; no row limit applies';
const RETENTION_NOTES = [
    'Lifecycle workflows stay open as long as their task or feature, so overall average and p95 can span days; compare latency per workflow.',
    'Workflow counts read the durable runs table of this project database only; runs outside this database are outside this denominator.',
    'Duration is completed_at minus started_at only for terminal rows (done, failed, cancelled) with a parseable completed_at at or after started_at; every other row is durationUnmeasured and excluded from average and p95 latency.',
];

const DRY_RUNS_CTE = `dry_runs AS MATERIALIZED (
    SELECT id FROM runs
    WHERE instr(metadata_json, 'dryRun') > 0
      AND json_valid(metadata_json) = 1
      AND json_extract(metadata_json, '$.dryRun') IN (1, 'true')
)`;

/**
 * Epoch-ms rendering for one timestamp column: INTEGER epoch ms passes through, and a value too small
 * to be one (below 1e11, March 1973) is epoch seconds (1681 R10); ISO-8601 TEXT (and
 * other SQLite time strings) parses via `julianday`; malformed values become NULL and never throw.
 */
function epochMsSql(column: string): string {
    return `(CASE WHEN typeof(${column}) IN ('integer', 'real') THEN CAST(${column} * (CASE WHEN ${column} < 100000000000 THEN 1000 ELSE 1 END) AS INTEGER) ELSE CAST(ROUND((julianday(${column}) - 2440587.5) * 86400000.0) AS INTEGER) END)`;
}

const STARTED_MS_SQL = epochMsSql('r.started_at');
const COMPLETED_MS_SQL = epochMsSql('r.completed_at');

interface OperationalWorkflowRunRow {
    id: string;
    workflow_name: string | null;
    status: string | null;
    started_ms: number | null;
    completed_ms: number | null;
    related_to: string | null;
}

interface Accumulator {
    done: number;
    failed: number;
    cancelled: number;
    nonterminal: number;
    total: number;
    nonterminalStates: OperationalWorkflowNonterminalStates;
    durations: number[];
    unmeasured: number;
    lastStartedMs: number | null;
}

function emptyAccumulator(): Accumulator {
    return {
        done: 0,
        failed: 0,
        cancelled: 0,
        nonterminal: 0,
        total: 0,
        nonterminalStates: { running: 0, paused: 0, interrupted: 0, pending: 0, unknown: 0 },
        durations: [],
        unmeasured: 0,
        lastStartedMs: null,
    };
}

function emptyNonterminalStates(): OperationalWorkflowNonterminalStates {
    return { running: 0, paused: 0, interrupted: 0, pending: 0, unknown: 0 };
}

function emptyTotals(): OperationalWorkflowTotals {
    return {
        done: 0,
        failed: 0,
        cancelled: 0,
        nonterminal: 0,
        total: 0,
        nonterminalStates: emptyNonterminalStates(),
        avgDurationMs: null,
        p95DurationMs: null,
        durationUnmeasured: 0,
    };
}

function emptyCounts(): OperationalWorkflowVolumeBucket {
    return { timestamp: '', done: 0, failed: 0, cancelled: 0, nonterminal: 0, total: 0, byWorkflow: {} };
}

function emptySummary(
    since: string,
    until: string,
    requestedBucketMs: number | undefined,
    recordedSince: string | null = null,
): OperationalWorkflowSummary {
    const bucketMs = selectBucketMs(0, requestedBucketMs);
    return {
        window: { since, until, bucketMs },
        totals: emptyTotals(),
        buckets: [],
        workflows: [],
        recentRuns: [],
        recordedSince,
        coverage: { label: COVERAGE_LABEL, notes: [...COVERAGE_NOTES] },
        retention: { label: RETENTION_LABEL, notes: [...RETENTION_NOTES] },
    };
}

/** Durable status → outcome bucket, optional nonterminal state and recent-run outcome. */
function classifyStatus(status: string | null): {
    bucket: RunOutcomeBucket;
    state: keyof OperationalWorkflowNonterminalStates | null;
    outcome: OperationalWorkflowRunOutcome;
} {
    if (status === 'done') return { bucket: 'done', state: null, outcome: 'success' };
    if (status === 'failed') return { bucket: 'failed', state: null, outcome: 'failed' };
    if (status === 'cancelled') return { bucket: 'cancelled', state: null, outcome: 'cancelled' };
    if (status === 'running' || status === 'paused' || status === 'interrupted' || status === 'pending') {
        return { bucket: 'nonterminal', state: status, outcome: 'nonterminal' };
    }
    return { bucket: 'nonterminal', state: 'unknown', outcome: 'unknown' };
}

/** Fleet members run under a generated `spur-member-<runId>` name; they count as one workflow. */
function workflowLabel(value: string | null): string {
    if (typeof value !== 'string' || value === '') return 'unknown';
    return value.startsWith('spur-member-') ? 'spur-member' : value;
}

interface RunSubjectRow {
    run_id: string;
    wbs: string | null;
    feature: string | null;
    tasks: string | null;
}

/** The task or feature a run was started with, from its first state snapshot's workflow vars. */
async function startedSubjects(db: DbAdapter, runIds: readonly string[]): Promise<Map<string, string>> {
    const subjects = new Map<string, string>();
    if (runIds.length === 0) return subjects;
    const rows = await db.queryAll<RunSubjectRow>(
        `SELECT run_id,
                NULLIF(json_extract(data_json, '$.effectiveVars.wbs'), '') AS wbs,
                COALESCE(
                    NULLIF(json_extract(data_json, '$.effectiveVars.feature'), ''),
                    NULLIF(json_extract(data_json, '$.effectiveVars.featureId'), '')
                ) AS feature,
                json_extract(data_json, '$.effectiveVars.tasks') AS tasks
         FROM (SELECT run_id, CASE WHEN json_valid(data_json) THEN data_json END AS data_json, MIN(rowid)
               FROM workflow_states
               WHERE run_id IN (${runIds.map(() => '?').join(', ')})
               GROUP BY run_id)`,
        ...runIds,
    );
    for (const row of rows) {
        const wbs = row.wbs ?? (row.feature === null ? taskList(row.tasks) : null);
        if (wbs !== null) subjects.set(row.run_id, `task:${wbs}`);
        else if (row.feature !== null) subjects.set(row.run_id, `feature:${row.feature}`);
    }
    return subjects;
}

/** `["1669","1670"]` → `1669, 1670`; null for anything that is not a non-empty JSON list. */
function taskList(value: string | null): string | null {
    try {
        const parsed: unknown = JSON.parse(value ?? 'null');
        return Array.isArray(parsed) && parsed.length > 0 ? parsed.join(', ') : null;
    } catch {
        return null;
    }
}

function finiteNumber(value: number | null): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Aggregate unique durable workflow runs by outcome and workflow name over `[since, until)`.
 *
 * An invalid or empty range (`since`/`until` unparseable, or `until <= since`) returns zero totals
 * with no buckets, workflows or recent runs and never throws. A database failure propagates so the
 * route can answer 500 distinctly from an empty 200.
 */
export async function operationalWorkflowSummary(
    db: DbAdapter,
    spec: OperationalWorkflowSummarySpec,
): Promise<OperationalWorkflowSummary> {
    const until = spec.until;
    const untilMs = Date.parse(until);
    if (Number.isNaN(untilMs)) {
        return emptySummary(spec.since ?? until, until, spec.bucketMs);
    }

    if (spec.since !== undefined && !(Date.parse(spec.since) < untilMs)) {
        return emptySummary(spec.since, until, spec.bucketMs);
    }

    const earliestRows = await db.queryAll<{ earliest: number | null }>(
        `WITH ${DRY_RUNS_CTE}
         SELECT MIN(${STARTED_MS_SQL}) AS earliest
         FROM runs r
         WHERE r.id NOT IN (SELECT id FROM dry_runs)`,
    );
    const earliest = finiteNumber(earliestRows[0]?.earliest ?? null);
    const recordedSince = earliest === null ? null : new Date(earliest).toISOString();
    // "All" reflects retained runs: the window starts at the earliest non-dry run.
    const since = spec.since ?? recordedSince ?? until;
    const sinceMs = Date.parse(since);
    if (Number.isNaN(sinceMs) || untilMs <= sinceMs) {
        return emptySummary(since, until, spec.bucketMs, recordedSince);
    }

    const width = untilMs - sinceMs;
    const bucketMs = selectBucketMs(width, spec.bucketMs);
    const bucketCount = Math.max(1, Math.ceil(width / bucketMs));
    const buckets: OperationalWorkflowVolumeBucket[] = [];
    for (let i = 0; i < bucketCount; i++) {
        buckets.push({ ...emptyCounts(), timestamp: new Date(sinceMs + i * bucketMs).toISOString() });
    }

    const rows = await db.queryAll<OperationalWorkflowRunRow>(
        `WITH ${DRY_RUNS_CTE}
         SELECT r.id AS id,
                r.workflow_name AS workflow_name,
                r.status AS status,
                ${STARTED_MS_SQL} AS started_ms,
                ${COMPLETED_MS_SQL} AS completed_ms,
                COALESCE(
                    NULLIF(r.external_key, ''),
                    (SELECT 'task:' || l.wbs FROM task_run_links l
                     WHERE l.run_id = r.id ORDER BY l.created_at DESC LIMIT 1),
                    CASE WHEN json_valid(r.metadata_json)
                         THEN 'feature:' || NULLIF(json_extract(r.metadata_json, '$.featureId'), '') END
                ) AS related_to
         FROM runs r
         WHERE ${STARTED_MS_SQL} >= ?
           AND ${STARTED_MS_SQL} < ?
           AND r.id NOT IN (SELECT id FROM dry_runs)`,
        sinceMs,
        untilMs,
    );

    const totals = emptyAccumulator();
    const byWorkflow = new Map<string, Accumulator>();
    const recent: Array<OperationalWorkflowRecentRun & { startedMs: number }> = [];

    for (const row of rows) {
        const startedMs = finiteNumber(row.started_ms);
        // The SQL window predicate already drops unparseable start times; guard defensively.
        if (startedMs === null) continue;
        const completedMs = finiteNumber(row.completed_ms);
        const status = typeof row.status === 'string' ? row.status : null;
        const { bucket: bucketKey, state, outcome } = classifyStatus(status);
        const workflowName = workflowLabel(row.workflow_name);
        const durationMs =
            bucketKey !== 'nonterminal' && completedMs !== null && completedMs >= startedMs
                ? completedMs - startedMs
                : null;

        let workflowAcc = byWorkflow.get(workflowName);
        if (workflowAcc === undefined) {
            workflowAcc = emptyAccumulator();
            byWorkflow.set(workflowName, workflowAcc);
        }
        for (const acc of [totals, workflowAcc]) {
            acc[bucketKey] += 1;
            acc.total += 1;
            if (state !== null) acc.nonterminalStates[state] += 1;
            if (durationMs === null) {
                acc.unmeasured += 1;
            } else {
                acc.durations.push(durationMs);
            }
            if (acc.lastStartedMs === null || startedMs > acc.lastStartedMs) {
                acc.lastStartedMs = startedMs;
            }
        }

        const bucket = buckets[Math.min(bucketCount - 1, Math.max(0, Math.floor((startedMs - sinceMs) / bucketMs)))];
        if (bucket !== undefined) {
            bucket[bucketKey] += 1;
            bucket.total += 1;
            bucket.byWorkflow[workflowName] = (bucket.byWorkflow[workflowName] ?? 0) + 1;
        }

        recent.push({
            id: row.id,
            workflowName,
            status: status ?? '',
            outcome,
            startedAt: new Date(startedMs).toISOString(),
            completedAt: completedMs === null ? null : new Date(completedMs).toISOString(),
            durationMs,
            relatedTo: row.related_to,
            startedMs,
        });
    }

    const workflows: OperationalWorkflowRow[] = [...byWorkflow.entries()]
        .map(([workflowName, acc]) => ({
            workflowName,
            done: acc.done,
            failed: acc.failed,
            cancelled: acc.cancelled,
            nonterminal: acc.nonterminal,
            total: acc.total,
            avgDurationMs: average(acc.durations),
            p95DurationMs: nearestRank(acc.durations, 95),
            durationUnmeasured: acc.unmeasured,
            lastStartedAt: acc.lastStartedMs === null ? null : new Date(acc.lastStartedMs).toISOString(),
        }))
        .sort((a, b) => b.total - a.total || a.workflowName.localeCompare(b.workflowName));

    const newest = recent
        .sort((a, b) => b.startedMs - a.startedMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .slice(0, RECENT_RUN_LIMIT);
    const subjects = await startedSubjects(
        db,
        newest.filter((run) => run.relatedTo === null).map((run) => run.id),
    );
    const recentRuns: OperationalWorkflowRecentRun[] = newest.map((run) => ({
        id: run.id,
        workflowName: run.workflowName,
        status: run.status,
        outcome: run.outcome,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        durationMs: run.durationMs,
        relatedTo: run.relatedTo ?? subjects.get(run.id) ?? null,
    }));

    return {
        window: { since, until, bucketMs },
        totals: {
            done: totals.done,
            failed: totals.failed,
            cancelled: totals.cancelled,
            nonterminal: totals.nonterminal,
            total: totals.total,
            nonterminalStates: { ...totals.nonterminalStates },
            avgDurationMs: average(totals.durations),
            p95DurationMs: nearestRank(totals.durations, 95),
            durationUnmeasured: totals.unmeasured,
        },
        buckets,
        workflows,
        recentRuns,
        recordedSince,
        coverage: { label: COVERAGE_LABEL, notes: [...COVERAGE_NOTES] },
        retention: { label: RETENTION_LABEL, notes: [...RETENTION_NOTES] },
    };
}
