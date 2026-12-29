import type { DbAdapter } from '@gobing-ai/ts-db';

/** Raw system_event row returned by query. */
export interface SystemEventRow {
    id: string;
    event_name: string;
    occurred_at: string;
    actor: string | null;
    payload_json: string | null;
    /** Workflow/agent run the event belongs to (task 0369). Null for planning events. */
    run_id: string | null;
    /** Entity kind for planning events (e.g. `task`, `feature`). Null for workflow/agent events. */
    entity_kind: string | null;
    /** Entity id for planning events. Null for workflow/agent events. */
    entity_id: string | null;
    /**
     * Global monotonic ledger cursor assigned at persist time (task 0531).
     * Null only for legacy pre-0369 rows that predate the column.
     */
    sequence: number | null;
}

/** Input for inserting a system event. */
export interface CreateSystemEventInput {
    id: string;
    event_name: string;
    /** ISO timestamp; persisted verbatim (the tap supplies `new Date().toISOString()`). */
    occurred_at: string;
    actor?: string | null;
    /** Pre-serialized JSON payload (`JSON.stringify(event)`), or null. */
    payload_json?: string | null;
    /** Correlation: the workflow/agent run id (task 0369). */
    run_id?: string | null;
    /** Correlation: the planning entity kind (e.g. `task`, `feature`). */
    entity_kind?: string | null;
    /** Correlation: the planning entity id. */
    entity_id?: string | null;
    /**
     * Optional explicit sequence. Omitted (or null) → a global monotonic
     * ledger cursor is auto-assigned on insert (task 0531).
     */
    sequence?: number | null;
}

/**
 * Exclusive keyset cursor for newest-first pagination (task 0372).
 * Rows strictly older than `(occurred_at, id)` are returned; concurrent inserts
 * with a newer timestamp cannot reappear on later pages.
 */
export interface SystemEventQueryCursor {
    /** ISO timestamp of the last row of the previous page. */
    occurred_at: string;
    /** Primary key of the last row of the previous page (tie-break). */
    id: string;
}

/** Filter options for {@link SystemEventDao.query}. */
export interface SystemEventQuery {
    /** Filter by event name (e.g. `task.updated`). */
    name?: string;
    /**
     * Multi-value event-name filter (task 0372). Applied as `event_name IN (...)`.
     * Empty arrays are ignored (no filter).
     */
    names?: readonly string[];
    /**
     * Event-name prefix filter (task 0372), e.g. `task` → `event_name LIKE 'task.%'`.
     * Catalog validation is the caller's responsibility (history endpoint rejects
     * uncataloged prefixes before reaching the DAO).
     */
    prefix?: string;
    /** ISO timestamp — only events strictly newer than this are returned. */
    since?: string;
    /** Filter by run id (task 0369 correlation column). */
    run_id?: string;
    /** Filter by entity kind (e.g. `task`, `feature`). */
    entity_kind?: string;
    /** Filter by entity id. */
    entity_id?: string;
    /** Filter by actor column (task 0372). */
    actor?: string;
    /**
     * Exclusive keyset cursor (task 0372). When set, only rows strictly older
     * than this position are returned (`ORDER BY occurred_at DESC, id DESC`).
     */
    before?: SystemEventQueryCursor;
    /** Max rows to return (newest first). Default 100. */
    limit?: number;
}

/** A single per-prefix retention quota: keep at most `quota` rows for `prefix`. */
export interface SystemEventRetentionQuota {
    /** Event-name prefix (e.g. `task`, `queue`) this quota applies to. */
    prefix: string;
    /** Maximum rows to retain for this prefix; older rows are pruned. `null` keeps every row. */
    quota: number | null;
}

/** Ordered set of per-prefix retention quotas consumed by {@link SystemEventDao.pruneQuotas}. */
export type SystemEventRetentionQuotas = ReadonlyArray<SystemEventRetentionQuota>;

/** Window bounds for {@link SystemEventDao.routingSummary}. Inclusive on both ends. */
export interface RoutingSummaryWindow {
    /** Inclusive lower bound (ISO timestamp). */
    since: string;
    /** Inclusive upper bound (ISO timestamp). */
    until: string;
}

/**
 * One (role, executor) pair aggregated over a window (task 0546 R1).
 * `role` is null for dispatches that carried no role (a pure pin); the
 * `source` field keeps pinned (`explicit`) runs separate from role-resolved
 * (`role` / `default`) evidence (R4). Both are nullable because a routing
 * block admits an executor without role or source — `json_extract` of an
 * absent key yields NULL (0546 review P3).
 */
export interface RoutingSummaryPair {
    /** Role the run was serving; null when the dispatch recorded no role. */
    role: string | null;
    /** Executor that served the role. */
    executor: string;
    /** Selection source recorded on the dispatch (`role` | `explicit` | `default` | `phase` | `stage` | `priority`); null when absent. */
    source: string | null;
    /** Number of dispatches (`agent.invoke.start` rows with attribution) for the pair. */
    runs: number;
    /**
     * Number of escalations that started from this pair's executor on runs of
     * this role, joined by `run_id` (task 0546 R1). Zero when the pair never
     * escalated — absence, not a null.
     */
    escalations: number;
}

/** Result of {@link SystemEventDao.routingSummary}: pairs plus the window actually covered (R5). */
export interface RoutingSummaryResult {
    /** The inclusive window the counts cover — reported, never implied. */
    window: RoutingSummaryWindow;
    /** Aggregated pairs, highest run count first. */
    pairs: RoutingSummaryPair[];
}

/** Options for {@link SystemEventDao.routingSummary}. */
export interface RoutingSummaryQuery {
    /** Inclusive lower bound (ISO); defaults to {@link ROUTING_SUMMARY_DEFAULT_WINDOW_MS} before `until`. */
    since?: string;
    /** Inclusive upper bound (ISO); defaults to now. */
    until?: string;
}

/** Filter options for {@link SystemEventDao.decisionSummary} (task 1096 R1). */
export interface DecisionSummaryQuery {
    /** Inclusive lower bound (ISO timestamp); unset scans the whole ledger. */
    since?: string;
    /** Restrict the aggregation to one decision id. */
    decisionId?: string;
}

/**
 * One (decisionId × maker) group aggregated over `decision.end` rows
 * (task 1096 R1). Raw `durationMs`/`confidence` values ride the group so the
 * app layer computes percentiles without a second query; rows whose payload
 * lacks a usable decisionId/maker (non-JSON or partial) are excluded rather
 * than imputed as an unknown group, mirroring {@link routingSummary} (R5).
 */
