import type { DbAdapter } from '@gobing-ai/ts-db';

// ── Types (feature E6 / task 0557) ──

/**
 * Exactness of a run→session mapping. `estimated` (task 0558) is written by
 * retroactive time-window correlation and is never allowed to overwrite or
 * shadow an `exact` row (R2) — the distinction task 0559 and task 0547 R4
 * depend on.
 */
export type RunSessionExactness = 'exact' | 'unresolved' | 'estimated';

/**
 * Mechanism that produced a run→session mapping. `inferred` (task 0558) marks
 * a mapping derived after the fact from run windows + history timestamps rather
 * than observed at the spawn boundary or supplied by the caller. `worktree-merge`
 * (task 1324 R1) marks a mapping carried into the project DB by the worktree
 * persist-out merge — the row originated in the worktree's own `.spur/spur.db`
 * and its original mechanism is replaced by the origin marker so provenance
 * consumers can distinguish merged rows from locally observed ones.
 */
export type RunSessionMechanism = 'observed' | 'supplied' | 'inferred' | 'worktree-merge';

/** Raw `history_run_session` row. */
export interface RunSessionRow {
    run_id: string;
    source: string;
    /** NULL for unresolved rows — a run that resolved nothing has no session id. */
    session_id: string | null;
    exactness: RunSessionExactness;
    mechanism: RunSessionMechanism;
    resolved_at: string;
}

/** Input for recording one run→session mapping at invoke exit. */
export interface InsertRunSessionInput {
    runId: string;
    /** Importer source id (`pi`, `claude`, `codex`, …) the mapping refers to. */
    source: string;
    sessionId: string | null;
    exactness: RunSessionExactness;
    mechanism: RunSessionMechanism;
    resolvedAt: string;
}

// ── DAO ──

/**
 * DAO for the `history_run_session` table (feature E6): the run→session
 * mapping captured at the agent invoke boundary. The import path may promote
 * an unresolved row when a session is observed inside that run's own session
 * directory. Both lookup directions are index-backed (R4).
 */
export class RunSessionDao {
    constructor(private readonly db: DbAdapter) {}

