import type { DbAdapter } from '@gobing-ai/ts-db';
import { EntityDao } from '@gobing-ai/ts-db';
import { runs } from '../schema/runs';
import { createId } from './base';

/** Workflow run row stored by the CLI persistence layer. */
export type RunRecord = typeof runs.$inferSelect;

/**
 * Current workflow layer vocabulary persisted in `definitionSource.layer`
 * (ADR-113 / task 0819). Rows written before the rename may carry the legacy
 * alias instead — read them through {@link normalizePersistedWorkflowLayer}.
 */
export type PersistedWorkflowLayer = 'project' | 'registered' | 'shared';

/**
 * Map a persisted `definitionSource.layer` to the current vocabulary. The legacy
 * `bundled` alias reads as `shared` (ADR-113), so an inline run started before the
 * rename still resumes; anything else outside the vocabulary is `null` (malformed).
 */
export function normalizePersistedWorkflowLayer(layer: unknown): PersistedWorkflowLayer | null {
    if (layer === 'bundled') return 'shared';
    if (layer === 'project' || layer === 'registered' || layer === 'shared') return layer;
    return null;
}

/**
 * Resolved launch source recorded alongside run identity (0784 R1): resume must
 * replay this exact file from this exact workdir instead of re-deriving a path
 * from `workflow_name` (which can silently resolve a same-named replacement).
 */
export interface RunDefinitionSource {
    /** Absolute path of the launched definition file. */
    path: string;
    /** Resolver layer the launch resolved through (ADR-113 vocabulary). */
    layer: PersistedWorkflowLayer;
    /** Absolute working directory the run was launched from. */
    workdir: string;
}

/** Input accepted by RunDao.create. */
export interface CreateRunInput {
    workspaceId?: string;
    status?: string;
    agent?: string;
}

/**
 * One run row as the trace/probe reads it (`traceRowById`). `pid` rides along so a
 * worker-liveness probe costs one read instead of two (1319 R1).
 */
export interface RunTraceRow {
    id: string;
    workflow_name: string;
    mode: string;
    status: string;
    agent: string | null;
    started_at: string;
    completed_at: string | null;
    /** 1319 R8: the pause anchor — the row is updated when the engine pauses the run (epoch ms). */
    updated_at?: number | string | null;
    terminal_reason: string | null;
    metadata_json: string;
    pid: number | null;
    /** Included for resume eligibility after the engine has initialized its ownership columns. */
    owner_attempt?: string | null;
}

/** Native resume owner identity used by the Spur-specific paused-cursor CAS. */
export interface ResumeClaimOwner {
    attemptId: string;
    pid?: number;
}

/** Owner epoch a host receipt was validated against before entering the engine. */
export interface ResumeClaimCursor {
    previousOwnerAttempt: string | null;
}

/** DAO for workflow run persistence owned by Spur. */
export class RunDao extends EntityDao<typeof runs, typeof runs.id> {
    constructor(adapter: DbAdapter) {
        super(adapter, runs, [runs.id], 'runs');
    }

    /** Create a new run row. */
    open(input: CreateRunInput = {}): Promise<RunRecord> {
        return super.create({
            id: createId('run'),
            workspaceId: input.workspaceId ?? null,
            status: input.status ?? 'pending',
            agent: input.agent ?? null,
            startedAt: Date.now(),
            completedAt: null,
        });
    }

    // ── Trace queries (raw SQL — engine-writes use TEXT timestamps that
    //    differ from the integer schema; parameterized SQL handles this.)