export interface DecisionSummaryGroup {
    decisionId: string;
    maker: string;
    /** Number of `decision.end` rows in the group — one per invocation; a rejected call never produces `end`. */
    samples: number;
    /** Rows whose `$.data.source` is `model` — the answer was accepted, no fallback served. */
    accepted: number;
    /** Fallback counts by `$.data.reason` over `source = 'default'` rows in the group. */
    fallbacks: Record<string, number>;
    /** Earliest `occurred_at` in the group. */
    firstSeen: string;
    /** Latest `occurred_at` in the group. */
    lastSeen: string;
    /** Numeric `$.data.durationMs` values (percentile input; null/non-numeric excluded). */
    durationMs: number[];
    /** Numeric `$.data.confidence` values (median input; nulls excluded — median reports null when empty). */
    confidence: number[];
}

/** The `decision.end` facts an outcome write needs (task 1263 R2). */
export interface DecisionEndRow {
    readonly decisionId: string;
    /** Run the invocation belonged to; the outcome row is copied onto it. */
    readonly runId: string | null;
    /** `$.data.source` of the end row: `model` (accepted) or `default` (fallback). */
    readonly source: string | null;
    /** `String($.data.value)` — the config `outcomeMap` key; null when the value was absent. */
    readonly value: string | null;
}

/** One invocation's (value, outcome) pair (task 1263 R4). */
export interface DecisionOutcomePair {
    readonly decisionId: string;
    readonly maker: string;
    /** `model` for an accepted answer, `default` for a served fallback (null on a legacy row). */
    readonly source: string | null;
    readonly value: string | null;
    readonly outcome: string;
}

/**
 * Default "bounded recent" window for {@link SystemEventDao.routingSummary}
 * (task 0546 frozen names — "no unbounded scan"). One week of ledger.
 */
export const ROUTING_SUMMARY_DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Query parameters specifying the time window and bucketing interval for event summary aggregation.
 */
export interface EventSummarySpec {
    since: string;
    until?: string;
    bucketMs?: number;
}

/**
 * Aggregated event volume in a single time bucket broken down by prefix and severity.
 */
export interface EventSummaryVolumeBucket {
    timestamp: string;
    total: number;
    byPrefix: Record<string, number>;
    bySeverity: { info: number; warning: number; error: number; unknown: number };
}

/**
 * Aggregate summary for a top occurring event type.
 *
 * `avgDurationMs` is the mean of recorded durations (v2 `data.durationMs` or
 * legacy top-level `durationMs`); `null` when none of the type's events
 * recorded a duration. `failureCount` is the number of events of this type
 * with presentation severity `error`.
 */
export interface EventSummaryTopType {
    name: string;
    prefix: string;
    count: number;
    latestAt: string;
    avgDurationMs: number | null;
    failureCount: number;
    bySeverity: {
        info: number;
        warning: number;
        error: number;
        unknown: number;
    };
}

/**
 * Representation of a recently failed event.
 */
export interface EventSummaryRecentError {
    id: string;
    name: string;
    occurredAt: string;
    message: string;
    refId?: string;
    jobId?: string;
}

/**
 * Comprehensive summary result containing window info, KPIs, volume buckets, top types, and recent errors.
 */
export interface EventSummaryResult {
    window: { since: string; until: string };
    totalEvents: number;
    errorEventCount: number;
    warningEventCount: number;
    eventVolumeBuckets: EventSummaryVolumeBucket[];
    topEventTypes: EventSummaryTopType[];
    recentErrors: EventSummaryRecentError[];
}

/** Column list every {@link SystemEventDao.query} projection returns, in row order. */
const SYSTEM_EVENT_COLUMNS =
    'id, event_name, occurred_at, actor, payload_json, run_id, entity_kind, entity_id, sequence';

/** One parameterized `system_events` INSERT, ready for any adapter or transaction handle. */
export interface SystemEventInsertStatement {
    sql: string;
    params: readonly unknown[];
}

/**
 * The single `system_events` insert statement, shared by {@link SystemEventDao.insert} and by
 * producers that must write an event inside their OWN transaction (the inbox, G11 R3): sharing
 * the statement is what keeps the ledger cursor assignment identical on both paths.
 *
 * `sequence` is auto-assigned as a global monotonic ledger cursor when omitted: the
 * `MAX(sequence)` subquery runs under the same statement's write lock, so concurrent inserts
 * cannot both read the same max. An explicit sequence (tests, backfills) is honored verbatim.
 */
export function systemEventInsertSql(input: CreateSystemEventInput): SystemEventInsertStatement {
    return {
        sql: `INSERT INTO system_events (${SYSTEM_EVENT_COLUMNS})
              SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                     CASE WHEN ?9 IS NULL THEN COALESCE(MAX(sequence), 0) + 1 ELSE ?9 END
              FROM system_events`,
        params: [
            input.id,
            input.event_name,
            input.occurred_at,
            input.actor ?? null,
            input.payload_json ?? null,
            input.run_id ?? null,
            input.entity_kind ?? null,
            input.entity_id ?? null,
            input.sequence ?? null,
        ],
    };
}

/**
 * DAO for the append-only `system_events` ledger, written by the server
 * EventBus tap (task 0189 wave A / 0198) and the CLI planning emitter
 * (task 0249). Retention is enforced per-prefix by the caller via
 * {@link pruneQuotas}; the DAO itself owns no policy constant. Raw SQL over
 * `DbAdapter` — same pattern as {@link PlanningEventDao}; apps/server never
 * imports ts-db.
 */
export class SystemEventDao {
    constructor(private readonly db: DbAdapter) {}

    /**
     * Insert a single system event. Correlation columns default to null so a
     * caller with no run or entity identity (and any pre-0369 caller) writes a
     * row that reads back cleanly (R4).
     *
     * `sequence` is auto-assigned as a global monotonic ledger cursor when the
     * caller omits it (task 0531): the follow helper keys off `sequence >
     * cursor`, so every persisted row must carry one. The assignment is one
     * atomic `INSERT ... SELECT` — the `MAX(sequence)` subquery runs under the
     * same statement's write lock, so concurrent inserts cannot both read the
     * same max. An explicit sequence (tests, backfills) is honored verbatim.
     */
    async insert(input: CreateSystemEventInput): Promise<void> {
        const statement = systemEventInsertSql(input);
        await this.db.run(statement.sql, ...statement.params);
    }

