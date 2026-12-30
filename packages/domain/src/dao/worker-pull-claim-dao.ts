import type { DbAdapter } from '@gobing-ai/ts-db';

/**
 * Pull-lane worker claim DAO (task 1656 R3, migration 0070).
 *
 * One row per claimed keyed inbox request. `state` is active | completed | failed | expired;
 * `attempt_token` is the owner+attempt fence for heartbeat/complete and `attempts` carries the
 * inbox delivery generation so a settled claim matches the exact claim generation it took.
 */

export type WorkerPullClaimState = 'active' | 'completed' | 'failed' | 'expired';

/** One persisted worker_pull_claims row (pull-lane worker claim journal). */
export interface WorkerPullClaimRow {
    projectPath: string;
    taskId: string;
    memberId: string;
    ownerCallerId: string;
    attemptToken: string;
    attempts: number;
    state: WorkerPullClaimState;
    outcome: string | null;
    artifactsJson: string | null;
    messageJson: string;
    expiresAt: number;
    createdAt: number;
    updatedAt: number;
    /** G95 1752: committed dispatch intent (before external I/O); optional so fixtures stay valid. */
    dispatchIntentJson?: string | null;
    /** G95 1752: provider binding — provider id, external ids, follow-up ids, deadline, observations. */
    providerBindingJson?: string | null;
    /** G95 1752: suspended provider wait record (question, responder, deadline, resume ref, consumed). */
    waitingJson?: string | null;
    /** G95 1752: late evidence from an expired attempt — quarantined without settling or resending. */
    quarantineJson?: string | null;
}

interface RawWorkerPullClaimRow {
    project_path: string;
    task_id: string;
    member_id: string;
    owner_caller_id: string;
    attempt_token: string;
    attempts: number;
    state: string;
    outcome: string | null;
    artifacts_json: string | null;
    message_json: string;
    expires_at: number;
    created_at: number;
    updated_at: number;
    dispatch_intent_json?: string | null;
    provider_binding_json?: string | null;
    waiting_json?: string | null;
    quarantine_json?: string | null;
}

function toRow(raw: RawWorkerPullClaimRow): WorkerPullClaimRow {
    return {
        projectPath: raw.project_path,
        taskId: raw.task_id,
        memberId: raw.member_id,
        ownerCallerId: raw.owner_caller_id,
        attemptToken: raw.attempt_token,
        attempts: raw.attempts,
        state: raw.state as WorkerPullClaimState,
        outcome: raw.outcome,
        artifactsJson: raw.artifacts_json,
        messageJson: raw.message_json,
        expiresAt: raw.expires_at,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
        dispatchIntentJson: raw.dispatch_intent_json ?? null,
        providerBindingJson: raw.provider_binding_json ?? null,
        waitingJson: raw.waiting_json ?? null,
        quarantineJson: raw.quarantine_json ?? null,
    };
}

/** Durable storage for `worker_pull_claims` (migration 0070). */
export class WorkerPullClaimDao {
    constructor(private readonly adapter: DbAdapter) {}

    async getByTask(projectPath: string, taskId: string): Promise<WorkerPullClaimRow | undefined> {
        const raw = await this.adapter.queryFirst<RawWorkerPullClaimRow>(
            'SELECT * FROM worker_pull_claims WHERE project_path = ? AND task_id = ?',
            projectPath,
            taskId,
        );
        return raw === undefined ? undefined : toRow(raw);
    }

    /** Every active claim of one member, oldest expiry first (at most one under the member lock). */
    async listActiveByMember(projectPath: string, memberId: string): Promise<WorkerPullClaimRow[]> {
        const rows = await this.adapter.queryAll<RawWorkerPullClaimRow>(
            `SELECT * FROM worker_pull_claims
             WHERE project_path = ? AND member_id = ? AND state = 'active'
             ORDER BY expires_at ASC`,
            projectPath,
            memberId,
        );
        return rows.map(toRow);
    }

    /** Every active claim of one project, oldest expiry first (recovery sweep). */
    async listActive(projectPath: string): Promise<WorkerPullClaimRow[]> {
        const rows = await this.adapter.queryAll<RawWorkerPullClaimRow>(
            `SELECT * FROM worker_pull_claims WHERE project_path = ? AND state = 'active' ORDER BY expires_at ASC`,
            projectPath,
        );
        return rows.map(toRow);
    }

    async put(row: WorkerPullClaimRow): Promise<void> {
        await this.adapter.run(
            `INSERT INTO worker_pull_claims (
                project_path, task_id, member_id, owner_caller_id, attempt_token, attempts, state, outcome,
                artifacts_json, message_json, expires_at, created_at, updated_at,
                dispatch_intent_json, provider_binding_json, waiting_json, quarantine_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_path, task_id) DO UPDATE SET
                member_id = excluded.member_id,
                owner_caller_id = excluded.owner_caller_id,
                attempt_token = excluded.attempt_token,
                attempts = excluded.attempts,
                state = excluded.state,
                outcome = excluded.outcome,
                artifacts_json = excluded.artifacts_json,
                message_json = excluded.message_json,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at,
                dispatch_intent_json = excluded.dispatch_intent_json,
                provider_binding_json = excluded.provider_binding_json,
                waiting_json = excluded.waiting_json,
                quarantine_json = excluded.quarantine_json`,
            row.projectPath,
            row.taskId,
            row.memberId,
            row.ownerCallerId,
            row.attemptToken,
            row.attempts,
            row.state,
            row.outcome,
            row.artifactsJson,
            row.messageJson,
            row.expiresAt,
            row.createdAt,
            row.updatedAt,
            row.dispatchIntentJson ?? null,
            row.providerBindingJson ?? null,
            row.waitingJson ?? null,
            row.quarantineJson ?? null,
        );
    }
}
