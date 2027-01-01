import type { DbAdapter } from '@gobing-ai/ts-db';
import { InboxDao } from './inbox-dao';

// ── Types (feature G4 / ADR-057 wave 1) ──

/**
 * Live occupant identity for a spec-addressed run. `specId` is retained even
 * after `drainIntoPrompt` rewrites `--agent` to the spec's coding-agent type so
 * a sibling agent can address the run by spec + runId.
 */
export interface OccupantRef {
    specId: string;
    agentKind: string;
    /** Supervisor registry id when supervised; null for one-shot `agent run`. */
    processId: string | null;
    runId: string;
    /** Monotonic per specId; +1 each new run row. */
    generation: number;
}

/** Path-only artifact reference — never stdout/stderr bodies (design §4). */
export interface CoordinationArtifactRef {
    kind: 'result' | 'log' | 'verdict';
    path: string;
    mediaType?: string;
}

/** Coordination-facing run record: occupant + status + path-only artifact refs. */
export interface CoordinationRun {
    occupant: OccupantRef;
    status: 'running' | 'exited' | 'errored';
    startedAt: string;
    completedAt: string | null;
    artifactRefs: CoordinationArtifactRef[];
}

/** Raw coordination_runs row. */
export interface CoordinationRunRow {
    spec_id: string;
    agent_kind: string;
    process_id: string | null;
    run_id: string;
    generation: number;
    status: string;
    started_at: string;
    completed_at: string | null;
    artifact_refs_json: string;
    message_ids_json: string;
    task_id: string | null;
    outcome: string;
    /** ADR-132 lineage edge: the run that dispatched this one (null for a root). */
    parent_run_id: string | null;
    /** A2A remote identity (1334): present only for A2A-driven runs; null for local runs. */
    remote_task_id?: string | null;
    remote_context_id?: string | null;
    caller_id?: string | null;
    worker_caller_id?: string | null;
}

/**
 * 0833 completion receipt: the durable association between a finished run and
 * the request that caused it, written by the exit sink in
 * `AgentService.executeRun` (R1). `messageIds` are the inbox messages claimed
 * by the drain that produced the invocation — empty for a run with no
 * originating request (R7: an empty list, never an invented association).
 * `outcome` is a closed vocabulary: the exit sink writes only
 * 'run-exit-only' (zero exit, no verification result — R4) or 'errored';
 * 'verified' is reserved for the workflow verification path (R3: run exit is
 * not task completion).
 */
export interface CoordinationRunReceipt {
    messageIds: string[];
    taskId?: string;
    outcome: 'run-exit-only' | 'errored' | 'verified' | 'input-required';
}

/** Input for inserting a run at invoke start (status=running). */
export interface StartCoordinationRunInput {
    specId: string;
    agentKind: string;
    processId: string | null;
    runId: string;
    generation: number;
    startedAt: string;
    /** Persist origin before dispatch so an interrupted run remains attributable. */
    messageIds?: string[];
    taskId?: string;
    /**
     * The dispatching run's id (1076 R3, ADR-132): a workflow dispatch names it in the request
     * key `<runId>/<state>`, and a nested agent run inherits `SPUR_RUN_ID`. Absent = root.
     */
    parentRunId?: string;
    /** Remote A2A task identity, persisted before the first task poll (1334 R4). */
    remoteTaskId?: string;
    remoteContextId?: string;
}

// ── DAO ──

/**
 * DAO for the `coordination_runs` table (ADR-057 wave 1). Stores occupant pins
 * and path-only artifact refs so another agent can address a sibling run by
 * runId. Never stores stdout/stderr bodies.
 */
export class CoordinationRunDao {
    constructor(private readonly db: DbAdapter) {}

    /** Aggregate project-local coordination runs without loading identifiers or artifacts. */
    async countByStatus() {
        const counts = { running: 0, exited: 0, errored: 0 };
        const rows = await this.db.queryAll<{ status: string; total: number }>(
            'SELECT status, COUNT(*) AS total FROM coordination_runs GROUP BY status',
        );
        for (const { status, total } of rows) {
            if (status === 'running' || status === 'exited' || status === 'errored') counts[status] = Number(total);
        }
        return counts;
    }