    /**
     * 1740: record one durable quota climb before its dispatch. Awaiting the insert is the
     * contract — a climb that cannot be recorded must not be dispatched (fail closed).
     * Deduplicated by (runId, stage, attempt): a replay of the same dispatch attempt returns
     * `false` without writing a second row.
     */
    async recordQuotaClimb(input: {
        id: string;
        runId: string;
        batchId: string;
        wbs: string;
        stage: string;
        attempt: number;
        fromExecutor: string;
        fromTier: string;
        toExecutor: string;
        toTier: string;
        reason: string;
        occurredAt?: string;
    }): Promise<boolean> {
        const existing = await this.db.queryFirst<{ n: number }>(
            `SELECT COUNT(*) AS n FROM system_events
             WHERE event_name = 'agent.quota.climb'
               AND run_id = ?1
               AND json_valid(payload_json)
               AND json_extract(payload_json, '$.stage') = ?2
               AND json_extract(payload_json, '$.attempt') = ?3`,
            input.runId,
            input.stage,
            input.attempt,
        );
        if ((existing?.n ?? 0) > 0) return false;
        const payload = JSON.stringify({
            batchId: input.batchId,
            wbs: input.wbs,
            stage: input.stage,
            attempt: input.attempt,
            runId: input.runId,
            fromExecutor: input.fromExecutor,
            fromTier: input.fromTier,
            toExecutor: input.toExecutor,
            toTier: input.toTier,
            reason: input.reason,
        });
        await this.insert({
            id: input.id,
            event_name: 'agent.quota.climb',
            occurred_at: input.occurredAt ?? new Date().toISOString(),
            payload_json: payload,
            run_id: input.runId,
            entity_kind: 'task',
            entity_id: input.wbs,
        });
        return true;
    }

    /** 1740: how many quota climbs this batch has already consumed (the cap is per batch). */
    async countQuotaClimbs(batchId: string): Promise<number> {
        const row = await this.db.queryFirst<{ n: number }>(
            `SELECT COUNT(*) AS n FROM system_events
             WHERE event_name = 'agent.quota.climb'
               AND json_valid(payload_json)
               AND json_extract(payload_json, '$.batchId') = ?1`,
            batchId,
        );
        return row?.n ?? 0;
    }

    /** 1741: the batch's recorded quota climbs, oldest first, for the run trace. */
    async listQuotaClimbs(batchId: string): Promise<
        Array<{
            runId?: string;
            wbs?: string;
            stage?: string;
            fromTier?: string;
            toTier?: string;
            fromExecutor?: string;
            toExecutor?: string;
            reason?: string;
        }>
    > {
        const rows = await this.db.queryAll<{ payload_json: string | null }>(
            `SELECT payload_json FROM system_events
             WHERE event_name = 'agent.quota.climb'
               AND json_valid(payload_json)
               AND json_extract(payload_json, '$.batchId') = ?1
             ORDER BY occurred_at ASC, id ASC`,
            batchId,
        );
        const out: Array<{
            runId?: string;
            wbs?: string;
            stage?: string;
            fromTier?: string;
            toTier?: string;
            fromExecutor?: string;
            toExecutor?: string;
            reason?: string;
        }> = [];
        for (const row of rows) {
            try {
                const parsed = JSON.parse(row.payload_json ?? '') as Record<string, unknown>;
                const pick = (key: string): string | undefined =>
                    typeof parsed[key] === 'string' ? (parsed[key] as string) : undefined;
                out.push({
                    ...(pick('runId') !== undefined ? { runId: pick('runId') } : {}),
                    ...(pick('wbs') !== undefined ? { wbs: pick('wbs') } : {}),
                    ...(pick('stage') !== undefined ? { stage: pick('stage') } : {}),
                    ...(pick('fromTier') !== undefined ? { fromTier: pick('fromTier') } : {}),
                    ...(pick('toTier') !== undefined ? { toTier: pick('toTier') } : {}),
                    ...(pick('fromExecutor') !== undefined ? { fromExecutor: pick('fromExecutor') } : {}),
                    ...(pick('toExecutor') !== undefined ? { toExecutor: pick('toExecutor') } : {}),
                    ...(pick('reason') !== undefined ? { reason: pick('reason') } : {}),
                });
            } catch {
                // Malformed ledger row: skipped, never fatal for the trace.
            }
        }
        return out;
    }