    /** Raw row shape returned by trace / run-store list queries. */
    traceRows(filter: {
        workflow?: string;
        status?: string;
        since?: string;
        /** Exclusive keyset: rows strictly older than this cursor (task 0373). */
        before?: { started_at: string; id: string };
        limit: number;
    }): Promise<
        Array<{
            id: string;
            workflow_name: string;
            mode: string;
            status: string;
            agent: string | null;
            started_at: string;
            completed_at: string | null;
            metadata_json: string;
            /** 1319 R8: pause anchor, so a listed paused run can be labelled stalled (epoch ms). */
            updated_at: number | string | null;
        }>
    > {
        return this.adapter.queryAll(
            `SELECT id, workflow_name, mode, status, agent, started_at, completed_at, metadata_json, updated_at
             FROM runs
             WHERE (?1 IS NULL OR workflow_name = ?1)
               AND (?2 IS NULL OR status = ?2)
               AND (?3 IS NULL OR julianday(started_at) >= julianday(?3))
               AND (
                 ?4 IS NULL
                 OR started_at < ?4
                 OR (started_at = ?4 AND id < ?5)
               )
             ORDER BY started_at DESC, id DESC
             LIMIT ?6`,
            filter.workflow ?? null,
            filter.status ?? null,
            filter.since ?? null,
            filter.before?.started_at ?? null,
            filter.before?.id ?? null,
            filter.limit,
        );
    }

    /** Distinct non-empty workflow names with runs starting inside the optional [since, until] window. */
    async distinctWorkflowNames(filter: { since?: string; until?: string } = {}): Promise<string[]> {
        const rows = await this.adapter.queryAll<{ workflow_name: string }>(
            `SELECT DISTINCT workflow_name
             FROM runs
             WHERE workflow_name IS NOT NULL AND workflow_name <> ''
               AND (?1 IS NULL OR julianday(started_at) >= julianday(?1))
               AND (?2 IS NULL OR julianday(started_at) <= julianday(?2))`,
            filter.since ?? null,
            filter.until ?? null,
        );
        return rows.map((row) => row.workflow_name);
    }

    /** Fetch a single run row by id for trace timeline / run-store detail. */
    traceRowById(runId: string, includeResumeOwner = false): Promise<RunTraceRow | undefined> {
        // Ownership columns are initialized by the engine. SELECT * keeps unknown/legacy-run
        // rejection read-only when those columns do not exist yet, without splitting the snapshot.
        return this.adapter.queryFirst(
            includeResumeOwner
                ? 'SELECT * FROM runs WHERE id = ?'
                : 'SELECT id, workflow_name, mode, status, agent, started_at, completed_at, updated_at, terminal_reason, metadata_json, pid FROM runs WHERE id = ?',
            runId,
        );
    }

    /**
     * Claim a resume only while the native paused cursor is still the one the host validated.
     *
     * The workflow engine's generic claim CAS fences only the run status, but a second pause can
     * be created between that caller's precheck and the generic CAS. The owner attempt is a
     * monotonic resume epoch: this statement extends the same atomic mutation with the epoch the
     * caller observed before preflight. A false result is a lost claim and performs no mutation.
     */
    async claimResumeOwnership(
        runId: string,
        owner: ResumeClaimOwner,
        expectedStatuses: readonly string[],
        cursor: ResumeClaimCursor,
    ): Promise<boolean> {
        if (owner.attemptId === '' || expectedStatuses.length === 0) return false;
        const statusPlaceholders = expectedStatuses.map(() => '?').join(', ');
        const params: unknown[] = [
            owner.attemptId,
            owner.pid ?? null,
            Date.now(),
            runId,
            ...expectedStatuses,
            cursor.previousOwnerAttempt,
        ];
        // `RETURNING` is deliberately the claim result. A read after a write can observe a
        // later winner (especially when callers reuse an explicit token), falsely attributing
        // that row to this call. SQLite and D1 both execute this single guarded statement
        // atomically and return a row only when THIS update matched.
        const claimed = await this.adapter.queryFirst<{ id: string; status: string; owner_attempt: string | null }>(
            `UPDATE runs
             SET status = 'running', completed_at = NULL, terminal_reason = NULL,
                 owner_attempt = ?, owner_pid = ?, updated_at = ?
             WHERE id = ?
               AND status IN (${statusPlaceholders})
               AND owner_attempt IS ?
             RETURNING id, status, owner_attempt`,
            ...params,
        );
        return claimed?.id === runId && claimed.status === 'running' && claimed.owner_attempt === owner.attemptId;
    }

