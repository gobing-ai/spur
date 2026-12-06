import type { DbAdapter } from '@gobing-ai/ts-db';

/**
 * Set-based backfill of assistant-step `duration_ms` the sources never wrote
 * (0702 R2), replacing the upstream per-row `deriveAssistantDurations` loop at
 * the import call site. The loop awaited one UPDATE per candidate row — ~167k
 * roundtrips ≈ 15+ min on a 2M-row corpus, which alone blew the 600s refresh
 * job budget every run.
 *
 * Scoped form (history-refresh timeout fix): pass the import's start stamp and the
 * statement only visits rows that import inserted. The original window-function form
 * materialized every message row (4.34M ≈ 4.2 GiB on the dogfood corpus) and probed
 * the primary key once per row on every periodic tick; the correlated form below is
 * an `imported_at` index seek plus one ordered `(source, session_id, seq)` seek per
 * candidate, so the cost tracks the delta instead of the corpus. The predecessor
 * lookup searches the whole table, not the import slice, so the delta is the same one
 * the window function computed (rows with no parseable predecessor ts never
 * qualify, exactly as `LAG` produced NULL for them).
 *
 * Semantics preserved from the upstream contract: assistant rows only, delta to the
 * preceding record of the same (source, session_id) in `seq` order, positive deltas
 * up to `ceilingMs` only, provider values and earlier derived values never
 * overwritten, rows without a parseable timestamp untouched.
 */

/** Timestamp of the preceding record of the same (source, session_id) with a parseable ts. */
const PREVIOUS_TS_SQL = (row: string): string => `(
        SELECT p.ts FROM history_message p
        WHERE p.source = ${row}.source AND p.session_id = ${row}.session_id
          AND p.seq < ${row}.seq AND p.ts IS NOT NULL
        ORDER BY p.seq DESC LIMIT 1
    )`;

/** Milliseconds between a row's ts and its predecessor's — NULL when there is no predecessor. */
const DELTA_MS_SQL = (row: string): string =>
    `CAST(ROUND((unixepoch(${row}.ts, 'subsec') - unixepoch(${PREVIOUS_TS_SQL(row)}, 'subsec')) * 1000) AS INTEGER)`;

/** Backfill missing assistant `duration_ms` from the gap to the previous record, keeping only positive gaps within `ceilingMs`. */
export async function deriveMissingAssistantDurations(
    db: DbAdapter,
    ceilingMs: number,
    /**
     * Import start (`history_message.imported_at` ISO stamp): restricts the pass to the
     * rows that import inserted. Omit to re-derive across the whole corpus (backfill /
     * repair); periodic callers must pass it.
     */
    since?: string,
): Promise<void> {
    const scopeSql = since === undefined ? '' : ' AND m.imported_at >= ?';
    await db.run(
        `UPDATE history_message AS m
         SET duration_ms = ${DELTA_MS_SQL('m')},
             duration_source = 'derived'
         WHERE m.role = 'assistant' AND m.duration_ms IS NULL
           AND m.ts IS NOT NULL AND m.ts LIKE '____-__-__T%'${scopeSql}
           AND ${DELTA_MS_SQL('m')} > 0
           AND ${DELTA_MS_SQL('m')} <= ${ceilingMs}`,
        ...(since === undefined ? [] : [since]),
    );
}