    /**
     * Delete the oldest rows beyond each prefix's retention quota (R2).
     * Scoping is per-prefix: one prefix's overflow can never evict another
     * prefix's rows. When `prefix` is supplied, only that prefix's quota is
     * enforced — used by the insert-time backstop for efficiency. No-op when
     * the table holds `quota` or fewer rows for every pruned prefix.
     *
     * Returns the total number of rows deleted across all pruned prefixes
     * (R5 — return-count contract).
     *
     * A missing or unmigrated `system_events` table logs and returns 0,
     * never throws (R4) — mirrors {@link query}'s safety pattern.
     */
    async pruneQuotas(quotas: SystemEventRetentionQuotas, prefix?: string): Promise<number> {
        try {
            const entries = prefix !== undefined ? quotas.filter((q) => q.prefix === prefix) : quotas;
            let deleted = 0;
            for (const { prefix: p, quota } of entries) {
                if (quota === null) continue;
                const escaped = p.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
                const pattern = `${escaped}.%`;
                const before = await this.db.queryFirst<{ c: number }>(
                    "SELECT COUNT(*) AS c FROM system_events WHERE event_name LIKE ?1 ESCAPE '\\'",
                    pattern,
                );
                await this.db.run(
                    `DELETE FROM system_events
                     WHERE event_name LIKE ?1 ESCAPE '\\'
                     AND id NOT IN (
                         SELECT id FROM system_events
                         WHERE event_name LIKE ?1 ESCAPE '\\'
                         ORDER BY occurred_at DESC
                         LIMIT ?2
                     )`,
                    pattern,
                    quota,
                );
                const after = await this.db.queryFirst<{ c: number }>(
                    "SELECT COUNT(*) AS c FROM system_events WHERE event_name LIKE ?1 ESCAPE '\\'",
                    pattern,
                );
                deleted += Math.max(0, (before?.c ?? 0) - (after?.c ?? 0));
            }
            return deleted;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return 0;
            }
            throw error;
        }
    }
    /**
     * Query events newest-first, optionally filtered by name(s), prefix, since,
     * actor, the indexed correlation columns (`run_id`, `entity_kind`,
     * `entity_id` — task 0369), and an exclusive keyset cursor (`before` —
     * task 0372). Filters compose with AND and are applied in SQL, never by
     * post-filtering a prefetched page.
     *
     * Ordering is `occurred_at DESC, id DESC` so a `(occurred_at, id)` cursor is
     * a total order: concurrent inserts newer than the cursor cannot reappear on
     * later pages, and rows older than the cursor are never skipped.
     *
     * Returns `[]` if the table is absent (e.g. an unmigrated DB) so a missing
     * ledger never breaks the history endpoint.
     */
    async query(spec: SystemEventQuery = {}): Promise<SystemEventRow[]> {
        const limit = spec.limit ?? 100;
        // Clause fragments + bound params assembled together so IN / LIKE /
        // keyset predicates share one parameter counter with the simple equals.
        const clauses: string[] = [];
        const params: Array<string | number> = [];
        const pushEq = (column: string, value: string) => {
            params.push(value);
            clauses.push(`${column} = ?${params.length}`);
        };

        if (spec.name !== undefined) pushEq('event_name', spec.name);
        if (spec.names !== undefined && spec.names.length > 0) {
            const placeholders: string[] = [];
            for (const name of spec.names) {
                params.push(name);
                placeholders.push(`?${params.length}`);
            }
            clauses.push(`event_name IN (${placeholders.join(', ')})`);
        }
        if (spec.prefix !== undefined) {
            // Prefix is a cataloged family name (`task`, `workflow`, …), never a
            // user-supplied LIKE pattern — still escape LIKE metacharacters so a
            // future prefix containing `_` cannot broaden the match.
            const escaped = spec.prefix.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
            params.push(`${escaped}.%`);
            clauses.push(`event_name LIKE ?${params.length} ESCAPE '\\'`);
        }
        if (spec.since !== undefined) {
            params.push(spec.since);
            clauses.push(`occurred_at > ?${params.length}`);
        }
        if (spec.run_id !== undefined) pushEq('run_id', spec.run_id);
        if (spec.entity_kind !== undefined) pushEq('entity_kind', spec.entity_kind);
        if (spec.entity_id !== undefined) pushEq('entity_id', spec.entity_id);
        if (spec.actor !== undefined) pushEq('actor', spec.actor);
        if (spec.before !== undefined) {
            // Exclusive keyset: strictly older than the previous page's last row.
            params.push(spec.before.occurred_at);
            const atIdx = params.length;
            params.push(spec.before.id);
            const idIdx = params.length;
            clauses.push(`(occurred_at < ?${atIdx} OR (occurred_at = ?${atIdx} AND id < ?${idIdx}))`);
        }

        const where = clauses.length === 0 ? '' : `WHERE ${clauses.join(' AND ')}`;
        params.push(limit);

        try {
            return await this.db.queryAll<SystemEventRow>(
                `SELECT ${SYSTEM_EVENT_COLUMNS}
                 FROM system_events
                 ${where}
                 ORDER BY occurred_at DESC, id DESC
                 LIMIT ?${params.length}`,
                ...params,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return [];
            }
            throw error;
        }
    }

    /** Count retained events by name prefix without reading their payloads. */
    async countByPrefix({ since }: { since: string }): Promise<Array<{ prefix: string; count: number }>> {
        try {
            const rows = await this.db.queryAll<{ prefix: string; count: number }>(
                `SELECT CASE WHEN instr(event_name, '.') > 0
                            THEN substr(event_name, 1, instr(event_name, '.') - 1)
                            ELSE event_name END AS prefix,
                        COUNT(*) AS count
                 FROM system_events
                 WHERE occurred_at >= ?1
                 GROUP BY prefix
                 HAVING prefix <> ''
                 ORDER BY count DESC, MAX(occurred_at) DESC, prefix ASC`,
                since,
            );
            return rows.map(({ prefix, count }) => ({ prefix, count: Number(count) }));
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) return [];
            throw error;
        }
    }

    /** Kept rows and oldest kept timestamp per prefix, so a caller can tell where trimming has bitten. */
    async retainedByPrefix(): Promise<Array<{ prefix: string; count: number; oldestAt: string }>> {
        return await this.db.queryAll(
            `SELECT substr(event_name, 1, instr(event_name, '.') - 1) AS prefix,
                    COUNT(*) AS count, MIN(occurred_at) AS oldestAt
             FROM system_events
             WHERE instr(event_name, '.') > 1
             GROUP BY prefix ORDER BY prefix`,
        );
    }

    /**
     * Keyset-follow over the append-only ledger (G4 R8 / task 0531): rows with
     * `sequence > afterSequence` in ascending `(sequence, id)` order, capped at
     * `limit`. The sequence column is a monotonically increasing row marker, so
     * this is the follow source for wait/reconnect consumers — the app-side
     * `followSystemEventsAfter` helper owns the cursor/poll loop over this.
     * Mirrors {@link query}'s safety pattern: a missing table returns `[]`.
     */
    async follow(afterSequence: number, limit = 100): Promise<SystemEventRow[]> {
        try {
            return await this.db.queryAll<SystemEventRow>(
                `SELECT ${SYSTEM_EVENT_COLUMNS}
                 FROM system_events
                 WHERE sequence > ?1
                 ORDER BY sequence ASC, id ASC
                 LIMIT ?2`,
                afterSequence,
                limit,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return [];
            }
            throw error;
        }
    }

    /**
     * Return the maximum sequence number present in the ledger, or 0 if empty.
     */
    async latestSequence(): Promise<number> {
        try {
            const rows = await this.db.queryAll<{ max_seq: number | null }>(
                'SELECT MAX(sequence) as max_seq FROM system_events',
            );
            return rows[0]?.max_seq ?? 0;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return 0;
            }
            throw error;
        }
    }

    /**
     * Aggregate role→executor routing over a bounded window in one indexed
     * round trip (task 0546 R1/R2).
     *
     * The answer to "which executor served which role, how often, and how often
     * did it escalate" is computed in SQL — never by sifting a fixed row window
     * client-side (the failure mode feature J3 fixed on this ledger). The
     * `event_name` + window predicates are served by the composite
     * `idx_system_events_name_occurred` index (task 0546 R2); the escalation
     * join uses the indexed `run_id` column, so work is bounded to the
     * attribution families and result size does not depend on unrelated event
     * families.
     *
     * Counts:
     * - `runs` — `agent.invoke.start` rows carrying a routing block, grouped by
     *   (role, executor, source). Start (not exit) is the dispatch moment, so a
     *   run is never double-counted, and an escalated re-dispatch is its own
     *   serve on the executor it landed on.
     * - `escalations` — `agent.invoke.escalated` rows whose `fromExecutor` and
     *   `run_id` match the pair's dispatch: "this pairing started too cheap and
     *   had to escalate", not "this pairing was escalated to".
     *
     * Pre-attribution rows (no routing metadata — `data.routing.executor` is
     * NULL) and malformed payloads (non-JSON) are excluded from counts rather
     * than imputed as an unknown role (R5); the covered window is reported on
     * the result. Rows with a NULL `role` (pure pins) group under `role: null`.
     *
     * Mirrors {@link query}'s safety pattern: a missing table returns an empty
     * result rather than throwing.
     */
    async routingSummary(spec: RoutingSummaryQuery = {}): Promise<RoutingSummaryResult> {
        const until = spec.until ?? new Date().toISOString();
        const since = spec.since ?? new Date(Date.parse(until) - ROUTING_SUMMARY_DEFAULT_WINDOW_MS).toISOString();
        try {
            const rows = await this.db.queryAll<RoutingSummaryPair>(
                `WITH routed AS MATERIALIZED (
                     SELECT id, run_id, occurred_at,
                            json_extract(payload_json, '$.data.routing.role') AS role,
                            json_extract(payload_json, '$.data.routing.executor') AS executor,
                            json_extract(payload_json, '$.data.routing.source') AS source,
                            -- One dispatch row per (run_id, executor): the earliest. An
                            -- escalation record names only run_id + fromExecutor, so it is
                            -- attributed to a single dispatch — the one that started the
                            -- run on that executor — never fanned out to every (role,
                            -- source) group sharing the pair (0546 review P3).
                            ROW_NUMBER() OVER (
                                PARTITION BY run_id, json_extract(payload_json, '$.data.routing.executor')
                                ORDER BY occurred_at, id
                            ) AS rn
                     FROM system_events
                     WHERE event_name = 'agent.invoke.start'
                       AND occurred_at >= ?1 AND occurred_at <= ?2
                       AND json_valid(payload_json) = 1
                       AND json_extract(payload_json, '$.data.routing.executor') IS NOT NULL
                 ),
                 esc AS MATERIALIZED (
                     SELECT id, run_id,
                            json_extract(payload_json, '$.data.fromExecutor') AS from_executor
                     FROM system_events
                     WHERE event_name = 'agent.invoke.escalated'
                       AND occurred_at >= ?1 AND occurred_at <= ?2
                       AND json_valid(payload_json) = 1
                       AND json_extract(payload_json, '$.data.fromExecutor') IS NOT NULL
                 )
                 SELECT r.role AS role,
                        r.executor AS executor,
                        r.source AS source,
                        COUNT(DISTINCT r.id) AS runs,
                        COUNT(DISTINCT e.id) AS escalations
                 FROM routed r
                 LEFT JOIN esc e
                   ON r.rn = 1 AND r.run_id IS NOT NULL
                  AND e.run_id = r.run_id AND e.from_executor = r.executor
                 GROUP BY r.role, r.executor, r.source
                 -- Deterministic tie order: runs DESC, executor ASC, then the
                 -- group keys (SQLite NULLs sort first on ASC) — equal-count
                 -- pairs must not come back in optimizer-dependent order.
                 ORDER BY runs DESC, r.executor ASC, r.role ASC, r.source ASC`,
                since,
                until,
            );
            return { window: { since, until }, pairs: rows };
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return { window: { since, until }, pairs: [] };
            }
            throw error;
        }
    }

    /**
     * The `decision.end` row one invocation closed with (task 1263 R2): the outcome verb needs its
     * `decisionId` and its `run_id` (the outcome row is copied onto the same run). `undefined`
     * when no end row carries that invocation id — the caller refuses the write.
     */
    async decisionEndByInvocation(invocationId: string): Promise<DecisionEndRow | undefined> {
        const row = await this.db.queryFirst<{
            decision_id: string | null;
            run_id: string | null;
            source: string | null;
            value: unknown;
        }>(
            `SELECT json_extract(payload_json, '$.data.decisionId') AS decision_id,
                    run_id,
                    json_extract(payload_json, '$.data.source') AS source,
                    json_extract(payload_json, '$.data.value') AS value
             FROM system_events
             WHERE event_name = 'decision.end'
               AND json_valid(payload_json) = 1
               AND json_extract(payload_json, '$.data.invocationId') = ?
             ORDER BY sequence DESC
             LIMIT 1`,
            invocationId,
        );
        if (row === undefined || row.decision_id === null) return undefined;
        return {
            decisionId: row.decision_id,
            runId: row.run_id,
            source: row.source,
            value: row.value === null || row.value === undefined ? null : String(row.value),
        };
    }

    /** The outcome already recorded for one invocation, if any (first write wins). */
    async decisionOutcomeByInvocation(invocationId: string): Promise<string | undefined> {
        const row = await this.db.queryFirst<{ outcome: string | null }>(
            `SELECT json_extract(payload_json, '$.data.outcome') AS outcome
             FROM system_events
             WHERE event_name = 'decision.outcome'
               AND json_valid(payload_json) = 1
               AND json_extract(payload_json, '$.data.invocationId') = ?
             ORDER BY sequence ASC
             LIMIT 1`,
            invocationId,
        );
        return row?.outcome ?? undefined;
    }

    /**
     * (value, outcome) pairs for every invocation that recorded an outcome (task 1263 R4). The
     * app layer joins them to its config `outcomeMap`; the DAO only reports what the ledger says.
     */
    async decisionOutcomePairs(spec: DecisionSummaryQuery = {}): Promise<DecisionOutcomePair[]> {
        const clauses: string[] = [
            "e.event_name = 'decision.end'",
            'json_valid(e.payload_json) = 1',
            "json_extract(e.payload_json, '$.data.invocationId') IS NOT NULL",
            "json_extract(e.payload_json, '$.data.decisionId') IS NOT NULL",
            "json_extract(e.payload_json, '$.data.maker') IS NOT NULL",
        ];
        const params: string[] = [];
        if (spec.since !== undefined) {
            params.push(spec.since);
            clauses.push(`e.occurred_at >= ?${params.length}`);
        }
        if (spec.decisionId !== undefined) {
            params.push(spec.decisionId);
            clauses.push(`json_extract(e.payload_json, '$.data.decisionId') = ?${params.length}`);
        }
        const rows = await this.db.queryAll<{
            decision_id: string;
            maker: string;
            source: string | null;
            value: unknown;
            outcome: string;
        }>(
            `SELECT json_extract(e.payload_json, '$.data.decisionId') AS decision_id,
                    json_extract(e.payload_json, '$.data.maker') AS maker,
                    json_extract(e.payload_json, '$.data.source') AS source,
                    json_extract(e.payload_json, '$.data.value') AS value,
                    json_extract(o.payload_json, '$.data.outcome') AS outcome
             FROM system_events e
             JOIN system_events o
               ON o.event_name = 'decision.outcome'
              AND json_valid(o.payload_json) = 1
              AND json_extract(o.payload_json, '$.data.invocationId')
                  = json_extract(e.payload_json, '$.data.invocationId')
             WHERE ${clauses.join(' AND ')}
             ORDER BY e.sequence ASC`,
            ...params,
        );
        return rows.map((row) => ({
            decisionId: row.decision_id,
            maker: row.maker,
            source: row.source,
            value: row.value === null || row.value === undefined ? null : String(row.value),
            outcome: row.outcome,
        }));
    }

    /**
     * Aggregate recorded decision outcomes per (decisionId × maker) from
     * `decision.end` rows in one SQL round trip (task 1096 R1), following the
     * {@link routingSummary} pattern. Only `decision.end` rows count — each
     * invocation closes exactly once, and a rejected call (caller mistake)
     * never produces `end`, so caller mistakes never lower acceptance.
     * Confidence rides the end row's `$.data.confidence` (task 1095), so the
     * report needs no join.
     *
     * `accepted` counts `$.data.source = 'model'`; `fallbacks` counts rows by
     * `$.data.reason` among `source = 'default'`. Rows with a NULL decisionId
     * or maker (non-JSON or partial payloads) are excluded from groups rather
     * than imputed as an unknown id. Raw duration/confidence values are
     * returned for app-side percentiles; null and non-numeric values are
     * dropped from those arrays only — the row still counts as a sample.
     *
     * Mirrors {@link query}'s safety pattern: a missing table returns `[]`.
     */
    async decisionSummary(spec: DecisionSummaryQuery = {}): Promise<DecisionSummaryGroup[]> {
        // Shared WHERE builder so both passes bind since/decisionId identically.
        const buildFilter = (): { clauses: string[]; params: Array<string> } => {
            const clauses = [
                "event_name = 'decision.end'",
                'json_valid(payload_json) = 1',
                "json_extract(payload_json, '$.data.decisionId') IS NOT NULL",
                "json_extract(payload_json, '$.data.maker') IS NOT NULL",
            ];
            const params: Array<string> = [];
            if (spec.since !== undefined) {
                params.push(spec.since);
                clauses.push(`occurred_at >= ?${params.length}`);
            }
            if (spec.decisionId !== undefined) {
                params.push(spec.decisionId);
                clauses.push(`json_extract(payload_json, '$.data.decisionId') = ?${params.length}`);
            }
            return { clauses, params };
        };
        try {
            const groupFilter = buildFilter();
            const rows = await this.db.queryAll<{
                decision_id: string;
                maker: string;
                samples: number;
                accepted: number | null;
                first_seen: string;
                last_seen: string;
                durations_json: string | null;
                confidences_json: string | null;
            }>(
                `SELECT
                    json_extract(payload_json, '$.data.decisionId') AS decision_id,
                    json_extract(payload_json, '$.data.maker') AS maker,
                    COUNT(*) AS samples,
                    SUM(CASE WHEN json_extract(payload_json, '$.data.source') = 'model' THEN 1 ELSE 0 END) AS accepted,
                    MIN(occurred_at) AS first_seen,
                    MAX(occurred_at) AS last_seen,
                    json_group_array(
                        CASE WHEN typeof(json_extract(payload_json, '$.data.durationMs')) IN ('integer', 'real')
                             THEN json_extract(payload_json, '$.data.durationMs') END
                    ) AS durations_json,
                    json_group_array(
                        CASE WHEN typeof(json_extract(payload_json, '$.data.confidence')) IN ('integer', 'real')
                             THEN json_extract(payload_json, '$.data.confidence') END
                    ) AS confidences_json
                 FROM system_events
                 WHERE ${groupFilter.clauses.join('\n                   AND ')}
                 GROUP BY decision_id, maker
                 -- Deterministic tie order: samples DESC, then the group keys —
                 -- equal-count groups must not come back in optimizer-dependent order.
                 ORDER BY samples DESC, decision_id ASC, maker ASC`,
                ...groupFilter.params,
            );
            const fallbackFilter = buildFilter();
            const fallbackRows = await this.db.queryAll<{
                decision_id: string;
                maker: string;
                reason: string;
                count: number;
            }>(
                `SELECT
                    json_extract(payload_json, '$.data.decisionId') AS decision_id,
                    json_extract(payload_json, '$.data.maker') AS maker,
                    json_extract(payload_json, '$.data.reason') AS reason,
                    COUNT(*) AS count
                 FROM system_events
                 WHERE ${fallbackFilter.clauses.join('\n                   AND ')}
                   AND json_extract(payload_json, '$.data.source') = 'default'
                   AND json_extract(payload_json, '$.data.reason') IS NOT NULL
                 GROUP BY decision_id, maker, reason`,
                ...fallbackFilter.params,
            );
            const fallbacksByGroup = new Map<string, Record<string, number>>();
            for (const row of fallbackRows) {
                const key = `${row.decision_id}\u0000${row.maker}`;
                const bucket = fallbacksByGroup.get(key) ?? {};
                bucket[row.reason] = Number(row.count);
                fallbacksByGroup.set(key, bucket);
            }
            return rows.map((row) => {
                const key = `${row.decision_id}\u0000${row.maker}`;
                const numeric = (json: string | null): number[] => {
                    try {
                        const parsed: unknown = JSON.parse(json ?? '[]');
                        return Array.isArray(parsed) ? parsed.filter((v): v is number => typeof v === 'number') : [];
                    } catch {
                        return [];
                    }
                };
                return {
                    decisionId: row.decision_id,
                    maker: row.maker,
                    samples: Number(row.samples),
                    accepted: Number(row.accepted ?? 0),
                    fallbacks: fallbacksByGroup.get(key) ?? {},
                    firstSeen: row.first_seen,
                    lastSeen: row.last_seen,
                    durationMs: numeric(row.durations_json),
                    confidence: numeric(row.confidences_json),
                };
            });
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return [];
            }
            throw error;
        }
    }

    /**
     * Compute aggregated KPI totals, time-bucketed event volume, top event types,
     * and recent event errors across a time window.
     *
     * Computed entirely in SQL over occurred_at / event_name with severity extracted
     * via json_extract(payload_json, '$.presentation.severity').
     */
    async eventSummary(spec: EventSummarySpec): Promise<EventSummaryResult> {
        const until = spec.until ?? new Date().toISOString();
        const since = spec.since;
        const sinceMs = Date.parse(since);
        const untilMs = Date.parse(until);

        if (Number.isNaN(sinceMs) || Number.isNaN(untilMs) || untilMs <= sinceMs) {
            return {
                window: { since, until },
                totalEvents: 0,
                errorEventCount: 0,
                warningEventCount: 0,
                eventVolumeBuckets: [],
                topEventTypes: [],
                recentErrors: [],
            };
        }

        const width = untilMs - sinceMs;
        let bucketMs =
            spec.bucketMs !== undefined && Number.isFinite(spec.bucketMs) && spec.bucketMs > 0
                ? spec.bucketMs
                : width <= 3_600_000
                  ? 60_000
                  : width <= 21_600_000
                    ? 300_000
                    : width <= 86_400_000
                      ? 900_000
                      : width <= 604_800_000
                        ? 3_600_000
                        : 86_400_000;

        while (Math.ceil((untilMs - sinceMs) / bucketMs) > 240) {
            bucketMs *= 2;
        }

        const bucketCount = Math.max(1, Math.ceil((untilMs - sinceMs) / bucketMs));
        const buckets: EventSummaryVolumeBucket[] = [];
        for (let i = 0; i < bucketCount; i++) {
            buckets.push({
                timestamp: new Date(sinceMs + i * bucketMs).toISOString(),
                total: 0,
                byPrefix: {},
                bySeverity: { info: 0, warning: 0, error: 0, unknown: 0 },
            });
        }

        try {
            // Materialize dry-run run IDs once instead of re-evaluating json_extract
            // per event row across 4 separate scans (8-12x faster on 68k+ events).
            // Use exact millisecond epoch via julianday() and clamp into [0, bucketCount - 1]
            // so sub-second windows preserve sum(buckets[i].total) === totalEvents.
            const DRY_RUNS_CTE = `dry_runs AS MATERIALIZED (
                SELECT id FROM runs
                WHERE instr(metadata_json, 'dryRun') > 0
                  AND json_valid(metadata_json) = 1
                  AND json_extract(metadata_json, '$.dryRun') IN (1, 'true')
            )`;

            // 1 + 2 + 3. Single-pass scan for KPI totals, dense volume buckets, AND top event types.
            // Exact millisecond rounding via julianday() + clamping preserves sum(buckets[i].total) === totalEvents.
            const groupedRows = await this.db.queryAll<{
                bucket_idx: number;
                name: string;
                sev: string;
                cnt: number;
                latest_at: string;
                dur_sum: number;
                dur_cnt: number;
            }>(
                `WITH ${DRY_RUNS_CTE}
                SELECT
                    MIN(
                        ?5 - 1,
                        MAX(
                            0,
                            CAST(
                                FLOOR((ROUND((julianday(se.occurred_at) - 2440587.5) * 86400000.0) - ?3) / ?4)
                                AS INTEGER
                            )
                        )
                    ) AS bucket_idx,
                    se.event_name AS name,
                    COALESCE(
                        CASE WHEN instr(se.payload_json, 'severity') > 0 AND json_valid(se.payload_json) = 1
                             THEN COALESCE(
                                 json_extract(se.payload_json, '$.presentation.severity'),
                                 json_extract(se.payload_json, '$.data.severity'),
                                 json_extract(se.payload_json, '$.severity')
                             ) END,
                        'unknown'
                    ) AS sev,
                    COUNT(*) AS cnt,
                    MAX(se.occurred_at) AS latest_at,
                    SUM(
                        CASE
                            WHEN instr(se.payload_json, 'durationMs') > 0 AND json_valid(se.payload_json) = 1 AND typeof(COALESCE(
                                json_extract(se.payload_json, '$.data.durationMs'),
                                json_extract(se.payload_json, '$.durationMs')
                            )) IN ('integer', 'real')
                            THEN COALESCE(
                                json_extract(se.payload_json, '$.data.durationMs'),
                                json_extract(se.payload_json, '$.durationMs')
                            )
                            ELSE 0
                        END
                    ) AS dur_sum,
                    SUM(
                        CASE
                            WHEN instr(se.payload_json, 'durationMs') > 0 AND json_valid(se.payload_json) = 1 AND typeof(COALESCE(
                                json_extract(se.payload_json, '$.data.durationMs'),
                                json_extract(se.payload_json, '$.durationMs')
                            )) IN ('integer', 'real')
                            THEN 1
                            ELSE 0
                        END
                    ) AS dur_cnt
                FROM system_events se
                WHERE se.occurred_at >= ?1 AND se.occurred_at < ?2
                  AND (se.run_id IS NULL OR se.run_id NOT IN (SELECT id FROM dry_runs))
                GROUP BY bucket_idx, se.event_name, sev`,
                since,
                until,
                sinceMs,
                bucketMs,
                bucketCount,
            );

            let totalEvents = 0;
            let errorEventCount = 0;
            let warningEventCount = 0;
            const byType = new Map<
                string,
                {
                    name: string;
                    prefix: string;
                    count: number;
                    latestAt: string;
                    durSum: number;
                    durCnt: number;
                    failureCount: number;
                    bySeverity: { info: number; warning: number; error: number; unknown: number };
                }
            >();
            for (const row of groupedRows) {
                const idx = Math.max(0, Math.min(buckets.length - 1, Number(row.bucket_idx)));
                const b = buckets[idx];
                const cnt = Number(row.cnt);
                const dotIdx = row.name.indexOf('.');
                const prefix = dotIdx > 0 ? row.name.slice(0, dotIdx) : row.name;
                totalEvents += cnt;
                if (row.sev === 'error') errorEventCount += cnt;
                else if (row.sev === 'warning') warningEventCount += cnt;
                const sevKey: 'info' | 'warning' | 'error' | 'unknown' =
                    row.sev === 'info' || row.sev === 'warning' || row.sev === 'error' ? row.sev : 'unknown';
                if (b !== undefined) {
                    b.total += cnt;
                    b.byPrefix[prefix] = (b.byPrefix[prefix] ?? 0) + cnt;
                    b.bySeverity[sevKey] += cnt;
                }
                const prev = byType.get(row.name);
                const durSum = Number(row.dur_sum ?? 0);
                const durCnt = Number(row.dur_cnt ?? 0);
                const failures = row.sev === 'error' ? cnt : 0;
                if (prev === undefined) {
                    const bySeverity = { info: 0, warning: 0, error: 0, unknown: 0 };
                    bySeverity[sevKey] = cnt;
                    byType.set(row.name, {
                        name: row.name,
                        prefix,
                        count: cnt,
                        latestAt: row.latest_at,
                        durSum,
                        durCnt,
                        failureCount: failures,
                        bySeverity,
                    });
                } else {
                    prev.count += cnt;
                    if (row.latest_at > prev.latestAt) prev.latestAt = row.latest_at;
                    prev.durSum += durSum;
                    prev.durCnt += durCnt;
                    prev.failureCount += failures;
                    prev.bySeverity[sevKey] += cnt;
                }
            }
            const topEventTypes = Array.from(byType.values())
                .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
                .slice(0, 10)
                .map((t) => ({
                    name: t.name,
                    prefix: t.prefix,
                    count: t.count,
                    latestAt: t.latestAt,
                    avgDurationMs: t.durCnt > 0 ? t.durSum / t.durCnt : null,
                    failureCount: t.failureCount,
                    bySeverity: t.bySeverity,
                }));

            // 4. Recent event errors (suppress companion workflow.run.finalized when workflow.run.failed exists for the same run)
            const recentRows = await this.db.queryAll<{
                id: string;
                name: string;
                occurred_at: string;
                message: string | null;
                ref_id: string | null;
                job_id: string | null;
            }>(
                `WITH ${DRY_RUNS_CTE}
                SELECT
                    se.id,
                    se.event_name AS name,
                    se.occurred_at,
                    CASE
                        WHEN json_valid(se.payload_json) = 1 THEN COALESCE(
                            json_extract(se.payload_json, '$.presentation.summary'),
                            json_extract(se.payload_json, '$.presentation.title'),
                            json_extract(se.payload_json, '$.error'),
                            se.event_name
                        )
                        ELSE se.event_name
                    END AS message,
                    se.run_id AS ref_id,
                    CASE WHEN json_valid(se.payload_json) = 1 THEN json_extract(se.payload_json, '$.data.jobId') ELSE NULL END AS job_id
                FROM system_events se
                WHERE se.occurred_at >= ?1 AND se.occurred_at < ?2
                  AND instr(se.payload_json, 'error') > 0
                  AND json_valid(se.payload_json) = 1
                  AND COALESCE(json_extract(se.payload_json, '$.presentation.severity'), '') = 'error'
                  AND (se.run_id IS NULL OR se.run_id NOT IN (SELECT id FROM dry_runs))
                  AND NOT (
                      se.event_name = 'workflow.run.finalized'
                      AND se.run_id IS NOT NULL
                      AND EXISTS (
                          SELECT 1 FROM system_events f
                          WHERE f.run_id = se.run_id
                            AND f.event_name = 'workflow.run.failed'
                      )
                  )
                ORDER BY se.occurred_at DESC, se.id DESC
                LIMIT 10`,
                since,
                until,
            );

            return {
                window: { since, until },
                totalEvents,
                errorEventCount,
                warningEventCount,
                eventVolumeBuckets: buckets,
                topEventTypes,
                recentErrors: recentRows.map((r) => ({
                    id: r.id,
                    name: r.name,
                    occurredAt: r.occurred_at,
                    message: String(r.message ?? r.name),
                    ...(r.ref_id ? { refId: r.ref_id } : {}),
                    ...(typeof r.job_id === 'string' && r.job_id.length > 0 ? { jobId: r.job_id } : {}),
                })),
            };
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return {
                    window: { since, until },
                    totalEvents: 0,
                    errorEventCount: 0,
                    warningEventCount: 0,
                    eventVolumeBuckets: buckets,
                    topEventTypes: [],
                    recentErrors: [],
                };
            }
            throw error;
        }
    }

    /**
     * Lean KPI-only event counts for the previous-period comparison window:
     * skips bucketing, durationMs parsing, topEventTypes, and recentErrors.
     */
    async eventSummaryKpis(spec: Pick<EventSummarySpec, 'since' | 'until'>): Promise<{
        window: { since: string; until: string };
        totalEvents: number;
        errorEventCount: number;
        warningEventCount: number;
    }> {
        const until = spec.until ?? new Date().toISOString();
        const since = spec.since;
        const sinceMs = Date.parse(since);
        const untilMs = Date.parse(until);

        if (Number.isNaN(sinceMs) || Number.isNaN(untilMs) || untilMs <= sinceMs) {
            return {
                window: { since, until },
                totalEvents: 0,
                errorEventCount: 0,
                warningEventCount: 0,
            };
        }

        try {
            const row = await this.db.queryFirst<{
                totalEvents: number;
                errorEventCount: number | null;
                warningEventCount: number | null;
            }>(
                `WITH dry_runs AS MATERIALIZED (
                    SELECT id FROM runs
                    WHERE instr(metadata_json, 'dryRun') > 0
                      AND json_valid(metadata_json) = 1
                      AND json_extract(metadata_json, '$.dryRun') IN (1, 'true')
                )
                SELECT
                    COUNT(*) AS totalEvents,
                    SUM(
                        CASE WHEN instr(se.payload_json, 'error') > 0
                                  AND json_valid(se.payload_json) = 1
                                  AND json_extract(se.payload_json, '$.presentation.severity') = 'error'
                             THEN 1 ELSE 0 END
                    ) AS errorEventCount,
                    SUM(
                        CASE WHEN instr(se.payload_json, 'warning') > 0
                                  AND json_valid(se.payload_json) = 1
                                  AND json_extract(se.payload_json, '$.presentation.severity') = 'warning'
                             THEN 1 ELSE 0 END
                    ) AS warningEventCount
                FROM system_events se
                WHERE se.occurred_at >= ?1 AND se.occurred_at < ?2
                  AND (se.run_id IS NULL OR se.run_id NOT IN (SELECT id FROM dry_runs))`,
                since,
                until,
            );
            return {
                window: { since, until },
                totalEvents: Number(row?.totalEvents ?? 0),
                errorEventCount: Number(row?.errorEventCount ?? 0),
                warningEventCount: Number(row?.warningEventCount ?? 0),
            };
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: system_events')) {
                return {
                    window: { since, until },
                    totalEvents: 0,
                    errorEventCount: 0,
                    warningEventCount: 0,
                };
            }
            throw error;
        }
    }

    /** Delete all rows (test teardown + future scheduler reset). */
    async deleteAll(): Promise<void> {
        await this.db.run('DELETE FROM system_events');
    }
}