    /** Insert a run row at status=running. Call once per invoke at start. */
    async insertStart(input: StartCoordinationRunInput): Promise<void> {
        await this.db.run(
            `INSERT INTO coordination_runs
                (spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, parent_run_id, remote_task_id, remote_context_id, caller_id)
             VALUES (?, ?, ?, ?, ?, 'running', ?, NULL, '[]', ?, ?, ?, ?, ?, ?)`,
            input.specId,
            input.agentKind,
            input.processId,
            input.runId,
            input.generation,
            input.startedAt,
            JSON.stringify(input.messageIds ?? []),
            input.taskId ?? null,
            input.parentRunId ?? null,
            input.remoteTaskId ?? null,
            input.remoteContextId ?? null,
            await new InboxDao(this.db).verifiedCallerForMessages(input.messageIds ?? []),
        );
    }

    /**
     * Update a run's terminal status, completion timestamp, artifact refs, and
     * completion receipt (0833 R1). The receipt is required so no caller can
     * forget the correlation — `{ messageIds: [], outcome: … }` is the
     * legitimate empty case (R7).
     */
    async updateExit(
        runId: string,
        status: 'exited' | 'errored',
        completedAt: string,
        artifactRefsJson: string,
        receipt: CoordinationRunReceipt,
        onlyRunning = false,
    ): Promise<void> {
        await this.db.run(
            `UPDATE coordination_runs
             SET status = ?, completed_at = ?, artifact_refs_json = ?, message_ids_json = ?, task_id = ?, outcome = ?
             WHERE run_id = ? AND (? = 0 OR status = 'running')`,
            status,
            completedAt,
            artifactRefsJson,
            JSON.stringify(receipt.messageIds),
            receipt.taskId ?? null,
            receipt.outcome,
            runId,
            onlyRunning ? 1 : 0,
        );
    }

    /**
     * Keep a claimed member request live while its nested workflow is paused on input.
     *
     * `status=running` is deliberate: the A2A task projection treats the row as the live
     * owner of its lane, while the `input-required` outcome lets restart reconciliation and
     * orphan reaping distinguish an intentional pause from a crashed worker.  This is not a
     * terminal receipt and therefore never stamps `completed_at`.
     */
    async updateInputRequired(
        runId: string,
        artifactRefsJson: string,
        receipt: Omit<CoordinationRunReceipt, 'outcome'>,
    ): Promise<void> {
        await this.db.run(
            `UPDATE coordination_runs
             SET status = 'running', completed_at = NULL, artifact_refs_json = ?, message_ids_json = ?, task_id = ?, outcome = 'input-required'
             WHERE run_id = ?`,
            artifactRefsJson,
            JSON.stringify(receipt.messageIds),
            receipt.taskId ?? null,
            runId,
        );
    }

    /**
     * Runs whose receipt records the given originating message id (0833 R5).
     * json1 `json_each` over `message_ids_json`; ordering is newest-start first.
     */
    async listByMessageId(messageId: string): Promise<CoordinationRunRow[]> {
        return (
            (await this.db.queryAll<CoordinationRunRow>(
                `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                 FROM coordination_runs r, json_each(r.message_ids_json)
                 WHERE json_each.value = ?
                 ORDER BY r.started_at DESC`,
                messageId,
            )) ?? []
        );
    }

    /** Runs whose receipt records the given task id (0833 R5). */
    async listByTaskId(taskId: string): Promise<CoordinationRunRow[]> {
        return (
            (await this.db.queryAll<CoordinationRunRow>(
                `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                 FROM coordination_runs
                 WHERE task_id = ?
                 ORDER BY started_at DESC`,
                taskId,
            )) ?? []
        );
    }

    /**
     * Runs dispatched BY `runId` (1076 R3, ADR-132) — the downward half of the lineage tree.
     * Ordered oldest-first so a trace reads in dispatch order.
     */
    async listByParentRunId(runId: string): Promise<CoordinationRunRow[]> {
        try {
            return (
                (await this.db.queryAll<CoordinationRunRow>(
                    `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                     FROM coordination_runs
                     WHERE parent_run_id = ?
                     ORDER BY started_at ASC`,
                    runId,
                )) ?? []
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: coordination_runs')) {
                return [];
            }
            throw error;
        }
    }

