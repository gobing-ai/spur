import type { DbAdapter } from '../db';

/**
 * Read-only queries for the operation read model (E722, docs/design/operation-trace.md).
 * Every raw SQL statement the operation trace needs lives here (raw SQL stays in the domain).
 */

/** One `runs` row as the operation trace reads it. */
export interface OperationRunRow {
    id: string;
    workflow_name: string | null;
    status: string;
    metadata_json: string | null;
    started_at: number | string | null;
    completed_at: number | string | null;
}

/** One `action_runs` row as the operation trace reads it. */
export interface OperationActionRow {
    id: string;
    node: string;
    kind: string;
    status: string;
    ok: number | null;
    duration_ms: number | null;
    result_json: string | null;
    started_at: string | null;
    completed_at: string | null;
    created_at: number;
}

/** One `coordination_runs` row the operation trace needs. */
export interface OperationCoordinationRow {
    run_id: string;
    status: string;
    started_at: string | null;
    completed_at: string | null;
    message_ids_json: string | null;
    artifact_refs_json: string | null;
}

/** One `inbox_messages` row carrying an `op`. */
export interface OperationInboxRow {
    id: string;
    op: string | null;
    thread_id: string | null;
    created_at: number | null;
}

const RUN_COLUMNS = 'id, workflow_name, status, metadata_json, started_at, completed_at';
const ACTION_COLUMNS = 'id, node, kind, status, ok, duration_ms, result_json, started_at, completed_at, created_at';

/** Read-only DAO for the operation read model. */
export class OperationTraceDao {
    constructor(private readonly db: DbAdapter) {}

    /** Runs carrying an `$.operation` identity. */
    runsWithOperation(): Promise<OperationRunRow[]> {
        return this.db.queryAll<OperationRunRow>(
            `SELECT ${RUN_COLUMNS} FROM runs
             WHERE json_type(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.operation') IS NOT NULL`,
        );
    }

    /** One run row by id. */
    runById(runId: string): Promise<OperationRunRow | undefined> {
        return this.db.queryFirst<OperationRunRow>(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`, runId);
    }

    /** Every action row of one run, in start order. */
    actionRowsByRunId(runId: string): Promise<OperationActionRow[]> {
        return this.db.queryAll<OperationActionRow>(
            `SELECT ${ACTION_COLUMNS} FROM action_runs WHERE run_id = ? ORDER BY created_at ASC`,
            runId,
        );
    }

    /** One action row by id. */
    actionById(actionId: string): Promise<OperationActionRow | undefined> {
        return this.db.queryFirst<OperationActionRow>(
            `SELECT ${ACTION_COLUMNS} FROM action_runs WHERE id = ?`,
            actionId,
        );
    }

    /** The earliest failed action row of one run. */
    firstFailedAction(runId: string): Promise<OperationActionRow | undefined> {
        return this.db.queryFirst<OperationActionRow>(
            `SELECT ${ACTION_COLUMNS} FROM action_runs WHERE run_id = ? AND status = 'failed'
             ORDER BY created_at ASC LIMIT 1`,
            runId,
        );
    }

    /** Every coordination run row (message linkage and turn status). */
    coordinationRows(): Promise<OperationCoordinationRow[]> {
        return this.db.queryAll<OperationCoordinationRow>(
            'SELECT run_id, status, started_at, completed_at, message_ids_json, artifact_refs_json FROM coordination_runs',
        );
    }

    /** Inbox rows that store an `op`. */
    inboxRowsWithOperation(): Promise<OperationInboxRow[]> {
        return this.db.queryAll<OperationInboxRow>(
            'SELECT id, op, thread_id, created_at FROM inbox_messages WHERE op IS NOT NULL',
        );
    }
}
