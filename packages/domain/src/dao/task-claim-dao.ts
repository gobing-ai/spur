import type { DbAdapter } from '@gobing-ai/ts-db';

/**
 * Owner-bound corpus task claim DAO (task 1656 R4).
 *
 * One row per (canonical project path, WBS): the durable lease journal behind the Markdown status
 * authority. `state` transitions pending → active → released | expired; every claim carries an
 * opaque `attemptToken` fence that claimed mutations must present. Markdown stays the status
 * authority; this table only owns the lease and its recovery journal.
 */

export type TaskClaimState = 'pending' | 'active' | 'released' | 'expired';

/** One persisted task_claims row (claim lease journal for a project + WBS). */
export interface TaskClaimRow {
    projectPath: string;
    wbs: string;
    ownerCallerId: string;
    attemptToken: string;
    generation: number;
    state: TaskClaimState;
    priorStatus: string | null;
    expiresAt: number;
    createdAt: number;
    updatedAt: number;
}

interface RawTaskClaimRow {
    project_path: string;
    wbs: string;
    owner_caller_id: string;
    attempt_token: string;
    generation: number;
    state: string;
    prior_status: string | null;
    expires_at: number;
    created_at: number;
    updated_at: number;
}

function toRow(raw: RawTaskClaimRow): TaskClaimRow {
    return {
        projectPath: raw.project_path,
        wbs: raw.wbs,
        ownerCallerId: raw.owner_caller_id,
        attemptToken: raw.attempt_token,
        generation: raw.generation,
        state: raw.state as TaskClaimState,
        priorStatus: raw.prior_status,
        expiresAt: raw.expires_at,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
    };
}

/** Durable storage for `task_claims` (migration 0069). */
export class TaskClaimDao {
    constructor(private readonly adapter: DbAdapter) {}

    async get(projectPath: string, wbs: string): Promise<TaskClaimRow | undefined> {
        const raw = await this.adapter.queryFirst<RawTaskClaimRow>(
            'SELECT * FROM task_claims WHERE project_path = ? AND wbs = ?',
            projectPath,
            wbs,
        );
        return raw === undefined ? undefined : toRow(raw);
    }

    /** Insert or replace the claim row for (projectPath, wbs). */
    async put(row: TaskClaimRow): Promise<void> {
        await this.adapter.run(
            `INSERT INTO task_claims (
                project_path, wbs, owner_caller_id, attempt_token, generation, state, prior_status,
                expires_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_path, wbs) DO UPDATE SET
                owner_caller_id = excluded.owner_caller_id,
                attempt_token = excluded.attempt_token,
                generation = excluded.generation,
                state = excluded.state,
                prior_status = excluded.prior_status,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at`,
            row.projectPath,
            row.wbs,
            row.ownerCallerId,
            row.attemptToken,
            row.generation,
            row.state,
            row.priorStatus,
            row.expiresAt,
            row.createdAt,
            row.updatedAt,
        );
    }

    async delete(projectPath: string, wbs: string): Promise<void> {
        await this.adapter.run('DELETE FROM task_claims WHERE project_path = ? AND wbs = ?', projectPath, wbs);
    }

    /** Every claim row of one project (used by recovery scans). */
    async listByProject(projectPath: string): Promise<TaskClaimRow[]> {
        const rows = await this.adapter.queryAll<RawTaskClaimRow>(
            'SELECT * FROM task_claims WHERE project_path = ? ORDER BY wbs',
            projectPath,
        );
        return rows.map(toRow);
    }
}
