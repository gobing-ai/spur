import type { DbAdapter, DbBatchOp } from '@gobing-ai/ts-db';
import type { ArtifactSelector } from './artifact';
import { buildMessageWhereClauses } from './message-where';

/**
 * Watermark policy for still-appending sessions (task 0550).
 *
 * A refresh fires on work completion while the agent that just completed the task is
 * still running, so its session file is append-only growing and the import sees a
 * partial session. The watermark is the **last complete turn**: derived values are
 * computed only up to a turn-closing message, and a session whose trailing turn is
 * not yet closed is marked `in-progress` rather than final.
 *
 * A message closes a turn iff it is an assistant message (non-meta) with **no open
 * tool call** — the agent's final response for that turn. Everything after the last
 * turn-closing message belongs to a possibly-incomplete trailing turn and is excluded
 * from analysis. Where "complete" is ambiguous for a source (no tool-call rows to
 * inspect), the source cannot see an open tool call, so the rule degrades to
 * "last message is an assistant message" — never a guess about turn structure.
 *
 * **Fail-open invariant (task 0576):** a session with no turn closer is evidence of
 * nothing — the watermark must never exclude an entire session. Such a session keeps
 * `state: 'in-progress'` and its watermark becomes the session's max seq (exclude
 * nothing). 0550's purpose is to shave a trailing partial turn, never to drop a
 * source from analytics.
 */

/** Completeness state of a session on the analyze output (R2). */
export type SessionState = 'in-progress' | 'complete';

/** Per-session watermark result (R1/R2). */
export interface SessionWatermark {
    sessionId: string;
    source: string;
    state: SessionState;
    /**
     * Highest `seq` a consumer may include. Rows above this belong to a trailing
     * partial turn. For complete sessions this equals the session's max seq (nothing
     * is excluded, trailing meta records included — no behavior change). For
     * in-progress sessions it is the last turn-closing message's seq; when the session
     * has no turn closer at all, it is the session's max seq — no evidence of where a
     * trailing partial turn begins, so nothing is excluded (fail-open, task 0576).
     */
    watermarkSeq: number;
}

/**
 * SQL fragment appended to a message `WHERE` clause (alias `m`) to exclude the
 * trailing partial turn of in-progress sessions. `sql` is empty when nothing is
 * excluded — callers skip the append entirely.
 */
export interface WatermarkFilter {
    sql: string;
    params: unknown[];
}

/** Query options accepted by the forensic queries (each maps to a `WatermarkFilter`). */
export interface WatermarkQueryOptions {
    watermark?: WatermarkFilter;
}

/** Row of the last-meaningful-message query. */
interface LastMessageRow {
    sessionId: string;
    source: string;
    seq: number;
    role: string;
    hasToolCall: boolean;
}

/** Row of the turn-closer query. */
interface TurnCloserRow {
    sessionId: string;
    source: string;
    watermarkSeq: number;
}

/** Row of the per-session max-seq query. */
interface MaxSeqRow {
    sessionId: string;
    source: string;
    maxSeq: number;
}

const KEY = (sessionId: string, source: string): string => `${sessionId}\0${source}`;

/**
 * Compute the watermark for every session in the selector's scope. Runs three bounded
 * queries (each GROUP BY session — the R2 invariant, never corpus-sized) and combines
 * them in JS:
 *
 * 1. **Last meaningful message** per session (last non-meta message) + whether it has
 *    an open tool call. An assistant message with no tool call closes its turn.
 * 2. **Turn closers** per session: max `seq` of assistant non-meta messages with no
 *    tool call — the watermark boundary.
 * 3. **Max seq** per session (all messages) — used so complete sessions keep every
 *    row (no behavior change), while in-progress sessions truncate at the last closer.
 */