    /**
     * 1326 R10: rows whose id starts with `prefix`, capped at 21 so the caller can distinguish
     * "unique" from "ambiguous" without materializing a broad prefix. `substr` comparison, not
     * `LIKE` — a prefix containing `_` or `%` must not acquire wildcard semantics.
     */
    traceRowsByIdPrefix(prefix: string): Promise<Array<{ id: string }>> {
        return this.adapter.queryAll<{ id: string }>(
            'SELECT id FROM runs WHERE substr(id, 1, length(?1)) = ?1 ORDER BY id LIMIT 21',
            prefix,
        );
    }

    /**
     * Run rows whose metadata carries a recorded external-job map (D93 R1).
     *
     * The read is a bounded full scan by `json_type` — a cross-run table with an index is the
     * follow-up (ADR-154 defers it), and callers cap and sort the result.
     */
    runsWithExternalJobs(): Promise<Array<Pick<RunTraceRow, 'id' | 'workflow_name' | 'status' | 'metadata_json'>>> {
        return this.adapter.queryAll<Pick<RunTraceRow, 'id' | 'workflow_name' | 'status' | 'metadata_json'>>(
            `SELECT id, workflow_name, status, metadata_json FROM runs
             WHERE json_type(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.externalJobs') = 'object'`,
        );
    }

    /**
     * Fail a PAUSED run with a terminal reason (D94/ADR-155 R2).
     *
     * The `status='paused'` predicate is the CAS: a run resumed or cancelled in the meantime keeps
     * its own outcome, so a settle that lost the race cannot overwrite a live run. Returns whether
     * this call performed the transition.
     */
    async failPausedRun(runId: string, reason: string): Promise<boolean> {
        const before = await this.adapter.queryFirst<{ status: string }>(
            'SELECT status FROM runs WHERE id = ?1',
            runId,
        );
        if (before?.status !== 'paused') return false;
        const nowIso = new Date().toISOString();
        await this.adapter.run(
            `UPDATE runs SET status = 'failed', completed_at = ?1, updated_at = ?1, terminal_reason = ?2
             WHERE id = ?3 AND status = 'paused'`,
            nowIso,
            reason,
            runId,
        );
        const after = await this.adapter.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?1', runId);
        return after?.status === 'failed';
    }

    /** Merge metadata into metadata_json using json_patch without replacing existing keys. */
    mergeMetadata(runId: string, patch: Record<string, unknown>): Promise<void> {
        return this.adapter.run(
            `UPDATE runs
             SET metadata_json = json_patch(
                 COALESCE(NULLIF(metadata_json, ''), '{}'),
                 ?1
             )
             WHERE id = ?2`,
            JSON.stringify(patch),
            runId,
        );
    }

    /** Stamp metadata_json for a run (merges patch into metadata_json). */
    stampMetadata(runId: string, metadata: Record<string, unknown>): Promise<void> {
        return this.mergeMetadata(runId, metadata);
    }

    /**
     * 1765: atomically claim a waiting `resourcePreflight` record for one wake consumer by stamping a
     * fresh owner token under a conditional UPDATE. Returns true only for the single winner (the
     * row now carries the token, still waiting, in the same generation).
     */
    async claimResourcePreflightOwner(
        runId: string,
        expected: { state: string; generation: number; owner: string | null },
        token: string,
    ): Promise<boolean> {
        await this.adapter.run(
            `UPDATE runs
             SET metadata_json = json_set(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.resourcePreflight.owner', ?1)
             WHERE id = ?2
               AND status IN ('paused', 'interrupted')
               AND json_extract(metadata_json, '$.resourcePreflight.status') = 'waiting'
               AND json_extract(metadata_json, '$.resourcePreflight.state') = ?3
               AND json_extract(metadata_json, '$.resourcePreflight.generation') = ?4
               AND COALESCE(json_extract(metadata_json, '$.resourcePreflight.owner'), '') = ?5`,
            token,
            runId,
            expected.state,
            expected.generation,
            expected.owner ?? '',
        );
        const row = await this.adapter.queryFirst<{
            status: string | null;
            generation: number | null;
            owner: string | null;
        }>(
            `SELECT json_extract(metadata_json, '$.resourcePreflight.status') AS status,
                    json_extract(metadata_json, '$.resourcePreflight.generation') AS generation,
                    json_extract(metadata_json, '$.resourcePreflight.owner') AS owner
             FROM runs WHERE id = ?1`,
            runId,
        );
        return row?.status === 'waiting' && row.generation === expected.generation && row.owner === token;
    }