    /** Get a run row by runId, or null. */
    async getByRunId(runId: string): Promise<CoordinationRunRow | null> {
        try {
            return (
                (await this.db.queryFirst<CoordinationRunRow>(
                    `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                     FROM coordination_runs WHERE run_id = ?`,
                    runId,
                )) ?? null
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: coordination_runs')) {
                return null;
            }
            throw error;
        }
    }

    /** Any unresolved running generation consumes this instance's capacity. */
    async hasRunning(specId: string): Promise<boolean> {
        return (
            (await this.db.queryFirst<{ run_id: string }>(
                "SELECT run_id FROM coordination_runs WHERE spec_id = ? AND status = 'running' LIMIT 1",
                specId,
            )) !== undefined
        );
    }

    /**
     * G71 R2 (1091): finalize every run this spec left `running`, in ONE pass.
     *
     * Only a graceful `AgentService.run` exit writes `updateExit`; a loop that died
     * ungracefully (SIGKILL, OOM, crash) never reaches it, so its row stays `running` forever —
     * `hasRunning` then keeps the instance out of the idle set and its keyed attempt never gets a
     * definite receipt. The supervisor runs at most one loop per spec (`SupervisorService.start`
     * returns the live entry instead of spawning a second), so every `running` row for this spec
     * observed at loop start is an orphan. Idempotent: a second call reaps nothing. Reuses
     * `updateExit`'s column contract (`status`, `completed_at`, `outcome`); the run's existing
     * artifact refs, message ids and task id are preserved as its last known record. Returns the
     * finalized rows so the caller can wake the orchestrator.
     */
    async reapOrphanedRunning(specId: string, completedAt: string): Promise<CoordinationRunRow[]> {
        try {
            const rows =
                (await this.db.queryAll<CoordinationRunRow>(
                    `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                     FROM coordination_runs
                     WHERE spec_id = ? AND status = 'running' AND remote_task_id IS NULL AND outcome <> 'input-required'`,
                    specId,
                )) ?? [];
            if (rows.length === 0) return [];
            const reaped: CoordinationRunRow[] = [];
            for (const row of rows) {
                await this.db.run(
                    `UPDATE coordination_runs
                     SET status = 'errored', completed_at = ?, outcome = 'errored'
                     WHERE run_id = ? AND status = 'running'`,
                    completedAt,
                    row.run_id,
                );
                reaped.push({ ...row, status: 'errored', completed_at: completedAt, outcome: 'errored' });
            }
            return reaped;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: coordination_runs')) {
                return [];
            }
            throw error;
        }
    }

    /** Latest occupant row for a specId (highest generation, then newest started), or null. */
    async getLatestBySpecId(specId: string): Promise<CoordinationRunRow | null> {
        try {
            return (
                (await this.db.queryFirst<CoordinationRunRow>(
                    `SELECT spec_id, agent_kind, process_id, run_id, generation, status, started_at, completed_at, artifact_refs_json, message_ids_json, task_id, outcome, parent_run_id, remote_task_id, remote_context_id, caller_id, worker_caller_id
                     FROM coordination_runs
                     WHERE spec_id = ?
                     ORDER BY generation DESC, started_at DESC
                     LIMIT 1`,
                    specId,
                )) ?? null
            );
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: coordination_runs')) {
                return null;
            }
            throw error;
        }
    }

    /** Max generation observed for a specId, or null if none. */
    async maxGeneration(specId: string): Promise<number | null> {
        try {
            const row = await this.db.queryFirst<{ g: number | null }>(
                'SELECT MAX(generation) AS g FROM coordination_runs WHERE spec_id = ?',
                specId,
            );
            return row?.g ?? null;
        } catch (error) {
            if (error instanceof Error && error.message.includes('no such table: coordination_runs')) {
                return null;
            }
            throw error;
        }
    }

    /** Delete all rows (test teardown only). */
    async deleteAll(): Promise<void> {
        await this.db.run('DELETE FROM coordination_runs');
    }
}