export async function sessionWatermarks(db: DbAdapter, sel: ArtifactSelector): Promise<SessionWatermark[]> {
    const { clauses, params } = buildMessageWhereClauses(sel, 'm');
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const hasFilter = where !== '';

    // When a selector filters history_message (e.g. a 1d/7d time window), materializing
    // the filtered slice once lets SQLite use idx_history_message_ts instead of scanning
    // all rows via idx_history_message_session across 3 separate queries (80x+ faster).
    if (hasFilter) {
        const rows = await db.queryAll<{
            sessionId: string;
            source: string;
            maxSeq: number;
            lastRole: string | null;
            lastHasToolCall: number;
            hasLast: number;
            closerSeq: number | null;
        }>(
            `WITH scoped AS MATERIALIZED (
                 SELECT m.session_id, m.source, m.seq, m.role, m.disposition, m.record_hash
                 FROM history_message m
                 ${where}
             ),
             ranked AS (
                 SELECT session_id, source, seq, role, record_hash,
                        ROW_NUMBER() OVER (PARTITION BY session_id, source ORDER BY seq DESC) AS rn
                 FROM scoped
                 WHERE disposition != 'meta'
             ),
             last_msg AS (
                 SELECT session_id, source, role,
                        EXISTS(SELECT 1 FROM history_tool_call tc WHERE tc.message_hash = ranked.record_hash) AS has_tool_call
                 FROM ranked
                 WHERE rn = 1
             ),
             closers AS (
                 SELECT s.session_id, s.source, MAX(s.seq) AS closer_seq
                 FROM scoped s
                 WHERE s.role = 'assistant' AND s.disposition != 'meta'
                   AND NOT EXISTS (SELECT 1 FROM history_tool_call tc WHERE tc.message_hash = s.record_hash)
                 GROUP BY s.session_id, s.source
             ),
             max_seq AS (
                 SELECT session_id, source, MAX(seq) AS max_seq
                 FROM scoped
                 GROUP BY session_id, source
             )
             SELECT ms.session_id AS sessionId,
                    ms.source AS source,
                    ms.max_seq AS maxSeq,
                    lm.role AS lastRole,
                    COALESCE(lm.has_tool_call, 0) AS lastHasToolCall,
                    CASE WHEN lm.session_id IS NOT NULL THEN 1 ELSE 0 END AS hasLast,
                    c.closer_seq AS closerSeq
             FROM max_seq ms
             LEFT JOIN last_msg lm ON lm.session_id = ms.session_id AND lm.source = ms.source
             LEFT JOIN closers c ON c.session_id = ms.session_id AND c.source = ms.source`,
            ...params,
        );

        return rows.map((row) => {
            const complete =
                row.hasLast === 1 &&
                row.lastHasToolCall === 0 &&
                (row.lastRole === 'assistant' ||
                    row.lastRole === undefined ||
                    row.lastRole === null ||
                    row.lastRole === '' ||
                    row.lastRole === 'unknown');
            const watermarkSeq = complete ? row.maxSeq : (row.closerSeq ?? row.maxSeq);
            return {
                sessionId: row.sessionId,
                source: row.source,
                state: complete ? 'complete' : 'in-progress',
                watermarkSeq,
            };
        });
    }

    const m2Clauses = buildMessageWhereClauses(sel, 'm2').clauses;
    const m2Where = m2Clauses.length > 0 ? ` AND ${m2Clauses.join(' AND ')}` : '';

    const [lastRows, closerRows, maxRows] = await Promise.all([
        db.queryAll<LastMessageRow>(
            `SELECT m.session_id AS sessionId, m.source AS source, m.seq AS seq, m.role AS role,
                    EXISTS(SELECT 1 FROM history_tool_call tc WHERE tc.message_hash = m.record_hash) AS hasToolCall
             FROM history_message m
             ${where}${where !== '' ? ' AND' : ' WHERE'} m.disposition != 'meta'
               AND (m.session_id, m.source, m.seq) IN (
                    SELECT m2.session_id, m2.source, MAX(m2.seq)
                    FROM history_message m2
                    WHERE m2.disposition != 'meta'${m2Where}
                    GROUP BY m2.session_id, m2.source
               )`,
            ...params,
            ...params,
        ),
        db.queryAll<TurnCloserRow>(
            `SELECT m.session_id AS sessionId, m.source AS source, MAX(m.seq) AS watermarkSeq
             FROM history_message m
             ${where}${where !== '' ? ' AND' : ' WHERE'} m.role = 'assistant' AND m.disposition != 'meta'
               AND NOT EXISTS (SELECT 1 FROM history_tool_call tc WHERE tc.message_hash = m.record_hash)
             GROUP BY m.session_id, m.source`,
            ...params,
        ),
        db.queryAll<MaxSeqRow>(
            `SELECT m.session_id AS sessionId, m.source AS source, MAX(m.seq) AS maxSeq
             FROM history_message m
             ${where}
             GROUP BY m.session_id, m.source`,
            ...params,
        ),
    ]);

    const lastByKey = new Map<string, LastMessageRow>();
    for (const row of lastRows) lastByKey.set(KEY(row.sessionId, row.source), row);
    const closerByKey = new Map<string, number>();
    for (const row of closerRows) closerByKey.set(KEY(row.sessionId, row.source), row.watermarkSeq);

    const result: SessionWatermark[] = [];
    for (const row of maxRows) {
        const key = KEY(row.sessionId, row.source);
        const last = lastByKey.get(key);
        const complete =
            last !== undefined &&
            !last.hasToolCall &&
            (last.role === 'assistant' ||
                last.role === undefined ||
                last.role === null ||
                last.role === '' ||
                last.role === 'unknown');
        const watermarkSeq = complete ? row.maxSeq : (closerByKey.get(key) ?? row.maxSeq);
        result.push({
            sessionId: row.sessionId,
            source: row.source,
            state: complete ? 'complete' : 'in-progress',
            watermarkSeq,
        });
    }
    return result;
}