    /**
     * Merge a metadata patch only while the row still holds one of `statuses` (1319 R2). The
     * WHERE clause is the race fence: a run that reached a terminal state between the caller's
     * probe and this write keeps its own metadata untouched.
     */
    mergeMetadataIfStatus(runId: string, patch: Record<string, unknown>, statuses: readonly string[]): Promise<void> {
        if (statuses.length === 0) return Promise.resolve();
        const placeholders = statuses.map((_, i) => `?${i + 3}`).join(', ');
        return this.adapter.run(
            `UPDATE runs
             SET metadata_json = json_patch(
                 COALESCE(NULLIF(metadata_json, ''), '{}'),
                 ?1
             )
             WHERE id = ?2 AND status IN (${placeholders})`,
            JSON.stringify(patch),
            runId,
            ...statuses,
        );
    }

    /**
     * Record the workflow run identity (0768) — and, when supplied, the resolved
     * launch source (0784 R1) — into metadata_json. Uses json_set instead of
     * json_patch: RFC-7396 merge patch DELETES keys whose patch value is null,
     * but a known-unversioned run must record workflowVersion as JSON null so
     * resume can distinguish it from a pre-0768 row with no key.
     *
     * The merge is CONDITIONAL on `$.definitionDigest` being absent (0784 R1):
     * identity is immutable once stamped, so an attach/race can never overwrite
     * the original launch digest — or its documented legacy absence — with a
     * later resolution. The definitionSource object is written as three flat
     * json_set paths in the SAME statement, so a row can never be half-sourced.
     */
    stampRunIdentity(
        runId: string,
        definitionDigest: string,
        workflowVersion: string | null,
        source?: RunDefinitionSource,
        opts?: { dryRun?: boolean; operation?: Record<string, unknown> },
    ): Promise<void> {
        // One json_set carries every identity field (digest, version, source, dryRun, operation)
        // in the SAME statement, with positional placeholders numbered as the sets are built.
        const sets: string[] = ["'$.definitionDigest', ?", "'$.workflowVersion', ?"];
        const params: unknown[] = [definitionDigest, workflowVersion];
        if (source !== undefined) {
            sets.push(
                "'$.definitionSource.path', ?",
                "'$.definitionSource.layer', ?",
                "'$.definitionSource.workdir', ?",
            );
            params.push(source.path, source.layer, source.workdir);
        }
        if (opts?.dryRun === true) sets.push("'$.dryRun', json('true')");
        if (opts?.operation !== undefined) {
            sets.push("'$.operation', json(?)");
            params.push(JSON.stringify(opts.operation));
        }
        params.push(runId);
        return this.adapter.run(
            `UPDATE runs
             SET metadata_json = json_set(
                 COALESCE(NULLIF(metadata_json, ''), '{}'),
                 ${sets.join(', ')}
             )
             WHERE id = ?
               AND json_type(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.definitionDigest') IS NULL`,
            ...params,
        );
    }

    /** Merge a terminal workflow failure reason without replacing existing metadata. */
    stampFailureReason(runId: string, reason: string): Promise<void> {
        return this.adapter.run(
            `UPDATE runs
             SET metadata_json = json_set(
                 COALESCE(NULLIF(metadata_json, ''), '{}'),
                 '$.failureReason',
                 ?1
             )
             WHERE id = ?2`,
            reason,
            runId,
        );
    }