    /** Record one mapping row. */
    async insert(input: InsertRunSessionInput): Promise<void> {
        await this.db.run(
            `INSERT INTO history_run_session (run_id, source, session_id, exactness, mechanism, resolved_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            input.runId,
            input.source,
            input.sessionId,
            input.exactness,
            input.mechanism,
            input.resolvedAt,
        );
    }

    /** All mapping rows for a run id (a workflow run may map several sessions). */
    async getByRunId(runId: string): Promise<RunSessionRow[]> {
        try {
            return await this.db.queryAll<RunSessionRow>(
                `SELECT run_id, source, session_id, exactness, mechanism, resolved_at
                 FROM history_run_session WHERE run_id = ? ORDER BY resolved_at`,
                runId,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: history_run_session')) {
                return [];
            }
            throw error;
        }
    }

    /** All mapping rows for one (source, session_id) pair (reverse lookup). */
    async getBySession(source: string, sessionId: string): Promise<RunSessionRow[]> {
        try {
            return await this.db.queryAll<RunSessionRow>(
                `SELECT run_id, source, session_id, exactness, mechanism, resolved_at
                 FROM history_run_session WHERE source = ? AND session_id = ? ORDER BY resolved_at`,
                source,
                sessionId,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: history_run_session')) {
                return [];
            }
            throw error;
        }
    }

    /** Distinct importer sources recorded for each run, including unresolved rows. */
    async listRunSources(): Promise<Array<Pick<RunSessionRow, 'run_id' | 'source'>>> {
        try {
            return await this.db.queryAll<Pick<RunSessionRow, 'run_id' | 'source'>>(
                `SELECT DISTINCT run_id, source FROM history_run_session ORDER BY run_id, source`,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: history_run_session')) return [];
            throw error;
        }
    }

    /**
     * Promote sessions imported from one run-owned directory to exact observed mappings.
     *
     * `since` is the difference between a delta and a corpus sweep, and it needs the index
     * hint to mean it: the prefix predicate (`substr(source_file, ...)`) is unindexable, so
     * SQLite drives this query from `idx_history_message_session (source=?)` and filters —
     * 1.39 M pi rows per run root, 229 run roots, ≈ 100 s of every periodic import on the
     * dogfood corpus (2026-12-11 history-refresh timeouts). With `since`, the imported_at
     * range index becomes the driving seek (38 ms measured) and the prefix match is applied
     * to the handful of rows this import wrote.
     */
    async observeImportedSessions(input: {
        runId: string;
        source: string;
        sourceFilePrefix: string;
        resolvedAt: string;
        /**
         * Restrict the promotion to rows imported at or after this ISO stamp (the import's
         * start). A periodic importer passes its start stamp and keeps the cost on the
         * delta; omit for the corpus-wide repair sweep (`--mode full`).
         */
        since?: string;
    }): Promise<void> {
        const scoped = input.since !== undefined;
        // `INDEXED BY` is required, not decorative — see the method comment. The index is
        // created by the history rollup-watermark migration (`CREATE INDEX IF NOT EXISTS`),
        // and the DAO tests run against the real migration chain, so a future drop fails
        // there rather than degrading this query back to a per-source scan.
        const from = scoped ? 'history_message h INDEXED BY idx_history_message_imported_at' : 'history_message h';
        try {
            await this.db.run(
                `INSERT INTO history_run_session (run_id, source, session_id, exactness, mechanism, resolved_at)
                 SELECT DISTINCT ?, ?, h.session_id, 'exact', 'observed', ?
                 FROM ${from}
                 WHERE h.source = ? AND h.session_id IS NOT NULL
                   AND substr(h.source_file, 1, length(?)) = ?
                   ${scoped ? 'AND h.imported_at >= ?' : ''}
                   AND NOT EXISTS (
                       SELECT 1 FROM history_run_session m
                       WHERE m.run_id = ? AND m.source = ? AND m.session_id = h.session_id
                         AND m.exactness = 'exact'
                   )`,
                input.runId,
                input.source,
                input.resolvedAt,
                input.source,
                input.sourceFilePrefix,
                input.sourceFilePrefix,
                ...(input.since === undefined ? [] : [input.since]),
                input.runId,
                input.source,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: history_run_session')) return;
            if (error instanceof Error && error.message.includes('no such table: history_message')) return;
            throw error;
        }
    }

    /**
     * Write an inferred (estimated) mapping produced by retroactive correlation
     * (task 0558). The write path enforces both invariants before inserting:
     *
     * - **R2** — an `exact` row for the run is never downgraded or shadowed: the
     *   insert is skipped when any exact row exists for `runId`. A run covered
     *   by task 0557's boundary observation is authoritative and left untouched.
     * - **R4** — re-runs are idempotent: the insert is skipped when an identical
     *   `estimated` row for the same `(run_id, source, session_id)` already
     *   exists.
     *
     * @returns true when a row was actually written, false when a guard skipped it.
     */
    async insertInferred(input: {
        runId: string;
        source: string;
        sessionId: string;
        resolvedAt: string;
    }): Promise<boolean> {
        const blocked = await this.db.queryFirst<{ blocked: number }>(
            `SELECT EXISTS(
                 SELECT 1 FROM history_run_session
                 WHERE run_id = ?1
                   AND (exactness = 'exact'
                        OR (exactness = 'estimated' AND source = ?2 AND session_id = ?3))
             ) AS blocked`,
            input.runId,
            input.source,
            input.sessionId,
        );
        if ((blocked?.blocked ?? 0) > 0) return false;

        await this.db.run(
            `INSERT INTO history_run_session (run_id, source, session_id, exactness, mechanism, resolved_at)
             VALUES (?, ?, ?, 'estimated', 'inferred', ?)`,
            input.runId,
            input.source,
            input.sessionId,
            input.resolvedAt,
        );
        return true;
    }

    /**
     * Align `history_message.provenance` with this table (task 0559 R5).
     *
     * Launch provenance is a mapping fact: a (source, session_id) present here was
     * spur-launched (observed at the invoke boundary, supplied, or retroactively
     * inferred); anything else is ambient. The importer's cwd-substring heuristic
     * is deleted, so rows import as `ambient` and this alignment is the only writer
     * of `spur-run`. Idempotent; safe to run after every import.
     *
     * One statement, not two passes (history-refresh timeout fix): the target value is
     * "mapped ? spur-run : ambient" for every row, so a single CASE both promotes and
     * self-heals. The two-pass form carried `provenance = 'ambient'` / `= 'spur-run'`
     * equality predicates, and the planner then drove the whole update through
     * `idx_history_message_provenance_run` — 4.16M index entries for a value that covers
     * 96% of the table — instead of the selective range the scope supplies.
     *
     * `since` restricts both the scan and the writes to the rows this import touched: a
     * periodic tick then costs its delta (measured 3.6ms over a 20-minute window) instead
     * of the corpus (1.0-3.8s warm, tens of seconds cold). Alignment is a per-row fact, so
     * skipping earlier rows cannot leave a stale label behind; omit `since` to re-align the
     * whole corpus after a bulk repair.
     */
    async alignMessageProvenance(since?: string): Promise<void> {
        const scopeSql = since === undefined ? '' : ' AND imported_at >= ?';
        try {
            await this.db.run(
                `UPDATE history_message
                 SET provenance = CASE WHEN EXISTS (SELECT 1 FROM history_run_session m
                                                   WHERE m.source = history_message.source
                                                     AND m.session_id = history_message.session_id
                                                     AND m.session_id IS NOT NULL)
                                       THEN 'spur-run' ELSE 'ambient' END
                 WHERE session_id IS NOT NULL${scopeSql}`,
                ...(since === undefined ? [] : [since]),
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: history_run_session')) return;
            if (error instanceof Error && error.message.includes('no such table: history_message')) return;
            throw error;
        }
    }

    /** Delete all rows (test teardown only). */
    async deleteAll(): Promise<void> {
        await this.db.run('DELETE FROM history_run_session');
    }
}