/**
 * Turn the watermark results into a SQL filter that excludes the trailing partial
 * turn of in-progress sessions. Applies to every query that reads messages (alias `m`).
 * Complete sessions contribute no condition — their data is untouched.
 *
 * The filter is a `NOT EXISTS` anti-join against the temp table backed by
 * {@link materializeWatermarkExclude}. It deliberately is NOT a per-session OR chain:
 * SQLite parses `NOT (a OR b OR …)` left-deep, so expression depth grows ~1 per
 * in-progress session and crosses `SQLITE_MAX_EXPRESSION_DEPTH` (1000) past ~1000
 * sessions — the pi source has 176k in-progress sessions (task 0550), which crashed
 * every message query. The anti-join keeps expression depth and bound-param count
 * constant regardless of how many sessions are in-progress.
 */
export function buildWatermarkFilter(watermarks: readonly SessionWatermark[]): WatermarkFilter {
    const inProgress = watermarks.filter((w) => w.state === 'in-progress');
    if (inProgress.length === 0) return { sql: '', params: [] };
    return {
        sql: `NOT EXISTS (
            SELECT 1 FROM spur_wm_exclude w
            WHERE w.session_id = m.session_id AND w.source = m.source
              AND m.seq > w.watermark_seq
        )`,
        params: [],
    };
}

/** Multi-row INSERT chunk — bounds per-statement bound params well under SQLite's limit. */
const WM_EXCLUDE_CHUNK = 500;

/**
 * Materialize the in-progress watermark set into a temp table so the anti-join filter
 * from {@link buildWatermarkFilter} has constant expression depth and a constant,
 * small bound-param count. Must be called before the query batch; callers invoke the
 * returned cleanup after it (drops the table). No-op when there are no in-progress
 * sessions. A prior run that crashed mid-batch self-heals: `CREATE … IF NOT EXISTS`
 * plus a `DELETE` reset on the next call.
 */
export async function materializeWatermarkExclude(
    db: DbAdapter,
    watermarks: readonly SessionWatermark[],
): Promise<() => Promise<void>> {
    const inProgress = watermarks.filter((w) => w.state === 'in-progress');
    if (inProgress.length === 0) return async () => {};
    await db.exec(
        `CREATE TEMP TABLE IF NOT EXISTS spur_wm_exclude (
            session_id TEXT NOT NULL,
            source TEXT NOT NULL,
            watermark_seq INTEGER NOT NULL
        )`,
    );
    // One row per (session, source), so an index on the pair makes the per-message
    // anti-join lookup log-time instead of a full scan of the exclusion set (pi: 176k
    // rows × every message would stall the batch for minutes).
    await db.exec(`CREATE INDEX IF NOT EXISTS spur_wm_exclude_idx ON spur_wm_exclude (session_id, source)`);
    await db.exec(`DELETE FROM spur_wm_exclude`);
    const ops: DbBatchOp[] = [];
    for (let i = 0; i < inProgress.length; i += WM_EXCLUDE_CHUNK) {
        const slice = inProgress.slice(i, i + WM_EXCLUDE_CHUNK);
        const placeholders = slice.map(() => '(?, ?, ?)').join(', ');
        ops.push({
            sql: `INSERT INTO spur_wm_exclude (session_id, source, watermark_seq) VALUES ${placeholders}`,
            params: slice.flatMap((w) => [w.sessionId, w.source, w.watermarkSeq]),
        });
    }
    await db.batch(ops);
    return async () => {
        await db.exec(`DROP TABLE IF EXISTS spur_wm_exclude`);
    };
}

/**
 * Merge a watermark filter into a `buildMessageWhere` result. Returns the combined
 * `WHERE` clause and the filter's params (appended after the selector's). An empty
 * filter returns the clause unchanged with no extra params.
 */
export function applyWatermarkToWhere(
    where: string,
    wm: WatermarkFilter | undefined,
): { where: string; params: unknown[] } {
    if (wm === undefined || wm.sql === '') return { where, params: [] };
    const combined = where === '' ? `WHERE ${wm.sql}` : `${where} AND ${wm.sql}`;
    return { where: combined, params: wm.params };
}

/** Data window the analyze covered (R4): MIN/MAX message `ts` in the selector's scope. */
export async function dataWindow(
    db: DbAdapter,
    sel: ArtifactSelector,
): Promise<{ since: string | null; until: string | null }> {
    const { clauses, params } = buildMessageWhereClauses(sel, 'm');
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const row = await db.queryFirst<{ since: string | null; until: string | null }>(
        `SELECT MIN(m.ts) AS since, MAX(m.ts) AS until FROM history_message m ${where}`,
        ...params,
    );
    return { since: row?.since ?? null, until: row?.until ?? null };
}