    /**
     * Find runs stuck in a non-terminal status (`running`/`pending`) that started
     * before `cutoffIso`. These are orphans — a process was killed (timeout, crash,
     * Ctrl-C) before the engine could finalize the run. Returns the rows; the caller
     * decides whether to finalize them.
     *
     * Comparison is on `started_at`, which the engine writes as a TEXT ISO-8601 string
     * (lexicographically ordered, so a string `<` is a chronological `<`). `updated_at`
     * is deliberately not used — it is an INTEGER epoch on engine writes, so mixing it
     * with the ISO cutoff would compare incompatible types. "Started long ago and still
     * running" is the sound, type-safe staleness signal.
     */
    /**
     * Every non-terminal run, regardless of age (task 0711 R5). Checkpoint
     * reclamation keeps any checkpoint whose `run_id` appears here — a run may
     * legitimately outlive typical staleness windows.
     */
    listActiveRuns(): Promise<Array<{ id: string; status: string; started_at: string }>> {
        return this.adapter.queryAll(
            `SELECT id, status, started_at
             FROM runs
             WHERE status NOT IN ('done', 'failed', 'cancelled')
             ORDER BY started_at ASC`,
        );
    }

    listStaleRuns(cutoffIso: string): Promise<Array<{ id: string; status: string; started_at: string }>> {
        return this.adapter.queryAll(
            `SELECT id, status, started_at
             FROM runs
             WHERE status IN ('running', 'pending')
               AND started_at < ?1
             ORDER BY started_at ASC`,
            cutoffIso,
        );
    }

    /**
     * Mark a non-terminal run as `failed` with a completion timestamp and a reason
     * stamped into metadata_json. Idempotent against already-terminal runs (the
     * status guard in the WHERE clause prevents clobbering a `done`/`failed` run).
     */
    async finalizeStale(runId: string, reason: string): Promise<void> {
        const nowIso = new Date().toISOString();
        await this.adapter.run(
            `UPDATE runs
             SET status = 'failed', completed_at = ?1, updated_at = ?1,
                 metadata_json = json_set(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.staleReason', ?2)
             WHERE id = ?3 AND status IN ('running', 'pending')`,
            nowIso,
            reason,
            runId,
        );
    }

    /**
     * Explicit operator cancellation (task 1048 R1/R2): finalize a resumable run —
     * `running`, `pending`, `paused`, `interrupted` — as `failed` with the closed
     * terminal reason `cancelled` (0937 enum), a completion timestamp, and the
     * existing human-readable metadata message. The WHERE guard is the race fence:
     * a run that became terminal before this UPDATE lands is left untouched, so a
     * concurrent engine close can never be clobbered and terminal rows never gain
     * cancel metadata. Deliberately wider than {@link finalizeStale} — `clean`'s
     * stale sweep stays running/pending only (R3), while an operator's cancel
     * reaches every resumable state.
     */
    async cancelRun(runId: string): Promise<void> {
        const nowIso = new Date().toISOString();
        await this.adapter.run(
            `UPDATE runs
             SET status = 'failed', completed_at = ?1, updated_at = ?1,
                 terminal_reason = 'cancelled',
                 metadata_json = json_set(COALESCE(NULLIF(metadata_json, ''), '{}'), '$.staleReason', ?2)
             WHERE id = ?3 AND status IN ('running', 'pending', 'paused', 'interrupted')`,
            nowIso,
            'cancelled by operator (spur workflow cancel)',
            runId,
        );
    }

    /**
     * Record the OS pid of the worker subprocess for an async run, so
     * `spur workflow cancel <run-id>` can SIGTERM it. The `pid` column is added
     * by the `0005_spur_cli_run_pid` migration. `null` clears it.
     */
    async setPid(runId: string, pid: number | null): Promise<void> {
        await this.adapter.run('UPDATE runs SET pid = ? WHERE id = ?', pid, runId);
    }

    /**
     * Read the recorded worker pid for a run, or `null` when none was recorded
     * (sync runs, runs from before the pid column, or a cleared pid).
     */
    async getPid(runId: string): Promise<number | null> {
        const row = await this.adapter.queryFirst<{ pid: number | null }>('SELECT pid FROM runs WHERE id = ?', runId);
        return row?.pid ?? null;
    }
}
