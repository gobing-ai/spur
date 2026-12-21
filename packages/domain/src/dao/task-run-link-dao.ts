import type { DbAdapter } from '@gobing-ai/ts-db';

/** Raw task_run_links row. */
export interface TaskRunLinkRow {
    id: string;
    wbs: string;
    run_id: string;
    kind: string;
    created_at: string;
}

/** Input for inserting a task-run link. */
export interface CreateTaskRunLinkInput {
    id: string;
    wbs: string;
    run_id: string;
    kind: string;
    created_at: string;
}

/** Joined task_run_links + optional runs digest row returned by {@link TaskRunLinkDao.listWithRunsByWbsBatch}. */
export interface TaskRunLinkWithRunRow {
    wbs: string;
    run_id: string;
    kind: string;
    created_at: string;
    r_id: string | null;
    r_workflow_name: string | null;
    r_status: string | null;
    r_mode: string | null;
    r_agent: string | null;
    r_started_at: string | null;
    r_completed_at: string | null;
}

/** DAO for the task_run_links traceability table (D06). */
export class TaskRunLinkDao {
    constructor(private readonly db: DbAdapter) {}

    /** Insert a single task-run link. */
    async insert(input: CreateTaskRunLinkInput): Promise<void> {
        await this.db.run(
            `INSERT INTO task_run_links (id, wbs, run_id, kind, created_at)
             VALUES (?, ?, ?, ?, ?)`,
            [input.id, input.wbs, input.run_id, input.kind, input.created_at],
        );
    }

    /** Re-point an existing link's run_id (R3, 0622 — inline drive provenance). */
    async updateRunId(id: string, runId: string): Promise<void> {
        await this.db.run(`UPDATE task_run_links SET run_id = ?1 WHERE id = ?2`, runId, id);
    }

    /** List links for a given WBS, newest first. */
    async listByWbs(wbs: string, limit: number): Promise<TaskRunLinkRow[]> {
        try {
            return await this.db.queryAll<TaskRunLinkRow>(
                `SELECT id, wbs, run_id, kind, created_at
                 FROM task_run_links
                 WHERE wbs = ?1
                 ORDER BY created_at DESC
                 LIMIT ?2`,
                wbs,
                limit,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: task_run_links')) {
                return [];
            }
            throw error;
        }
    }

    /** List links for a given run_id, newest first. */
    async listByRun(runId: string, limit: number): Promise<TaskRunLinkRow[]> {
        try {
            return await this.db.queryAll<TaskRunLinkRow>(
                `SELECT id, wbs, run_id, kind, created_at
                 FROM task_run_links
                 WHERE run_id = ?1
                 ORDER BY created_at DESC
                 LIMIT ?2`,
                runId,
                limit,
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: task_run_links')) {
                return [];
            }
            throw error;
        }
    }

    /** Batch-read task_run_links for multiple run_ids in chunked queries, capped per run. */
    async listByRunIds(runIds: readonly string[], limitPerRun: number): Promise<Map<string, TaskRunLinkRow[]>> {
        const unique = Array.from(new Set(runIds));
        const grouped = new Map<string, TaskRunLinkRow[]>();
        for (const runId of unique) grouped.set(runId, []);
        if (unique.length === 0) return grouped;

        const CHUNK_SIZE = 400;
        try {
            for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
                const chunk = unique.slice(i, i + CHUNK_SIZE);
                const placeholders = chunk.map(() => '?').join(', ');
                const rows = await this.db.queryAll<TaskRunLinkRow>(
                    `SELECT id, wbs, run_id, kind, created_at
                     FROM task_run_links
                     WHERE run_id IN (${placeholders})
                     ORDER BY run_id ASC, created_at DESC, id DESC`,
                    ...chunk,
                );
                for (const row of rows) {
                    const bucket = grouped.get(row.run_id);
                    if (bucket && bucket.length < limitPerRun) {
                        bucket.push(row);
                    }
                }
            }
            return grouped;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: task_run_links')) {
                return grouped;
            }
            throw error;
        }
    }

    /**
     * Batch-read `task_run_links` LEFT JOIN `runs` for multiple WBS numbers in chunked queries,
     * eliminating N+1 queries during planning readiness sweeps.
     */
    async listWithRunsByWbsBatch(
        wbsList: readonly string[],
        limitPerWbs: number,
    ): Promise<Map<string, TaskRunLinkWithRunRow[]>> {
        const unique = Array.from(new Set(wbsList));
        const grouped = new Map<string, TaskRunLinkWithRunRow[]>();
        for (const wbs of unique) grouped.set(wbs, []);
        if (unique.length === 0) return grouped;

        const CHUNK_SIZE = 400;
        try {
            for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
                const chunk = unique.slice(i, i + CHUNK_SIZE);
                const placeholders = chunk.map(() => '?').join(', ');
                const rows = await this.db.queryAll<TaskRunLinkWithRunRow>(
                    `SELECT l.wbs, l.run_id, l.kind, l.created_at,
                            r.id AS r_id, r.workflow_name AS r_workflow_name, r.status AS r_status,
                            r.mode AS r_mode, r.agent AS r_agent,
                            r.started_at AS r_started_at, r.completed_at AS r_completed_at
                     FROM task_run_links l
                     LEFT JOIN runs r ON r.id = l.run_id
                     WHERE l.wbs IN (${placeholders})
                     ORDER BY l.wbs ASC, l.created_at DESC, l.id DESC`,
                    ...chunk,
                );
                for (const row of rows) {
                    const bucket = grouped.get(row.wbs);
                    if (bucket && bucket.length < limitPerWbs) {
                        bucket.push(row);
                    }
                }
            }
            return grouped;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: task_run_links')) {
                return grouped;
            }
            throw error;
        }
    }

    /** Delete all rows (test teardown only). */
    async deleteAll(): Promise<void> {
        await this.db.run('DELETE FROM task_run_links');
    }
}
