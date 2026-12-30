import { join } from 'node:path';
import type { DbAdapter } from '@gobing-ai/ts-db';
import { WORKFLOW_ENGINE_SCHEMA_SQL } from '@gobing-ai/ts-dual-workflow-engine';
import { HISTORY_IMPORT_SCHEMA_SQL } from '@gobing-ai/ts-llm-jsonl-importer';
import { RULE_ENGINE_SCHEMA_SQL } from '@gobing-ai/ts-rule-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { IMPORTER_SCHEMA_KEY, IMPORTER_SCHEMA_LEDGER_PREFIX } from './analytics/importer-schema-version';
import { HISTORY_DIMENSION_MARTS_SCHEMA_SQL } from './migration-sql.generated';
import { DOMAIN_SCHEMA_SQL, INBOX_MESSAGES_TABLE_SQL, PLANNING_SCHEMA_SQL } from './schema';

/** Embedded CLI migration used when no migration folder is available. */
export interface CliMigration {
    id: string;
    sql: string;
    addColumnIfMissing?: {
        table: string;
        column: string;
    };
}

/**
 * DDL for the team-mode `inbox_messages` table owned by `@gobing-ai/ts-db`
 * (`InboxMessageDao`). ts-db ships the Drizzle table but no SQL constant, so the
 * DDL is mirrored here and kept byte-compatible with `drizzle/0001_spur_cli_team_inbox.sql`.
 * Column types and the `(to_id, status)` pending-lookup index must match the package.
 */
export const INBOX_MESSAGES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS inbox_messages (
    id TEXT PRIMARY KEY,
    from_id TEXT,
    to_id TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    in_reply_to TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    delivered_at INTEGER,
    inject_attempts INTEGER NOT NULL DEFAULT 0,
    inject_error TEXT,
    request_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_inbox_messages_to_status ON inbox_messages (to_id, status);

-- 0832: caller-minted idempotency key on send. Partial unique index — SQLite
-- allows unlimited NULLs, so keyless sends are unaffected while keyed sends are
-- collision-proof (the constraint arbitrates concurrent submissions).
CREATE UNIQUE INDEX IF NOT EXISTS idx_inbox_messages_request_key ON inbox_messages (request_key) WHERE request_key IS NOT NULL;
`;

/**
 * 0832: add the `request_key` column (nullable, no default) plus the partial
 * unique index `idx_inbox_messages_request_key` to legacy `inbox_messages`
 * tables created before task 0832. Fresh databases already get both from
 * `INBOX_MESSAGES_SCHEMA_SQL` (`0000`/`0001`), so this migration journals
 * itself without executing when the column is present (`addColumnIfMissing`,
 * the `0041` queue-jobs precedent). The partial index mirrors ts-db 0.4.65's
 * embedded migration `0014_inbox_messages_request_key` — the constraint is the
 * race arbiter behind `enqueueIdempotent`.
 *
 * Ownership note: the frozen spec said "no Spur-local migration for
 * inbox_messages; the table belongs to ts-db" — but spur DBs are provisioned
 * from THIS mirror (drizzle/0001 + `__spur_cli_migrations` journal), not from
 * ts-db's embedded migrations, so without a Spur-side incremental step
 * `InboxMessageDao.enqueueIdempotent` fails with `no column named request_key`
 * on every existing database (the 0817/0041 shape, empirically re-verified).
 */
export const INBOX_MESSAGES_REQUEST_KEY_SCHEMA_SQL = `
ALTER TABLE inbox_messages ADD COLUMN request_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inbox_messages_request_key ON inbox_messages (request_key) WHERE request_key IS NOT NULL;
`;

/**
 * 0204 P2: Spur-local `read_at` read receipt on `inbox_messages` (ms epoch, NULL = unread).
 * Deliberately NOT in {@link INBOX_MESSAGES_SCHEMA_SQL}: that DDL mirrors the ts-db table
 * byte-for-byte, and ts-db does not model read state. Fresh and legacy DBs both gain the
 * column here (`addColumnIfMissing` guards with `read_at`). Mirrored in
 * `drizzle/0053_spur_cli_inbox_messages_read_at.sql`.
 */
export const INBOX_MESSAGES_READ_AT_SCHEMA_SQL = `
ALTER TABLE inbox_messages ADD COLUMN read_at INTEGER;
`;

/**
 * 1555 R10: the A2A conversation id, separate from the planning-task linkage in `task_id`. Kept out
 * of {@link INBOX_MESSAGES_SCHEMA_SQL} so the ts-db mirror DDL stays byte-compatible;
 * addColumnIfMissing guards both fresh and legacy DBs. Mirrored in
 * `drizzle/0063_spur_cli_inbox_messages_context_id.sql`.
 */
export const INBOX_MESSAGES_CONTEXT_ID_SCHEMA_SQL = `
ALTER TABLE inbox_messages ADD COLUMN context_id TEXT;
`;

/**
 * 1580 R3: the typed `spur.op/v1` envelope beside the rendered body, so a replay can prove the
 * same request and a projection can echo the op. Kept out of {@link INBOX_MESSAGES_SCHEMA_SQL} for
 * the same byte-compatibility reason as `context_id`; `addColumnIfMissing` guards fresh and legacy
 * DBs. Mirrored in `drizzle/0064_spur_cli_inbox_messages_op.sql`.
 */
export const INBOX_MESSAGES_OP_SCHEMA_SQL = `
ALTER TABLE inbox_messages ADD COLUMN op TEXT;
`;

/**
 * 1266 R1 (G11, ADR-143): drop and recreate `inbox_messages` as a Spur-owned table.
 *
 * The ts-db shape could not express routing (`kind`), dispatch linkage (`task_id`,
 * `parent_run_id`) or a non-null sender, and extending it column by column would leave
 * two owners of one table. Existing inbox rows are dropped by operator decision A6 —
 * there is no migration of old messages. `DROP TABLE IF EXISTS` makes the step
 * idempotent on both a fresh DB (0001 created the old table) and a journal that never
 * had the table, so this migration needs no table-absence guard; the 0043/0053 guards
 * stay because they run before this step and protect legacy journals. Mirrored in
 * `drizzle/0054_spur_cli_inbox_messages_rebuild.sql`.
 */
export const INBOX_MESSAGES_REBUILD_SQL = `
DROP TABLE IF EXISTS inbox_messages;
${INBOX_MESSAGES_TABLE_SQL}
`;

/**
 * DDL for the `queue_jobs` table owned by `@gobing-ai/ts-db` (`QueueJobDao`, backing
 * `@gobing-ai/ts-infra` `DBJobQueue`/`DBQueueConsumer`). ts-db ships the Drizzle table +
 * embedded migrations but no SQL constant, so the DDL is mirrored here and kept
 * byte-compatible with ts-db's embedded migrations `0000_init` + `0001` (ready index) +
 * `0002` (`expires_at`) + `0005` (A21 execution-deadline/lease columns). Column types and
 * the `(status, next_retry_at, created_at)` ready-lookup index must match the package or
 * the DAO's claim query breaks.
 */
export const QUEUE_JOBS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS queue_jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    next_retry_at INTEGER,
    last_error TEXT,
    processing_at INTEGER,
    expires_at INTEGER,
    timeout_ms INTEGER,
    timeout_unlimited INTEGER NOT NULL DEFAULT 0,
    attempt_token TEXT,
    lease_expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS queue_jobs_ready_idx ON queue_jobs (status, next_retry_at, created_at);

-- At most one ACTIVE job per coalesced type (task 0716): a partial unique index
-- scoped to history.refresh + status IN ('pending','processing') makes the
-- coalescing lookup-then-insert atomic under cross-process concurrency — and
-- blocks a duplicate enqueue while an older job is mid-flight (processing).
-- Scoped to ONE type on purpose: the queue also holds task-action/feature-action
-- jobs that legitimately have multiple active rows concurrently, so a global
-- (type, status) unique index would break them.
CREATE UNIQUE INDEX IF NOT EXISTS queue_jobs_history_refresh_active_unique ON queue_jobs (type) WHERE type = 'history.refresh' AND status IN ('pending', 'processing');

-- At most one ACTIVE configured-scheduler job per job NAME (task 0863): the tick
-- reads findActiveSchedulerCustomJob and then inserts, which is not atomic across
-- spur self serve daemons sharing one project DB — every daemon's cron occurrence used
-- to insert its own row (3-14 per tick on 2026-09-14/15). The name lives inside the
-- JSON payload, so this is an expression index — scoped to scheduler.custom +
-- active rows exactly like the 0716 history.refresh index, so terminal rows and
-- other job types (task-action, feature-action, history.refresh) stay unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS queue_jobs_scheduler_custom_active_unique ON queue_jobs (json_extract(payload, '$.name')) WHERE type = 'scheduler.custom' AND status IN ('pending', 'processing');
`;

/**
 * DDL for the `system_events` table — a capped append-only ledger of planning
 * and system events persisted by the server EventBus tap (task 0189 wave A /
 * 0198). Indexed on `occurred_at` (history query newest-first + since-filter),
 * `event_name` (per-stream board tabs), `run_id`, and the
 * `(entity_kind, entity_id)` pair (task 0369 indexed correlation columns).
 * Kept byte-compatible with `drizzle/0006_spur_cli_system_events.sql` for the
 * five original columns; the correlation columns ship only in the embedded
 * schema and migration `0008` (the historical drizzle file is inert).
 */
export const SYSTEM_EVENTS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS system_events (
    id TEXT PRIMARY KEY,
    event_name TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    actor TEXT,
    payload_json TEXT,
    run_id TEXT,
    entity_kind TEXT,
    entity_id TEXT,
    sequence INTEGER
);

CREATE INDEX IF NOT EXISTS idx_system_events_occurred_at ON system_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_system_events_event_name ON system_events (event_name);
CREATE INDEX IF NOT EXISTS idx_system_events_name_occurred ON system_events (event_name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_system_events_run_id ON system_events (run_id);
CREATE INDEX IF NOT EXISTS idx_system_events_entity ON system_events (entity_kind, entity_id);
CREATE INDEX IF NOT EXISTS idx_system_events_sequence ON system_events (sequence);
`;

/**
 * DDL for the `coordination_runs` table (ADR-057 wave 1 / feature G4). Stores
 * occupant pins + path-only artifact refs so a sibling agent can address a run
 * by runId. Never stdout/stderr bodies (design §4). `run_id` is the primary
 * key (one row per invoke); `generation` is monotonic per specId.
 *
 * 0833 receipt columns: `message_ids_json` (originating inbox message ids — a
 * JSON array because one drain can claim up to 100 messages into one
 * invocation, mirroring `artifact_refs_json`), `task_id` (the `--task` flag
 * when the run came from task work), and `outcome` (closed vocabulary
 * 'run-exit-only' | 'errored' | 'verified'; the exit sink never writes
 * 'verified' — only the workflow verification path may).
 */
export const COORDINATION_RUNS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS coordination_runs (
    spec_id TEXT NOT NULL,
    agent_kind TEXT NOT NULL,
    process_id TEXT,
    run_id TEXT PRIMARY KEY,
    generation INTEGER NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    artifact_refs_json TEXT NOT NULL DEFAULT '[]',
    message_ids_json TEXT NOT NULL DEFAULT '[]',
    task_id TEXT,
    outcome TEXT NOT NULL DEFAULT 'run-exit-only',
    parent_run_id TEXT,
    remote_task_id TEXT,
    remote_context_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_coordination_runs_spec ON coordination_runs (spec_id, generation DESC);
CREATE INDEX IF NOT EXISTS idx_coordination_runs_task ON coordination_runs (task_id);
CREATE INDEX IF NOT EXISTS idx_coordination_runs_parent ON coordination_runs (parent_run_id);
`;

/**
 * Add the 0833 completion-receipt columns to legacy `coordination_runs` tables
 * created before this migration (ADR-057 wave 1 DDL had none of them). The exit
 * sink in `AgentService.executeRun` writes the receipt on every invocation, and
 * `CREATE TABLE IF NOT EXISTS` never adds columns to an existing table, so
 * without this step every pre-0833 database's first run exit failed with
 * `SQLiteError: table coordination_runs has no column named message_ids_json`.
 * Narrow ALTERs, byte-compatible with `COORDINATION_RUNS_SCHEMA_SQL` above and
 * mirrored in `drizzle/0044_spur_cli_coordination_runs_receipt_columns.sql`
 * (the 0041 queue-jobs precedent). The columns ship together, so
 * `message_ids_json` is the representative guard column for
 * `addColumnIfMissing`.
 */
export const COORDINATION_RUNS_RECEIPT_COLUMNS_SCHEMA_SQL = `
ALTER TABLE coordination_runs ADD COLUMN message_ids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE coordination_runs ADD COLUMN task_id TEXT;
ALTER TABLE coordination_runs ADD COLUMN outcome TEXT NOT NULL DEFAULT 'run-exit-only';
CREATE INDEX IF NOT EXISTS idx_coordination_runs_task ON coordination_runs (task_id);
`;

/**
 * Add the ADR-132 lineage edge to legacy `coordination_runs` tables (1076 R3). The exit sink
 * writes `parent_run_id` on every invocation whose parent is known, and `CREATE TABLE IF NOT
 * EXISTS` never adds columns to an existing table — the 0044 precedent. Mirrored in
 * `drizzle/0051_spur_cli_coordination_runs_parent.sql`; byte-compatible with the
 * `CREATE TABLE` above.
 */
export const COORDINATION_RUNS_PARENT_SCHEMA_SQL = `
ALTER TABLE coordination_runs ADD COLUMN parent_run_id TEXT;
CREATE INDEX IF NOT EXISTS idx_coordination_runs_parent ON coordination_runs (parent_run_id);
`;

/** A2A remote task id (1334 R4), stored before the first remote task poll. */
export const COORDINATION_RUNS_A2A_REMOTE_TASK_SCHEMA_SQL = `
ALTER TABLE coordination_runs ADD COLUMN remote_task_id TEXT;
`;

/** A2A remote context id, kept beside the task id on the same coordination run. */
export const COORDINATION_RUNS_A2A_REMOTE_CONTEXT_SCHEMA_SQL = `
ALTER TABLE coordination_runs ADD COLUMN remote_context_id TEXT;
`;

/**
 * The model a backend actually served, per decision row (feature D96112 R1, task 1467). Nullable and
 * additive: a pre-0057 row, a maker that reports no model, a fallback and a rejection all read NULL.
 * Since ts-libs 0.9.0 laya-local reports a model too, so the SQL mirror's "non-typesafe" wording is
 * stale; the applied migration file stays unchanged. Mirror: `drizzle/0057_spur_cli_decision_logs_served_model.sql`.
 */
export const DECISION_LOGS_SERVED_MODEL_SCHEMA_SQL = `
ALTER TABLE decision_logs ADD COLUMN served_model TEXT;
`;

/**
 * DDL for the `decision_logs` table (task 1100): one row per decision invocation, keyed by the
 * `decision.start` invocationId. Rows carry the served result (`outcome`/`value`/`fallback_value`/
 * `source`/`reason`/`confidence`), the caller context (`caller`, run correlation, maker and catalog
 * provenance), the (redacted, bounded) input for `decisions.log = 'full'`, the always-stored input
 * keys and evidence digest, and the caller-observed phase timings. Written by the decision log sink
 * (`packages/app/src/decision/decision-log.ts`) after the lifecycle's `end`/`rejected` event, so a
 * row always matches an emitted event sequence and never changes decision semantics on write
 * failure. Mirrored in `drizzle/0052_spur_cli_decision_logs.sql`.
 */
export const DECISION_LOGS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS decision_logs (
    id TEXT PRIMARY KEY,
    decision_id TEXT NOT NULL,
    decision_type TEXT,
    caller TEXT NOT NULL,
    run_id TEXT,
    workflow_name TEXT,
    node_id TEXT,
    wbs TEXT,
    maker_name TEXT,
    maker_source TEXT,
    catalog_layer TEXT,
    catalog_source TEXT,
    min_confidence REAL,
    question TEXT,
    input_json TEXT,
    input_keys_json TEXT NOT NULL DEFAULT '[]',
    evidence_digest TEXT,
    outcome TEXT NOT NULL,
    value TEXT,
    fallback_value TEXT,
    source TEXT,
    reason TEXT,
    confidence REAL,
    error TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    phases_json TEXT NOT NULL DEFAULT '[]',
    schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_decision_logs_started_at ON decision_logs (started_at);
CREATE INDEX IF NOT EXISTS idx_decision_logs_decision_started ON decision_logs (decision_id, started_at);
CREATE INDEX IF NOT EXISTS idx_decision_logs_maker_started ON decision_logs (maker_name, started_at);
CREATE INDEX IF NOT EXISTS idx_decision_logs_run ON decision_logs (run_id);
`;

/**
 * DDL for the `history_run_session` table (feature E6 / task 0557): the
 * run→session mapping captured at the agent invoke boundary. One row per
 * agent invocation that resolves a session — the run id to the importer
 * source + session id the run produced, how the mapping was derived
 * (`mechanism`: `observed` / `supplied`) and how confident it is
 * (`exactness`: `exact` / `unresolved`). Ambiguous (R3) and unresolved (R5)
 * resolutions write a row with a NULL `session_id` — never an exact row with
 * a guessed id, because task 0559 trusts exactness. Populated by the run
 * path (AgentService observer); task 0624 also lets import promote unresolved
 * rows from a run-owned session directory. Consumers are tasks 0558
 * (retroactive correlation) and 0559 (cost attribution).
 */
export const HISTORY_RUN_SESSION_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS history_run_session (
    run_id TEXT NOT NULL,
    source TEXT NOT NULL,
    session_id TEXT,
    exactness TEXT NOT NULL,
    mechanism TEXT NOT NULL,
    resolved_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_history_run_session_run ON history_run_session (run_id);
CREATE INDEX IF NOT EXISTS idx_history_run_session_source_session ON history_run_session (source, session_id);
`;

/**
 * DDL for the `history_task_session` table (task 0722, feature E6): the direct
 * many-to-many task↔session authority recovered during history import. One row per
 * evidence-backed `(wbs, source, session_id)` triple — a session that operated on
 * several tasks gets one row each. Rows are attribution metadata only: the bounded
 * evidence locator (kind + file basename#line) is stored, never transcript content.
 * Import writes `exactness='estimated'` (`mechanism='slash-command' | 'spur-cli'`)
 * because even deterministic syntax is retrospective evidence; the write path
 * enforces idempotency via the primary key and never downgrades an `exact` row.
 * Indexed on `(source, session_id)` for the selector and session-side lookups; WBS
 * lookup uses the primary-key prefix.
 */
export const HISTORY_TASK_SESSION_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS history_task_session (
    wbs TEXT NOT NULL,
    source TEXT NOT NULL,
    session_id TEXT NOT NULL,
    exactness TEXT NOT NULL,
    mechanism TEXT NOT NULL,
    evidence_kind TEXT NOT NULL,
    evidence_ref TEXT,
    resolved_at TEXT NOT NULL,
    PRIMARY KEY (wbs, source, session_id)
);

CREATE INDEX IF NOT EXISTS idx_history_task_session_source_session ON history_task_session (source, session_id);
CREATE INDEX IF NOT EXISTS idx_history_task_session_session_id ON history_task_session (session_id);
`;

/**
 * DDL for the `agent_executor_updates` latest-observation delivery record (feature B5 /
 * task 0799, ADR-111). One row per `(project_id, executor_name)` in the project SQLite
 * database — independent of the prunable `system_events` ledger, which stays audit
 * history. Timestamps are UTC ISO-8601 ms so lexical comparison is chronological;
 * `disabled` is constrained to 0/1. The 0890 owner/provenance columns (`owner`,
 * `layer`, `skipped_reason`) extend the foundation; pre-existing databases get them
 * via the guarded `0048` ALTERs (0044 precedent). drizzle/0040 mirrors the original
 * CREATE; drizzle/0048 mirrors the ALTER step.
 */
export const AGENT_EXECUTOR_UPDATES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS agent_executor_updates (
    project_id TEXT NOT NULL,
    executor_name TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    agent TEXT,
    model TEXT,
    disabled INTEGER NOT NULL CHECK (disabled IN (0, 1)),
    owner TEXT,
    layer TEXT,
    skipped_reason TEXT,
    applied_observation_id TEXT,
    applied_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    retry_after TEXT,
    last_error TEXT,
    PRIMARY KEY (project_id, executor_name)
);
`;

/**
 * B6 0890 (R3): ownership/provenance columns on `agent_executor_updates`.
 * `owner` records who wrote the observation (`quota`/`probe`; legacy NULL rows
 * backfill to `quota` — B5 only recorded quota events), `layer` the config
 * layer the drain applies to (`project`), and `skipped_reason` the classified
 * no-op cause (operator ownership) — deliberately not `last_error`, which
 * stays failure-only. addColumnIfMissing guards with `owner`, so the ALTERs
 * and the backfill UPDATE run together exactly once. Kept byte-compatible
 * with `drizzle/0048_spur_cli_agent_executor_updates_owner_columns.sql`.
 */
export const AGENT_EXECUTOR_UPDATES_OWNER_COLUMNS_SCHEMA_SQL = `
ALTER TABLE agent_executor_updates ADD COLUMN owner TEXT;
ALTER TABLE agent_executor_updates ADD COLUMN layer TEXT;
ALTER TABLE agent_executor_updates ADD COLUMN skipped_reason TEXT;
UPDATE agent_executor_updates SET owner = 'quota', layer = 'project' WHERE owner IS NULL;
`;

/**
 * DDL for the `runs` terminal-reason column (0937 R1): every closed run row carries a
 * nullable `terminal_reason` — the closed enum from packages/app terminal-reason.ts.
 * The engine's own schema (ts-dual-workflow-engine 0.5.6 `schema-sql.ts`) creates the
 * column for new databases; this migration covers databases created before that.
 * addColumnIfMissing guards with `terminal_reason`. Kept byte-compatible with
 * `drizzle/0049_spur_cli_runs_terminal_reason.sql`.
 */
export const CLI_RUNS_TERMINAL_REASON_SCHEMA_SQL = `
ALTER TABLE runs ADD COLUMN terminal_reason TEXT;
`;

/**
 * DDL for the `project_claims` table (0836, feature G62): one mutable holder per
 * `(project_path, slot)` — the runtime claim boundary that makes orchestrator
 * ownership exclusive across processes (R3). NOT append-per-run history (that is
 * `coordination_runs`) and NOT the ts-db-owned `queue_jobs` (its
 * `attempt_token`/`lease_expires_at` is the *pattern* copied here: fencing token
 * plus expiry). The composite primary key IS the exclusivity mechanism: a single
 * `INSERT … ON CONFLICT(project_path, slot) DO UPDATE … WHERE` statement decides
 * claim/refuse with no read-then-write race. `owner_epoch` and `strategy_version`
 * are declared here but only written from 0837/0838 on — declared once so those
 * tasks need no `ALTER` on this table.
 *
 * SPEC-DRIFT CORRECTION (G61 0833 precedent): the frozen task spec names migration
 * id `0044_spur_cli_project_claims`, but 0043 (0832 inbox mirror) and 0044 (0833
 * coordination_runs receipt columns) are both registered — the id is `0045_…`.
 * Kept byte-compatible with `drizzle/0045_spur_cli_project_claims.sql` (the
 * regenerate-on-release mirror).
 */
export const PROJECT_CLAIMS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS project_claims (
    project_path     TEXT    NOT NULL,
    slot             TEXT    NOT NULL,         -- 'orchestrator' (0836) | 'write' (0837)
    holder_id        TEXT    NOT NULL,         -- spec id, verbatim
    owner_epoch      INTEGER NOT NULL DEFAULT 1,
    strategy_version INTEGER,                  -- written by 0838 (NULL until then)
    claimed_at       INTEGER NOT NULL,
    heartbeat_at     INTEGER NOT NULL,
    expires_at       INTEGER NOT NULL,
    PRIMARY KEY (project_path, slot)
);
`;

/**
 * DDL for the `project_strategy` table (0838, feature G62): ONE row per project
 * holding the persisted dispatch strategy — runtime state that must outlive
 * every claim (claims expire; the strategy survives with nobody holding
 * anything), which is why it is neither `fleet.json` (operator-authored; a
 * runtime writer would fight the operator's editor) nor `project_claims`
 * (per-slot, expiring). `strategy_version` increments on EVERY
 * `ProjectStrategyDao.set` — including a no-op re-set of the same name — so
 * 0837's `stale-strategy` fence stays monotonic and never depends on the value
 * having changed.
 *
 * SPEC-DRIFT CORRECTION (0833/0836 precedent): the frozen task spec names
 * migration id `0045_spur_cli_project_strategy`, but 0045 is taken by 0836's
 * `project_claims` — the id is `0046_…`. Kept byte-compatible with
 * `drizzle/0046_spur_cli_project_strategy.sql` (the regenerate-on-release
 * mirror).
 */
export const PROJECT_STRATEGY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS project_strategy (
    project_path     TEXT    PRIMARY KEY,
    strategy         TEXT    NOT NULL,
    strategy_version INTEGER NOT NULL DEFAULT 1,
    updated_at       INTEGER NOT NULL
);
`;

/** SQL that creates the Spur CLI-owned domain tables plus package-owned tables. */

export const CLI_SCHEMA_SQL = `
${AGENT_EXECUTOR_UPDATES_SCHEMA_SQL}

${DOMAIN_SCHEMA_SQL}

${PLANNING_SCHEMA_SQL}

${HISTORY_IMPORT_SCHEMA_SQL}

${WORKFLOW_ENGINE_SCHEMA_SQL}

${RULE_ENGINE_SCHEMA_SQL}

${INBOX_MESSAGES_SCHEMA_SQL}

${QUEUE_JOBS_SCHEMA_SQL}

${SYSTEM_EVENTS_SCHEMA_SQL}

${COORDINATION_RUNS_SCHEMA_SQL}

${PROJECT_CLAIMS_SCHEMA_SQL}

${PROJECT_STRATEGY_SCHEMA_SQL}

${HISTORY_RUN_SESSION_SCHEMA_SQL}

${HISTORY_TASK_SESSION_SCHEMA_SQL}
`;

/**
 * Add a `pid` column to the engine-owned `runs` table so `spur workflow cancel
 * <run-id>` can SIGTERM the in-flight subprocess of an async run (task 0140).
 *
 * The `runs` table is created by `WORKFLOW_ENGINE_SCHEMA_SQL`
 * (`@gobing-ai/ts-dual-workflow-engine`), which Spur cannot edit, so the column
 * is added as a Spur-side incremental migration. SQLite has no
 * `ADD COLUMN IF NOT EXISTS`; this is safe because the applier journals each
 * migration by id and runs it exactly once per database (`applyCliMigrations`,
 * `existing != null → continue`). Requires `runs` to already exist — guaranteed
 * for any real DB, since `0000` provisions the engine schema that creates it.
 * Collision risk: if the engine package ever ships its own `runs.pid` column,
 * this ALTER fails on fresh DBs — flagged for review at that point.
 */
export const RUN_PID_COLUMN_SCHEMA_SQL = `
ALTER TABLE runs ADD COLUMN pid INTEGER;
`;

/**
 * Add the `external_key` column to legacy `runs` tables created before
 * `packages/domain` owned workflow-run lookup by external entity key.
 *
 * New databases already get this column from `DOMAIN_SCHEMA_SQL`/`runsTable`,
 * so this migration uses `addColumnIfMissing` to journal itself without
 * executing the ALTER when the column is already present. Old databases missing
 * the column still receive the same narrow SQLite ALTER used by the run-pid
 * precedent.
 */
export const RUNS_EXTERNAL_KEY_COLUMN_SCHEMA_SQL = `
ALTER TABLE runs ADD COLUMN external_key TEXT;
`;

/**
 * Add the indexed correlation columns (`run_id`, `entity_kind`, `entity_id`,
 * `sequence`) to legacy `system_events` tables created before task 0369.
 *
 * Fresh databases already get these columns (and their indexes) from
 * `SYSTEM_EVENTS_SCHEMA_SQL` in the `0000` foundation, so this migration uses
 * `addColumnIfMissing` to journal itself without executing the ALTERs when the
 * columns are already present — the `runs.external_key` precedent. `sequence`
 * is the representative guard column: the four columns are only ever added
 * together, so its absence identifies a pre-0369 table.
 *
 * No payload rewrite or backfill (R5): pre-migration rows keep their existing
 * `payload_json` and read back with nulls in every correlation column.
 */
export const SYSTEM_EVENTS_CORRELATION_COLUMNS_SCHEMA_SQL = `
ALTER TABLE system_events ADD COLUMN run_id TEXT;
ALTER TABLE system_events ADD COLUMN entity_kind TEXT;
ALTER TABLE system_events ADD COLUMN entity_id TEXT;
ALTER TABLE system_events ADD COLUMN sequence INTEGER;

CREATE INDEX IF NOT EXISTS idx_system_events_run_id ON system_events (run_id);
CREATE INDEX IF NOT EXISTS idx_system_events_entity ON system_events (entity_kind, entity_id);
`;

/**
 * Add the `(provenance, run_id)` index to the forensic `history_message` table so
 * the `--run` / `--task` analyze selectors resolve against an index rather than a
 * scan (task 0474, R3).
 *
 * `history_message` is created by `HISTORY_IMPORT_SCHEMA_SQL`
 * (`@gobing-ai/ts-llm-jsonl-importer`), which Spur cannot edit, so the index lands
 * Spur-side as an incremental migration — the same reasoning that produced
 * `0005_spur_cli_run_pid`. `CREATE INDEX IF NOT EXISTS` makes it idempotent if the
 * importer later ships the index itself.
 */
export const HISTORY_MESSAGE_RUN_INDEX_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_provenance_run ON history_message (provenance, run_id);
`;

/**
 * Index the `system_events.sequence` ledger cursor (task 0531). The follow
 * helper keysets `sequence > ?` every poll and the DAO's auto-assign reads
 * `MAX(sequence)` per insert — both want an index, not a table scan. Fresh
 * databases get the index from `SYSTEM_EVENTS_SCHEMA_SQL` (0000); this
 * migration covers ledgers created before it (idempotent, `0009` precedent).
 */
export const SYSTEM_EVENTS_SEQUENCE_INDEX_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_system_events_sequence ON system_events (sequence);
`;

/**
 * Composite `(event_name, occurred_at)` index for the routing aggregate (task
 * 0546 R2). `routingSummary` filters by `event_name` over a `since`/`until`
 * window; the single-column indexes let SQLite pick either the family filter
 * (then window-prune) or the window walk (then family-prune) — measured on
 * bun:sqlite 3.51 the optimizer chose the `occurred_at` window walk, which
 * traverses every event family (heartbeats included) before the residual
 * `event_name` filter. The composite drives the access path from the family,
 * bounding scan width to attribution rows. Fresh databases get the index from
 * `SYSTEM_EVENTS_SCHEMA_SQL`; this migration covers ledgers created before it
 * (idempotent, `0011` precedent).
 */
export const SYSTEM_EVENTS_NAME_OCCURRED_INDEX_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_system_events_name_occurred ON system_events (event_name, occurred_at);
`;

/**
 * Add the `args_raw` column to the forensic `history_tool_call` table (task 0553,
 * feature E5). Stores the full JSON arguments for allowlisted planning tools
 * (TodoWrite, todo_write, update_plan, etc.); other tools keep only
 * `args_digest`. Idempotent via `addColumnIfMissing`.
 */
export const HISTORY_TOOL_CALL_ARGS_RAW_SCHEMA_SQL = `
ALTER TABLE history_tool_call ADD COLUMN args_raw TEXT;
`;

/**
 * Add the `call_id` column to the forensic `history_tool_call` table (task 0564
 * R1). Stores the tool's own call id so the importer's streaming loop can join a
 * toolResult's `toolCallId` to its row and attach the measured duration.
 * Idempotent via `addColumnIfMissing` — the `0012` args_raw precedent.
 */
export const HISTORY_TOOL_CALL_CALL_ID_SCHEMA_SQL = `
ALTER TABLE history_tool_call ADD COLUMN call_id TEXT;
`;

// Completion-only calls carry no known start time. Backfill calls with neither bound.
const HISTORY_TOOL_CALL_STARTED_AT_BACKFILL_SQL = `
UPDATE history_tool_call
   SET started_at = (SELECT m.ts FROM history_message m WHERE m.record_hash = history_tool_call.message_hash)
 WHERE started_at IS NULL AND completed_at IS NULL
   AND EXISTS (SELECT 1 FROM history_message m WHERE m.record_hash = history_tool_call.message_hash AND m.ts IS NOT NULL);
`;

/**
 * Add the `request_id` column to the forensic `history_message` table (task 0624
 * R1). Stores the API request id (`req_…`) that produced the message so the
 * rollup can fold streaming duplicate lines — the final JSONL line for one
 * request carries its complete cumulative usage. Idempotent via
 * `addColumnIfMissing` — the `0015` call_id precedent.
 */
export const HISTORY_MESSAGE_REQUEST_ID_SCHEMA_SQL = `
ALTER TABLE history_message ADD COLUMN request_id TEXT;
`;

/** Index the identified-response subset used by the message rollup (task 0624 R1 re-audit). */
export const HISTORY_MESSAGE_REQUEST_ID_INDEX_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_request_id
    ON history_message (request_id)
    WHERE request_id IS NOT NULL;
`;

/**
 * Drop the ten vestigial `history_etl_<source>` raw-payload tables (task 0624
 * R3). They were created unconditionally by the importer's
 * `ensureTargetTables` but never written — the E1 keystone ruling (2026-08-07)
 * fixed forensic granularity at `history_message` + `history_tool_call`, and
 * every mapper emits only those two targets. Zero rows across all ten in
 * `.spur/spur.db`. The importer now creates generic targets lazily; this
 * migration removes tables left by older eager schema application.
 */
/**
 * Partial index for the History Board rollup `effective_model` fallback subquery
 * (`SELECT model FROM history_message WHERE source = ? AND session_id = ? AND model
 * IS NOT NULL AND model != '' AND model != 'unknown' LIMIT 1`, duplicated across the
 * message/tool/skill bucket derivations). Without it the subquery walks the session's
 * `(source, session_id, seq)` slice row by row until the first well-formed model; on the
 * real corpus the NULL-ts sentinel rows map to sessions of up to 574k rows, so one
 * sentinel-bucket rebuild spent minutes in that scan and the incremental refresh never
 * finished inside the worker timeout. The partial index hands `LIMIT 1` the first
 * qualifying row directly (O(log n)); measured full per-bucket batch: >300s -> <1s.
 */
export const HISTORY_MESSAGE_MODEL_FALLBACK_INDEX_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_session_model
    ON history_message (source, session_id)
    WHERE model IS NOT NULL AND model != '' AND model != 'unknown';
`;

export const HISTORY_ETL_TABLES_DROP_SCHEMA_SQL = `
DROP TABLE IF EXISTS history_etl_pi;
DROP TABLE IF EXISTS history_etl_claude;
DROP TABLE IF EXISTS history_etl_codex;
DROP TABLE IF EXISTS history_etl_gemini;
DROP TABLE IF EXISTS history_etl_opencode;
DROP TABLE IF EXISTS history_etl_antigravity;
DROP TABLE IF EXISTS history_etl_openclaw;
DROP TABLE IF EXISTS history_etl_omp;
DROP TABLE IF EXISTS history_etl_agy;
DROP TABLE IF EXISTS history_etl_grok;
`;

/**
 * E9 feature indexes for the History data plane (task 0631, feature E9). The
 * importer schema already provides (source, session_id, seq), (ts), and
 * message_hash paths; these cover the remaining selector/order paths:
 * source/ts and model/ts message reads, session-id-leading tool-call reads,
 * bucket-leading rollup scans, and the source-filtered session-stats
 * `ORDER BY started_at` access path.
 */
export const HISTORY_PERFORMANCE_INDEXES_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_source_ts
    ON history_message (source, ts);
CREATE INDEX IF NOT EXISTS idx_history_message_model_ts
    ON history_message (model, ts);
CREATE INDEX IF NOT EXISTS idx_history_tool_call_session_id_seq
    ON history_tool_call (session_id, seq);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_bucket_model
    ON history_board_message_5m (bucket_start, model);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_bucket_skill
    ON history_board_tool_5m (bucket_start, skill_name);
CREATE INDEX IF NOT EXISTS idx_history_board_session_source_started
    ON history_board_session_stats (source, started_at DESC);
`;

/**
 * Index the two measured History Board raw-read paths (task 0628 R3). On the
 * 1.70M-message corpus, Timeline took 61.42ms without a session-id-leading
 * index and ranked-step reads took 205–212ms without order-compatible indexes.
 */
export const HISTORY_BOARD_QUERY_INDEXES_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_session_id_seq
    ON history_message (session_id, seq);
CREATE INDEX IF NOT EXISTS idx_history_message_duration_rank
    ON history_message (duration_ms DESC)
    WHERE role = 'assistant' AND duration_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_history_message_token_rank
    ON history_message ((COALESCE(input_tokens, 0) + COALESCE(cache_read_tokens, 0)) DESC)
    WHERE role = 'assistant';
CREATE INDEX IF NOT EXISTS idx_history_message_input_rank
    ON history_message (input_tokens DESC)
    WHERE role = 'assistant';
`;

/**
 * Materialized History Board read models (task 0629 R2). The real-corpus gate
 * measured Summary 27.02s, Sessions 2.65s, Insights 12.48s, and Sources 5.45s;
 * these tables move only those aggregate paths off the 1.70M raw-message scan.
 */
export const HISTORY_BOARD_ROLLUPS_SCHEMA_SQL = `
-- Freshness gate shared by Summary (27.02s), Sessions (2.65s), Insights (12.48s), and Sources (5.45s).
CREATE TABLE IF NOT EXISTS history_board_rollup_meta (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    history_version TEXT NOT NULL,
    refreshed_at    TEXT NOT NULL
);

-- Summary (27.02s): bounded daily token series and breakdowns.
CREATE TABLE IF NOT EXISTS history_daily_stats (
    source                TEXT NOT NULL,
    model                 TEXT NOT NULL,
    day                   TEXT NOT NULL,
    fresh_input_tokens     INTEGER NOT NULL,
    cache_read_tokens      INTEGER NOT NULL,
    output_tokens          INTEGER NOT NULL,
    messages               INTEGER NOT NULL,
    assistant_duration_ms  INTEGER NOT NULL,
    tool_calls             INTEGER NOT NULL,
    PRIMARY KEY (source, model, day)
);

-- Summary (27.02s): sub-day token series, also feeding the Sources (5.45s) refresh projection.
CREATE TABLE IF NOT EXISTS history_board_message_5m (
    bucket_start          TEXT NOT NULL,
    session_id            TEXT NOT NULL,
    source                TEXT NOT NULL,
    model                 TEXT NOT NULL,
    fresh_input_tokens    INTEGER NOT NULL,
    cache_read_tokens     INTEGER NOT NULL,
    output_tokens         INTEGER NOT NULL,
    messages              INTEGER NOT NULL,
    assistant_duration_ms INTEGER NOT NULL,
    assistant_duration_samples INTEGER NOT NULL,
    PRIMARY KEY (bucket_start, session_id, source, model)
);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_source
    ON history_board_message_5m (source, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_model
    ON history_board_message_5m (model, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_session
    ON history_board_message_5m (session_id, source);

-- Summary (27.02s): tool/skill series and call totals, also feeding Insights (12.48s) model reliability.
CREATE TABLE IF NOT EXISTS history_board_tool_5m (
    bucket_start       TEXT NOT NULL,
    session_id         TEXT NOT NULL,
    source             TEXT NOT NULL,
    model              TEXT NOT NULL,
    tool_name          TEXT NOT NULL,
    skill_name         TEXT NOT NULL DEFAULT '',
    fresh_input_tokens REAL NOT NULL,
    cache_read_tokens  REAL NOT NULL,
    output_tokens      REAL NOT NULL,
    calls              INTEGER NOT NULL,
    errors             INTEGER NOT NULL,
    duration_ms        INTEGER NOT NULL,
    PRIMARY KEY (bucket_start, session_id, source, model, tool_name, skill_name)
);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_source
    ON history_board_tool_5m (source, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_model
    ON history_board_tool_5m (model, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_tool
    ON history_board_tool_5m (tool_name, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_skill
    ON history_board_tool_5m (skill_name, bucket_start);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_session
    ON history_board_tool_5m (session_id, source);

-- Sessions (2.65s): paginated rows, also feeding Insights (12.48s) and Sources (5.45s).
CREATE TABLE IF NOT EXISTS history_board_session_stats (
    source                TEXT NOT NULL,
    session_id            TEXT NOT NULL,
    model                 TEXT NOT NULL,
    started_at            TEXT,
    ended_at              TEXT,
    messages              INTEGER NOT NULL,
    tool_calls            INTEGER NOT NULL,
    errors                INTEGER NOT NULL,
    fresh_input_tokens     INTEGER NOT NULL,
    cache_read_tokens      INTEGER NOT NULL,
    output_tokens          INTEGER NOT NULL,
    assistant_duration_ms  INTEGER NOT NULL,
    top_tool               TEXT,
    state                  TEXT NOT NULL,
    PRIMARY KEY (source, session_id)
);
CREATE INDEX IF NOT EXISTS idx_history_board_session_started
    ON history_board_session_stats (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_board_session_model
    ON history_board_session_stats (model, started_at DESC);

-- Insights (12.48s): bounded all-time model comparison axes.
CREATE TABLE IF NOT EXISTS history_board_model_stats (
    model                       TEXT PRIMARY KEY,
    assistant_duration_ms       INTEGER NOT NULL,
    assistant_duration_samples  INTEGER NOT NULL,
    fresh_input_tokens          INTEGER NOT NULL,
    cache_read_tokens           INTEGER NOT NULL,
    output_tokens               INTEGER NOT NULL,
    tool_calls                  INTEGER NOT NULL,
    errors                      INTEGER NOT NULL
);

-- Summary (27.02s): bounded all-time Top Tools and Skills Used aggregates.
CREATE TABLE IF NOT EXISTS history_board_tool_stats (
    tool_name           TEXT NOT NULL,
    skill_name          TEXT NOT NULL,
    calls               INTEGER NOT NULL,
    errors              INTEGER NOT NULL,
    fresh_input_tokens  INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
    output_tokens       INTEGER NOT NULL DEFAULT 0,
    duration_ms         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tool_name, skill_name)
);

-- Insights (12.48s): reused loop-analyzer findings.
CREATE TABLE IF NOT EXISTS history_board_loop_findings (
    source        TEXT NOT NULL,
    session_id    TEXT NOT NULL,
    model         TEXT NOT NULL,
    started_at    TEXT,
    tool_name     TEXT NOT NULL,
    args_digest   TEXT NOT NULL,
    repeats       INTEGER NOT NULL,
    first_seq     INTEGER NOT NULL,
    last_seq      INTEGER NOT NULL,
    PRIMARY KEY (source, session_id, tool_name, args_digest)
);

-- Insights (12.48s): bounded token, duration, and cache-waste rankings.
CREATE TABLE IF NOT EXISTS history_board_ranked_steps (
    kind              TEXT NOT NULL,
    rank              INTEGER NOT NULL,
    session_id        TEXT NOT NULL,
    source            TEXT NOT NULL,
    ts                TEXT,
    model             TEXT,
    input_tokens      INTEGER,
    cache_read_tokens INTEGER,
    output_tokens     INTEGER,
    duration_ms       INTEGER,
    PRIMARY KEY (kind, rank)
);
CREATE INDEX IF NOT EXISTS idx_history_board_ranked_steps_filter
    ON history_board_ranked_steps (kind, source, model, ts);

-- Sources (5.45s): all-time source cards and registry totals.
CREATE TABLE IF NOT EXISTS history_board_source_stats (
    source             TEXT PRIMARY KEY,
    files              INTEGER NOT NULL,
    messages           INTEGER NOT NULL,
    last_imported_at   TEXT,
    sessions           INTEGER NOT NULL DEFAULT 0,
    fresh_input_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
    output_tokens      INTEGER NOT NULL DEFAULT 0,
    tool_calls         INTEGER NOT NULL DEFAULT 0,
    first_date         TEXT,
    last_date          TEXT
);

-- Sources (5.45s): bounded 90-day heatmap reads.
CREATE TABLE IF NOT EXISTS history_board_source_daily (
    source             TEXT NOT NULL,
    day                TEXT NOT NULL,
    fresh_input_tokens INTEGER NOT NULL,
    cache_read_tokens  INTEGER NOT NULL,
    output_tokens      INTEGER NOT NULL,
    sessions           INTEGER NOT NULL,
    tool_calls         INTEGER NOT NULL,
    PRIMARY KEY (source, day)
);

CREATE INDEX IF NOT EXISTS idx_history_daily_stats_day
    ON history_daily_stats (day, source, model);
CREATE INDEX IF NOT EXISTS idx_history_daily_stats_model_day
    ON history_daily_stats (model, day);
CREATE INDEX IF NOT EXISTS idx_history_board_source_daily_day
    ON history_board_source_daily (day, source);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_bucket_source
    ON history_board_message_5m (bucket_start, source);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_bucket_tool
    ON history_board_tool_5m (bucket_start, tool_name);
CREATE INDEX IF NOT EXISTS idx_history_board_session_source_model_started
    ON history_board_session_stats (source, model, started_at DESC);
-- Summary (0737 R2): skill-load breakdown, backed by history_skill_call (never scanned at read time).
CREATE TABLE IF NOT EXISTS history_board_skill_5m (
    bucket_start    TEXT NOT NULL,
    source          TEXT NOT NULL,
    skill_name      TEXT NOT NULL,
    invocation_kind TEXT NOT NULL,
    calls           INTEGER NOT NULL,
    PRIMARY KEY (bucket_start, source, skill_name, invocation_kind)
);
CREATE INDEX IF NOT EXISTS idx_history_board_skill_5m_skill_bucket
    ON history_board_skill_5m (skill_name, bucket_start);

`;

/**
 * Rebuild the forensic `history_message` table so `ts` is nullable (task 0580
 * D4/R5). The importer used to coerce missing timestamps to the epoch-0
 * sentinel `1970-01-01T00:00:00.000Z` because the column was `NOT NULL`;
 * 0.4.38+ persists NULL instead. SQLite cannot `ALTER TABLE ... DROP NOT
 * NULL`, so this is the standard 12-step rebuild: create shadow, copy, drop,
 * rename, restore the `0009` provenance/run index (a dropped table takes its
 * indexes with it). Guarded by `tsNotNullSkip` — fresh databases already get
 * the nullable column from the importer DDL and journal without rebuilding.
 */
/**
 * Materialized skill-call rollup (task 0737 R2): the History Summary-tab skill-load
 * breakdown keyed on (bucket_start, source, skill_name, invocation_kind). Backed by
 * `history_skill_call` but rebuilt by `spur history analyze`, so Summary reads never scan
 * the detail table. Freshness rides the shared `history_board_rollup_meta` row.
 */
export const HISTORY_BOARD_SKILL_5M_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS history_board_skill_5m (
    bucket_start    TEXT NOT NULL,
    source          TEXT NOT NULL,
    skill_name      TEXT NOT NULL,
    invocation_kind TEXT NOT NULL,
    calls           INTEGER NOT NULL,
    PRIMARY KEY (bucket_start, source, skill_name, invocation_kind)
);
CREATE INDEX IF NOT EXISTS idx_history_board_skill_5m_skill_bucket
    ON history_board_skill_5m (skill_name, bucket_start);
`;
/**
 * Migration 0050 (E93 task 1029): extend the materialized skill rollup to the
 * classification grain. `capability_kind` / `evidence_kind` / `status` carry the class a
 * bucketed count belongs to, so reads count confirmed loads (legacy arrays) separately
 * from requests and surface unclassified/unknown-origin usage as its own dimension
 * (design history-capability-detection §8.3).
 *
 * The classification columns join the PRIMARY KEY — one bucket can hold confirmed-load
 * and request rows for the same (source, skill, invocation_kind) — so a column-add
 * cannot express it: standard shadow-table rebuild (0035 precedent). Existing rows copy
 * over with the '' unclassified sentinel; the rollup definition bump (v6 -> v7) then
 * forces a full rebuild on the next analyze, regenerating every row at the new grain
 * from `history_skill_call`. The INSERT names explicit '' literals (never the source
 * table's classification columns), so the statements also apply cleanly over the
 * fresh-DB shape where 0032 already created the extended grain.
 */
export const HISTORY_BOARD_SKILL_5M_CAPABILITY_GRAIN_SCHEMA_SQL = `
CREATE TABLE history_board_skill_5m_capability_grain (
    bucket_start    TEXT NOT NULL,
    source          TEXT NOT NULL,
    skill_name      TEXT NOT NULL,
    invocation_kind TEXT NOT NULL,
    capability_kind TEXT NOT NULL DEFAULT '',
    evidence_kind   TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT '',
    calls           INTEGER NOT NULL,
    PRIMARY KEY (bucket_start, source, skill_name, invocation_kind, capability_kind, evidence_kind, status)
);
INSERT INTO history_board_skill_5m_capability_grain
    (bucket_start, source, skill_name, invocation_kind, capability_kind, evidence_kind, status, calls)
SELECT bucket_start, source, skill_name, invocation_kind, '', '', '', calls
FROM history_board_skill_5m;
DROP TABLE history_board_skill_5m;
ALTER TABLE history_board_skill_5m_capability_grain RENAME TO history_board_skill_5m;
CREATE INDEX IF NOT EXISTS idx_history_board_skill_5m_skill_bucket
    ON history_board_skill_5m (skill_name, bucket_start);
`;

export const HISTORY_MESSAGE_TS_NULLABLE_SCHEMA_SQL = `
CREATE TABLE history_message_rebuild (
    record_hash        TEXT PRIMARY KEY,
    source             TEXT NOT NULL,
    source_file        TEXT NOT NULL,
    source_line        INTEGER NOT NULL,
    session_id         TEXT NOT NULL,
    seq                INTEGER NOT NULL,
    turn_index         INTEGER,
    role               TEXT NOT NULL,
    record_type        TEXT NOT NULL,
    disposition        TEXT NOT NULL,
    ts                 TEXT,
    duration_ms        INTEGER,
    model              TEXT,
    input_tokens       INTEGER,
    output_tokens      INTEGER,
    cache_read_tokens  INTEGER,
    cache_write_tokens INTEGER,
    cost_usd           REAL,
    content_text       TEXT,
    cwd                TEXT,
    provenance         TEXT NOT NULL,
    run_id             TEXT,
    task_wbs           TEXT,
    imported_at        TEXT NOT NULL
);
INSERT INTO history_message_rebuild SELECT
    record_hash, source, source_file, source_line, session_id, seq, turn_index, role,
    record_type, disposition,
    CASE WHEN ts = '1970-01-01T00:00:00.000Z' THEN NULL ELSE ts END,
    duration_ms, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    cost_usd, content_text, cwd, provenance, run_id, task_wbs, imported_at
FROM history_message;
DROP TABLE history_message;
ALTER TABLE history_message_rebuild RENAME TO history_message;
CREATE INDEX IF NOT EXISTS idx_history_message_provenance_run ON history_message (provenance, run_id);
`;

/**
 * Built-in migrations for compiled binaries and test use. `0000` provisions a
 * fresh database with the full current schema (inbox included); `0001` is the
 * incremental step that adds `inbox_messages` to databases created before team
 * mode; `0002` adds the rule-engine run history tables (`rule_runs`,
 * `rule_eval_runs`) to databases created before task 0040; `0003` adds the
 * planning event ledger (`planning_events`, `task_run_links`); `0004` adds the
 * `queue_jobs` table (`@gobing-ai/ts-infra` `DBJobQueue`/`DBQueueConsumer`, task 0074);
 * `0005` adds the `pid` column to `runs` for subprocess cancellation (task 0140);
 * `0006` adds the `system_events` ledger persisted by the server EventBus tap
 * (observabilities board v1, task 0189 wave A / 0198); `0007` backfills
 * `runs.external_key` for databases whose `runs` table predates that column;
 * `0008` backfills the indexed `system_events` correlation columns
 * (`run_id`, `entity_kind`, `entity_id`, `sequence`) for pre-0369 ledgers.
 * `0009` adds the `(provenance, run_id)` index to `history_message` for the
 * analyze `--run`/`--task` selectors (task 0474).
 * `0010` adds the `coordination_runs` occupant/artifact table (ADR-057 wave 1).
 * `0011` indexes `system_events.sequence` for the follow cursor and
 * auto-assign (task 0531).
 * `0012` adds the `args_raw` column to `history_tool_call` for forensic
 * retention of planning-tool arguments (task 0553, feature E5).
 * `0013` adds the `history_run_session` run→session mapping table (feature E6).
 * `0014` indexes `system_events (event_name, occurred_at)` for the routing
 * aggregate (task 0546).
 * `0015` adds the `call_id` column to `history_tool_call` so omp tool durations
 * survive import (task 0564 R1).
 * `0020` adds measured History Board raw-query indexes (task 0628 R3).
 * `0021` adds measured History Board aggregate read models (task 0629 R2).
 * `0022` adds E9 History data-plane performance indexes (task 0631).
 * `0028` adds the `history_task_session` direct task↔session attribution table (task 0722, feature E6).
 * `0040` adds the `agent_executor_updates` latest-observation quota delivery record (task 0799, ADR-111).
 * All are idempotent (`CREATE TABLE IF NOT EXISTS`), so applying them in sequence is
 * safe regardless of the database's age.
 */

/**
 * Migration 0047 (task 0863): make the configured-scheduler single-flight durable.
 * The tick's `findActiveSchedulerCustomJob` + insert sequence is check-then-act:
 * every `spur self serve` daemon sharing the project DB admits its own `scheduler.custom`
 * row on the same cron occurrence, so N daemons produce N rows and the losers fail
 * with "already running in this process" (402 such rows on 2026-09-08…15).
 *
 * Duplicate active rows from the pre-index era are retired first (the
 * deterministically OLDEST active row per job name survives; the rest become
 * terminal `failed` with an auditable `last_error`) so CREATE UNIQUE INDEX cannot
 * fail. Nothing is deleted, matching the 0027 retirement shape.
 */
export const SCHEDULER_CUSTOM_ACTIVE_UNIQUE_SCHEMA_SQL = `
UPDATE queue_jobs
SET status = 'failed',
    last_error = 'retired by migration 0047_spur_cli_scheduler_custom_active_unique: superseded duplicate active scheduler.custom job name',
    processing_at = NULL,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE type = 'scheduler.custom'
  AND status IN ('pending', 'processing')
  AND id NOT IN (
      SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
              PARTITION BY json_extract(payload, '$.name') ORDER BY created_at ASC, id ASC
          ) AS rank
          FROM queue_jobs
          WHERE type = 'scheduler.custom' AND status IN ('pending', 'processing')
      ) WHERE rank = 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS queue_jobs_scheduler_custom_active_unique ON queue_jobs (json_extract(payload, '$.name')) WHERE type = 'scheduler.custom' AND status IN ('pending', 'processing');
`;

/**
 * Migration 0027 (task 0716): retire duplicate active history.refresh rows, drop
 * the pending-only unique index, and create the active (pending/processing) one.
 * The survivor is the deterministically OLDEST active row (`created_at ASC, id ASC`);
 * every other active row becomes terminal `failed` with an audit message in
 * `last_error` — the same retirement shape the queue's own failure path uses, so
 * the consumer never retries a retired row.
 */
export const HISTORY_REFRESH_ACTIVE_UNIQUE_SCHEMA_SQL = `
UPDATE queue_jobs
SET status = 'failed',
    last_error = 'retired by migration 0027_spur_cli_history_refresh_active_unique: superseded duplicate active history refresh',
    processing_at = NULL,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE type = 'history.refresh'
  AND status IN ('pending', 'processing')
  AND id NOT IN (
      SELECT id FROM queue_jobs
      WHERE type = 'history.refresh' AND status IN ('pending', 'processing')
      ORDER BY created_at ASC, id ASC
      LIMIT 1
  );

DROP INDEX IF EXISTS queue_jobs_history_refresh_pending_unique;

CREATE UNIQUE INDEX IF NOT EXISTS queue_jobs_history_refresh_active_unique ON queue_jobs (type) WHERE type = 'history.refresh' AND status IN ('pending', 'processing');
`;

/**
 * Migration 0029: Composite indexes for history_tool_call and history_message
 * to accelerate raw fallback queries when filtering by tool_name, message_hash, or ts.
 */
export const HISTORY_TOOL_CALL_INDEXES_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_tool_call_msg_tool
    ON history_tool_call (message_hash, tool_name);
CREATE INDEX IF NOT EXISTS idx_history_tool_call_tool_msg
    ON history_tool_call (tool_name, message_hash);
CREATE INDEX IF NOT EXISTS idx_history_message_ts
    ON history_message (ts);
`;

/**
 * Migration 0030: Covering indexes for history board rollups, tool calls, and session attribution.
 * Eliminates table scans and skip-scans on date ranges, model/source filters, and tool queries.
 */
export const HISTORY_BOARD_COVERING_INDEXES_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_daily_stats_day
    ON history_daily_stats (day, source, model);
CREATE INDEX IF NOT EXISTS idx_history_daily_stats_model_day
    ON history_daily_stats (model, day);
CREATE INDEX IF NOT EXISTS idx_history_board_source_daily_day
    ON history_board_source_daily (day, source);
CREATE INDEX IF NOT EXISTS idx_history_board_message_5m_bucket_source
    ON history_board_message_5m (bucket_start, source);
CREATE INDEX IF NOT EXISTS idx_history_board_tool_5m_bucket_tool
    ON history_board_tool_5m (bucket_start, tool_name);
CREATE INDEX IF NOT EXISTS idx_history_board_session_source_model_started
    ON history_board_session_stats (source, model, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_tool_call_source_imported
    ON history_tool_call (source, imported_at);
CREATE INDEX IF NOT EXISTS idx_history_task_session_session_id
    ON history_task_session (session_id);
`;

/**
 * Migration 0031: Token and duration columns on history_board_tool_stats.
 */
export const HISTORY_BOARD_TOOL_STATS_COLUMNS_SCHEMA_SQL = `
ALTER TABLE history_board_tool_stats ADD COLUMN fresh_input_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_board_tool_stats ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_board_tool_stats ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_board_tool_stats ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
`;

/**
 * Migration 0034: Persist effective_tool_name and tool_name_alias on history_tool_call,
 * create history_tool_alias_map, supporting indexes, and backfill existing rows.
 */
export const HISTORY_TOOL_IDENTITY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS history_tool_alias_map (
    source TEXT NOT NULL,
    effective_tool_name TEXT NOT NULL,
    alias TEXT NOT NULL,
    PRIMARY KEY (source, effective_tool_name)
);

CREATE INDEX IF NOT EXISTS idx_history_tool_call_effective_tool_name
ON history_tool_call (effective_tool_name);

CREATE INDEX IF NOT EXISTS idx_history_tool_call_alias
ON history_tool_call (tool_name_alias);

UPDATE history_tool_call SET
    effective_tool_name = CASE
        WHEN tool_name IS NOT NULL AND TRIM(tool_name) != '' AND tool_name != 'unknown'
        THEN TRIM(tool_name)
        WHEN json_valid(args_raw) AND COALESCE(
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.tool') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.tool_name') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.toolName') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.name') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.command') AS TEXT)), '')
        ) IS NOT NULL
        THEN COALESCE(
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.tool') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.tool_name') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.toolName') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.name') AS TEXT)), ''),
            NULLIF(TRIM(CAST(json_extract(args_raw, '$.command') AS TEXT)), '')
        )
        WHEN call_id LIKE 'call_bash_%' THEN 'bash'
        WHEN call_id LIKE 'call_read_%' THEN 'read'
        WHEN call_id LIKE 'call_edit_%' THEN 'edit'
        WHEN call_id LIKE 'call_write_%' THEN 'write'
        WHEN call_id LIKE 'call_grep_%' THEN 'grep'
        WHEN call_id LIKE 'call_find_%' THEN 'find'
        WHEN call_id LIKE 'call_ls_%' THEN 'ls'
        ELSE 'unknown'
    END
WHERE effective_tool_name = 'unknown';

UPDATE history_tool_call SET
    tool_name_alias = effective_tool_name
WHERE tool_name_alias = 'unknown';
`;

/**
 * Migration 0035: Complete measure vector on existing rollup tables.
 * Adds cache_write_tokens, assistant_duration_samples, and renames allocated
 * token columns to _alloc names on history_board_tool_5m and history_board_tool_stats.
 */
export const HISTORY_MEASURE_VECTOR_SCHEMA_SQL = `
ALTER TABLE history_daily_stats ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_daily_stats ADD COLUMN assistant_duration_samples INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_message_5m ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_session_stats ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_board_session_stats ADD COLUMN assistant_duration_samples INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_model_stats ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_source_stats ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_source_daily ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;

ALTER TABLE history_board_tool_5m RENAME COLUMN fresh_input_tokens TO fresh_input_tokens_alloc;
ALTER TABLE history_board_tool_5m RENAME COLUMN cache_read_tokens TO cache_read_tokens_alloc;
ALTER TABLE history_board_tool_5m RENAME COLUMN output_tokens TO output_tokens_alloc;
ALTER TABLE history_board_tool_5m ADD COLUMN cache_write_tokens_alloc REAL NOT NULL DEFAULT 0;

DROP TABLE IF EXISTS history_board_tool_stats;
CREATE TABLE history_board_tool_stats (
    tool_name                 TEXT NOT NULL,
    skill_name                TEXT NOT NULL,
    calls                     INTEGER NOT NULL,
    errors                    INTEGER NOT NULL,
    fresh_input_tokens_alloc  REAL NOT NULL DEFAULT 0,
    cache_read_tokens_alloc   REAL NOT NULL DEFAULT 0,
    cache_write_tokens_alloc  REAL NOT NULL DEFAULT 0,
    output_tokens_alloc       REAL NOT NULL DEFAULT 0,
    duration_ms               INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tool_name, skill_name)
);
`;

/**
 * Migration 0036: Incremental rollup refresh watermark (task 0741).
 * Per-table refresh watermark over `imported_at`, the materialized bucket range,
 * and the index that makes the watermark predicate range-scan instead of
 * scanning the whole `history_message` table. All statements are idempotent
 * (`CREATE TABLE / INDEX IF NOT EXISTS`), so the migration applies cleanly on a
 * database that already has it.
 */
export const HISTORY_ROLLUP_WATERMARK_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS history_board_rollup_watermark (
    table_name            TEXT PRIMARY KEY,
    imported_at_watermark TEXT NOT NULL,
    definition_version    TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS history_board_rollup_bucket (
    table_name   TEXT NOT NULL,
    bucket_start TEXT NOT NULL,
    PRIMARY KEY (table_name, bucket_start)
);

CREATE INDEX IF NOT EXISTS idx_history_message_imported_at
    ON history_message (imported_at);
`;

// Migration 0037 is generated from its released .sql by `spur builder emit-migration-sql` (task 1312).
export { HISTORY_DIMENSION_MARTS_SCHEMA_SQL };

/**
 * Migration 0038: Retention compaction run-marker (task 0746).
 * A tiny KV table recording when the DB compaction last ran, so the daily pipeline can gate
 * compaction on a minimum interval without re-reading the file mtime. Idempotent.
 */
export const RETENTION_COMPACTION_META_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS spur_retention_meta (
    kind    TEXT NOT NULL,
    ran_at  INTEGER NOT NULL,
    PRIMARY KEY (kind)
);
`;

/**
 * Bounded rollup derivations candidate-set narrowing (task 0763, R4/R8).
 *
 * Adds the two columns the bounded derivation reads to scope its candidate set,
 * plus the index that bounds the per-source file scan:
 * - `idx_history_message_source_file` on `history_message (source, source_file)`
 *   lets the candidate query walk one source's files without a full table scan.
 * - `history_board_source_daily.raw_messages` and `.last_imported_at` back import
 *   coverage. They are deliberately RAW counts — no dedup, no turn watermark —
 *   because coverage must reflect what was imported, not what survived analysis
 *   filters; the derived (deduped) figures live in the existing token columns.
 *
 * `raw_messages` and `last_imported_at` are added together, so `raw_messages` is
 * the representative guard column for `addColumnIfMissing` (the
 * `system_events.sequence` precedent): fresh databases create neither column, so
 * the ALTERs run; a database that already applied 0039 skips the re-add. The
 * index is `CREATE INDEX IF NOT EXISTS` and is always safe to re-run.
 */
export const BOUNDED_ROLLUP_DERIVATIONS_SCHEMA_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_source_file
    ON history_message (source, source_file);

ALTER TABLE history_board_source_daily ADD COLUMN raw_messages INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_board_source_daily ADD COLUMN last_imported_at TEXT;
`;

/**
 * Drop the history indexes that measured as pure cost (R2, redundant-index audit on the
 * 11 GiB dogfood corpus: 3.11 GiB of indexes, 945 MiB of it never paying rent).
 *
 * - `idx_history_message_source_file` (699 MiB) — its only consumers were two "files per
 *   source" aggregates; `distinctSourceFileCounts` now reads `history_import_checkpoint` and
 *   `sourceSummary` keeps its windowed COUNT(DISTINCT) over whichever selector the caller
 *   supplied. Index upkeep on every insert was the real price.
 * - `idx_history_message_provenance_run` (70 MiB) — `history_message.run_id` is NULL in every
 *   row (run scoping joins `history_run_session`), so the pair could never filter; the
 *   provenance alignment now writes a CASE in one pass and no longer scans it either.
 * - `idx_history_message_session_model` (84 MiB) — DROPPED HERE BY MISTAKE and restored by
 *   0062: it looked like a prefix of `idx_history_message_session (source, session_id, seq)`,
 *   but the 5-minute rollup derivation's model fallback (`/model\`/'unknown'` rows take the
 *   session's first known model) is a `(source, session_id) ... LIMIT 1` seek that a prefix
 *   index answers only after reading rows until one carries a model. Without it the fallback
 *   is O(rows-in-session) per row and the refresh went from ~60s to over 600s.
 *
 * Deliberately NOT here: `idx_history_tool_call_message_hash` and
 * `idx_history_tool_call_tool_name`, strict prefixes of `idx_history_tool_call_msg_tool` and
 * `idx_history_tool_call_tool_msg`. The importer package owns that DDL and drops both itself
 * from 0.9.9 on, the next time `HISTORY_IMPORT_SCHEMA_SQL` is applied.
 *
 * `IF EXISTS` keeps it idempotent and harmless on a database that never had one (a fresh
 * database still runs the historical CREATEs first, then this drop — the journal orders it).
 */
export const DROP_REDUNDANT_HISTORY_INDEXES_SQL = `
DROP INDEX IF EXISTS idx_history_message_source_file;
DROP INDEX IF EXISTS idx_history_message_provenance_run;
DROP INDEX IF EXISTS idx_history_message_session_model;
`;

/**
 * Add the A21 execution-deadline/lease columns to legacy `queue_jobs` tables
 * created before ts-infra/ts-db 0.4.62 (ts-db embedded migration `0005`). The
 * package's enqueue/claim SQL writes these columns unconditionally, and
 * `CREATE TABLE IF NOT EXISTS` never adds columns to an existing table, so
 * every enqueue on a pre-0005 database failed with `SQLiteError: table
 * queue_jobs has no column named timeout_ms` — silencing the scheduler's
 * history-refresh ticks entirely. Narrow ALTERs, the `0005_run_pid` precedent.
 * The four columns ship together in ts-db 0005, so `timeout_ms` is the
 * representative guard column for `addColumnIfMissing`.
 */
export const QUEUE_JOBS_DEADLINE_LEASE_COLUMNS_SCHEMA_SQL = `
ALTER TABLE queue_jobs ADD COLUMN timeout_ms INTEGER;
ALTER TABLE queue_jobs ADD COLUMN timeout_unlimited INTEGER NOT NULL DEFAULT 0;
ALTER TABLE queue_jobs ADD COLUMN attempt_token TEXT;
ALTER TABLE queue_jobs ADD COLUMN lease_expires_at INTEGER;
`;

/**
 * DDL for the ts-db-owned `resource_leases` table (D95 R2, task 1484).
 *
 * `@gobing-ai/ts-db`'s `ResourceLeaseDao` owns every read and write; this is a BYTE-COMPATIBLE mirror
 * of the package's shipped `0015_resource_leases` migration (released 0.8.9), differing only by
 * `IF NOT EXISTS` so a database where ts-db created the table first converges. Keep the two in
 * lockstep: a column or index change upstream needs the same change here and in
 * `drizzle/0058_spur_cli_resource_leases.sql`.
 */
export const RESOURCE_LEASES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`resource_leases\` (
\t\`resource\` text NOT NULL,
\t\`holder\` text NOT NULL,
\t\`owner_ref\` text,
\t\`acquired_at\` integer NOT NULL,
\t\`renewed_at\` integer NOT NULL,
\t\`expires_at\` integer NOT NULL,
\tPRIMARY KEY(\`resource\`, \`holder\`)
);
CREATE INDEX IF NOT EXISTS \`resource_leases_liveness_idx\` ON \`resource_leases\` (\`resource\`,\`expires_at\`);
`;

/**
 * DDL for the RSI proposal queue + Self-Improvement Memory ledger (I622 R1/R5, task 1490).
 *
 * Byte-identical to `drizzle/0059_spur_cli_evolution_ledger.sql` (the folder-load path reads that
 * file); keep the two in lockstep. The DB enforces only the tier bound, the FK cascade and the
 * active-key dedupe index — `source`, `target_surface`, `status` and `outcome` vocabularies live in
 * TypeScript unions, because SQLite cannot alter a CHECK when I623 adds values.
 */
export const EVOLUTION_LEDGER_SCHEMA_SQL = `
-- I622 R1/R5 (task 1490): the RSI typed proposal queue and Self-Improvement Memory ledger.
-- The DB enforces only the tier bound, the FK cascade and the active-key dedupe index. The
-- source / target_surface / status / outcome vocabularies stay in TypeScript unions (1491 Zod) so
-- a later phase can add values without a table rebuild — SQLite cannot alter a CHECK.
CREATE TABLE IF NOT EXISTS \`evolution_proposals\` (
	\`id\` TEXT PRIMARY KEY,
	\`source\` TEXT NOT NULL,
	\`finding_key\` TEXT NOT NULL,
	\`target_surface\` TEXT NOT NULL,
	\`target_path\` TEXT NOT NULL,
	\`autonomy_tier\` INTEGER NOT NULL CHECK (\`autonomy_tier\` BETWEEN 0 AND 3),
	\`hypothesis\` TEXT NOT NULL,
	\`expected_delta_json\` TEXT NOT NULL,
	\`status\` TEXT NOT NULL,
	\`cooldown_until\` TEXT,
	\`evidence_ref\` TEXT,
	\`created_at\` TEXT NOT NULL,
	\`updated_at\` TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`evolution_proposals_active_key_idx\` ON \`evolution_proposals\` (\`finding_key\`, \`target_path\`) WHERE \`status\` IN ('queued', 'evaluating');
CREATE INDEX IF NOT EXISTS \`evolution_proposals_cooldown_idx\` ON \`evolution_proposals\` (\`target_path\`, \`cooldown_until\`);
CREATE INDEX IF NOT EXISTS \`evolution_proposals_status_idx\` ON \`evolution_proposals\` (\`status\`, \`updated_at\`);
CREATE TABLE IF NOT EXISTS \`evolution_trials\` (
	\`id\` TEXT PRIMARY KEY,
	\`proposal_id\` TEXT NOT NULL REFERENCES \`evolution_proposals\`(\`id\`) ON DELETE CASCADE,
	\`run_id\` TEXT,
	\`measured_delta_json\` TEXT NOT NULL,
	\`outcome\` TEXT NOT NULL,
	\`negative_root_cause\` TEXT,
	\`created_at\` TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS \`evolution_trials_proposal_idx\` ON \`evolution_trials\` (\`proposal_id\`, \`created_at\` DESC);
CREATE INDEX IF NOT EXISTS \`evolution_trials_outcome_idx\` ON \`evolution_trials\` (\`outcome\`, \`created_at\`);
`;

/**
 * 1656 R2: nullable verified-caller attribution on coordination runs and inbox receipts
 * (`caller_id` = sender/principal, `worker_caller_id` = the pull worker that completed it).
 * Historical rows stay NULL (unknown identity). Mirrored in
 * `drizzle/0068_spur_cli_caller_attribution.sql`.
 */
export const CALLER_ATTRIBUTION_SCHEMA_SQL = `
ALTER TABLE coordination_runs ADD COLUMN caller_id TEXT;
ALTER TABLE coordination_runs ADD COLUMN worker_caller_id TEXT;
`;

/**
 * 1656 R4: owner-bound corpus task claim (durable lease journal keyed by canonical project path +
 * WBS). `state` is pending | active | released | expired; `attempt_token` is the opaque fence every
 * claimed mutation carries; `prior_status` records the status the claim transitioned from.
 * Mirrored in `drizzle/0069_spur_cli_task_claims.sql`.
 */
export const TASK_CLAIMS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`task_claims\` (
	\`project_path\` TEXT NOT NULL,
	\`wbs\` TEXT NOT NULL,
	\`owner_caller_id\` TEXT NOT NULL,
	\`attempt_token\` TEXT NOT NULL,
	\`generation\` INTEGER NOT NULL DEFAULT 1,
	\`state\` TEXT NOT NULL,
	\`prior_status\` TEXT,
	\`expires_at\` INTEGER NOT NULL,
	\`created_at\` INTEGER NOT NULL,
	\`updated_at\` INTEGER NOT NULL,
	PRIMARY KEY(\`project_path\`, \`wbs\`)
);
CREATE INDEX IF NOT EXISTS \`task_claims_owner_state_idx\` ON \`task_claims\` (\`owner_caller_id\`, \`state\`, \`expires_at\`);
`;

/**
 * 1656 R3: pull-lane worker claim journal. One row per claimed keyed inbox request; an active row
 * pins the member's single claim, `attempt_token` fences heartbeat/complete, and `state` repeats the
 * settled/expired outcome (expiry finalizes outcome-unknown, never a resend). Mirrored in
 * `drizzle/0070_spur_cli_worker_pull_claims.sql`.
 */
export const WORKER_PULL_CLAIMS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`worker_pull_claims\` (
	\`project_path\` TEXT NOT NULL,
	\`task_id\` TEXT NOT NULL,
	\`member_id\` TEXT NOT NULL,
	\`owner_caller_id\` TEXT NOT NULL,
	\`attempt_token\` TEXT NOT NULL,
	\`attempts\` INTEGER NOT NULL,
	\`state\` TEXT NOT NULL,
	\`outcome\` TEXT,
	\`artifacts_json\` TEXT,
	\`message_json\` TEXT NOT NULL,
	\`expires_at\` INTEGER NOT NULL,
	\`created_at\` INTEGER NOT NULL,
	\`updated_at\` INTEGER NOT NULL,
	PRIMARY KEY(\`project_path\`, \`task_id\`)
);
CREATE INDEX IF NOT EXISTS \`worker_pull_claims_member_state_idx\` ON \`worker_pull_claims\` (\`project_path\`, \`member_id\`, \`state\`, \`expires_at\`);
`;

/**
 * DDL for improvement-campaign lifetime + aggregate admission (I67 R2/R3, task 1539; ADR-158).
 *
 * Byte-identical to `drizzle/0060_spur_cli_improvement_campaigns.sql` (the folder-load path reads
 * that file); keep the two in lockstep. Limits are frozen onto the campaign row at activation so
 * the admission guard is pure SQL, and the status/state vocabularies stay in TypeScript unions.
 */
export const EVOLUTION_DAILY_OBSERVATIONS_SCHEMA_SQL = `
-- 1621 R3: prospective daily observation ledger for the 7-day recurrence attribution (I628).
-- One row per validated daily history-anatomy publication: an empty finding_keys_json array is a
-- real observed day, a missing row is unknown (never a fabricated zero day).
CREATE TABLE IF NOT EXISTS \`evolution_daily_observations\` (
	\`day\` TEXT PRIMARY KEY,
	\`time_zone\` TEXT NOT NULL,
	\`since\` TEXT NOT NULL,
	\`until\` TEXT NOT NULL,
	\`report_digest\` TEXT NOT NULL,
	\`run_id\` TEXT NOT NULL,
	\`finding_keys_json\` TEXT NOT NULL,
	\`recorded_at\` TEXT NOT NULL
);
`;

export const IMPROVEMENT_CAMPAIGN_SCHEMA_SQL = `
-- I67 (task 1539): durable improvement-campaign lifetime + aggregate admission (ADR-158).
-- Limits are frozen onto the campaign row at activation so the admission guard is pure SQL: the
-- INSERT..SELECT and the guarded counter update cannot disagree with a re-read definition. The
-- status/state vocabularies stay in TypeScript unions (SQLite cannot alter a CHECK).
CREATE TABLE IF NOT EXISTS \`improvement_campaigns\` (
	\`id\` TEXT PRIMARY KEY,
	\`campaign_key\` TEXT NOT NULL,
	\`definition_json\` TEXT NOT NULL,
	\`definition_hash\` TEXT NOT NULL,
	\`asset_hashes_json\` TEXT NOT NULL,
	\`status\` TEXT NOT NULL,
	\`revision\` INTEGER NOT NULL,
	\`activated_at\` INTEGER NOT NULL,
	\`expires_at\` INTEGER NOT NULL,
	\`updated_at\` INTEGER NOT NULL,
	\`max_experiments\` INTEGER NOT NULL,
	\`max_candidate_attempts\` INTEGER NOT NULL,
	\`max_reserved_wall_ms\` INTEGER NOT NULL,
	\`reserved_experiments\` INTEGER NOT NULL DEFAULT 0,
	\`reserved_attempts\` INTEGER NOT NULL DEFAULT 0,
	\`reserved_wall_ms\` INTEGER NOT NULL DEFAULT 0,
	CHECK (\`revision\` >= 1),
	CHECK (\`reserved_experiments\` >= 0),
	CHECK (\`reserved_attempts\` >= 0),
	CHECK (\`reserved_wall_ms\` >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaigns_open_key_idx\` ON \`improvement_campaigns\` (\`campaign_key\`) WHERE \`status\` <> 'closed';
CREATE INDEX IF NOT EXISTS \`improvement_campaigns_status_idx\` ON \`improvement_campaigns\` (\`status\`, \`expires_at\`);
CREATE TABLE IF NOT EXISTS \`improvement_campaign_experiments\` (
	\`id\` TEXT PRIMARY KEY,
	\`activation_id\` TEXT NOT NULL REFERENCES \`improvement_campaigns\`(\`id\`) ON DELETE CASCADE,
	\`proposal_id\` TEXT NOT NULL,
	\`child_run_id\` TEXT NOT NULL,
	\`ordinal\` INTEGER NOT NULL,
	\`admission_revision\` INTEGER NOT NULL,
	\`state\` TEXT NOT NULL,
	\`reserved_attempts\` INTEGER NOT NULL,
	\`reserved_wall_ms\` INTEGER NOT NULL,
	\`launch_spec_json\` TEXT NOT NULL,
	\`launch_spec_hash\` TEXT NOT NULL,
	\`reconciliation_json\` TEXT,
	\`created_at\` INTEGER NOT NULL,
	\`updated_at\` INTEGER NOT NULL,
	CHECK (\`ordinal\` >= 1),
	CHECK (\`reserved_attempts\` >= 0),
	CHECK (\`reserved_wall_ms\` >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaign_experiments_activation_proposal_idx\` ON \`improvement_campaign_experiments\` (\`activation_id\`, \`proposal_id\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaign_experiments_activation_ordinal_idx\` ON \`improvement_campaign_experiments\` (\`activation_id\`, \`ordinal\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaign_experiments_child_run_idx\` ON \`improvement_campaign_experiments\` (\`child_run_id\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaign_experiments_open_proposal_idx\` ON \`improvement_campaign_experiments\` (\`proposal_id\`) WHERE \`state\` <> 'closed';
CREATE UNIQUE INDEX IF NOT EXISTS \`improvement_campaign_experiments_open_activation_idx\` ON \`improvement_campaign_experiments\` (\`activation_id\`) WHERE \`state\` <> 'closed';
CREATE INDEX IF NOT EXISTS \`improvement_campaign_experiments_state_idx\` ON \`improvement_campaign_experiments\` (\`state\`, \`updated_at\`);
`;

/**
 * Restore `idx_history_message_session_model` (0062), the partial index 0061 dropped on the
 * assumption it was a redundant prefix of `idx_history_message_session`.
 *
 * It is not redundant for the rollup path: the 5-minute bucket derivation resolves a row's
 * effective model by falling back to its session's first known model —
 * `SELECT model FROM history_message WHERE source = ? AND session_id = ? AND model IS NOT NULL
 * AND model <> '' AND model <> 'unknown' LIMIT 1`. The wide `(source, session_id, seq)` index
 * answers `source`/`session_id` and then has to read rows until one carries a model, which on a
 * session with thousands of model-less rows (codex/omp meta rows) turns the per-row fallback
 * into a per-row scan. The partial index seeks straight to a qualifying row: measured on the
 * dogfood corpus, the NULL-ts bucket (196,809 rows) went from >4.5 minutes to reconstruct to
 * under a second, and the whole refresh from timeout (>600s) back to tens of seconds.
 *
 * `IF NOT EXISTS` keeps it idempotent for databases that never applied 0061.
 */
export const RESTORE_HISTORY_SESSION_MODEL_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_history_message_session_model
    ON history_message (source, session_id)
    WHERE model IS NOT NULL AND model != '' AND model != 'unknown';
`;

export const RUNTIME_AND_SKILL_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_action_runs_run_id ON action_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_workflow_states_run_id ON workflow_states (run_id);
CREATE INDEX IF NOT EXISTS idx_transition_runs_run_id ON transition_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_phase_runs_run_id ON phase_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_run_id ON artifacts (run_id);
CREATE INDEX IF NOT EXISTS idx_rule_runs_started_at ON rule_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_run_links_wbs_created ON task_run_links (wbs, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_run_links_run_id ON task_run_links (run_id);
CREATE INDEX IF NOT EXISTS idx_history_skill_call_started_at ON history_skill_call (started_at);
`;

export const CLI_MIGRATIONS: CliMigration[] = [
    { id: '0000_spur_cli_foundation', sql: CLI_SCHEMA_SQL },
    // Renamed from `0001_spur_team_inbox` so the filename carries the
    // `_spur_cli_` marker that folder-based loads filter on. DBs journaled
    // under the old id re-apply the idempotent DDL once and move on.
    { id: '0001_spur_cli_team_inbox', sql: INBOX_MESSAGES_SCHEMA_SQL },
    { id: '0002_spur_cli_rule_history', sql: RULE_ENGINE_SCHEMA_SQL },
    { id: '0003_spur_cli_planning', sql: PLANNING_SCHEMA_SQL },
    { id: '0004_spur_cli_queue_jobs', sql: QUEUE_JOBS_SCHEMA_SQL },
    {
        id: '0005_spur_cli_run_pid',
        sql: RUN_PID_COLUMN_SCHEMA_SQL,
        addColumnIfMissing: { table: 'runs', column: 'pid' },
    },
    { id: '0006_spur_cli_system_events', sql: SYSTEM_EVENTS_SCHEMA_SQL },
    {
        id: '0007_spur_cli_runs_external_key',
        sql: RUNS_EXTERNAL_KEY_COLUMN_SCHEMA_SQL,
        addColumnIfMissing: { table: 'runs', column: 'external_key' },
    },
    {
        id: '0008_spur_cli_system_events_correlation',
        sql: SYSTEM_EVENTS_CORRELATION_COLUMNS_SCHEMA_SQL,
        addColumnIfMissing: { table: 'system_events', column: 'sequence' },
    },
    { id: '0009_spur_cli_history_message_run_idx', sql: HISTORY_MESSAGE_RUN_INDEX_SCHEMA_SQL },
    { id: '0010_spur_cli_coordination_runs', sql: COORDINATION_RUNS_SCHEMA_SQL },
    { id: '0011_spur_cli_system_events_sequence_idx', sql: SYSTEM_EVENTS_SEQUENCE_INDEX_SCHEMA_SQL },
    {
        id: '0012_spur_cli_history_tool_call_args_raw',
        sql: HISTORY_TOOL_CALL_ARGS_RAW_SCHEMA_SQL,
        addColumnIfMissing: { table: 'history_tool_call', column: 'args_raw' },
    },
    { id: '0013_spur_cli_history_run_session', sql: HISTORY_RUN_SESSION_SCHEMA_SQL },
    {
        id: '0014_spur_cli_system_events_name_occurred_idx',
        sql: SYSTEM_EVENTS_NAME_OCCURRED_INDEX_SCHEMA_SQL,
    },
    {
        id: '0015_spur_cli_history_tool_call_call_id',
        sql: HISTORY_TOOL_CALL_CALL_ID_SCHEMA_SQL,
        addColumnIfMissing: { table: 'history_tool_call', column: 'call_id' },
    },
    {
        id: '0016_spur_cli_history_message_ts_nullable',
        sql: HISTORY_MESSAGE_TS_NULLABLE_SCHEMA_SQL,
    },
    {
        id: '0017_spur_cli_runs_status_completed_to_done',
        sql: "UPDATE runs SET status = 'done' WHERE status = 'completed'",
    },
    {
        id: '0018_spur_cli_history_message_request_id',
        sql: HISTORY_MESSAGE_REQUEST_ID_SCHEMA_SQL,
        addColumnIfMissing: { table: 'history_message', column: 'request_id' },
    },
    { id: '0019_spur_cli_history_etl_tables_drop', sql: HISTORY_ETL_TABLES_DROP_SCHEMA_SQL },
    { id: '0020_spur_cli_history_board_query_indexes', sql: HISTORY_BOARD_QUERY_INDEXES_SCHEMA_SQL },
    { id: '0021_spur_cli_history_board_rollups', sql: HISTORY_BOARD_ROLLUPS_SCHEMA_SQL },
    {
        id: '0022_spur_cli_history_performance_indexes',
        sql: HISTORY_PERFORMANCE_INDEXES_SCHEMA_SQL,
    },
    {
        // renumbered from 0020 on merge (E6 precedent): main took 0020-0022 first
        id: '0023_spur_cli_history_message_request_id_idx',
        sql: HISTORY_MESSAGE_REQUEST_ID_INDEX_SCHEMA_SQL,
    },
    {
        // 0675: file identity for the incremental import short-circuit (ts-libs importer).
        // Two guard-edged entries because addColumnIfMissing takes one column per migration.
        id: '0024_spur_cli_history_checkpoint_identity',
        sql: 'ALTER TABLE history_import_checkpoint ADD COLUMN source_size INTEGER',
        addColumnIfMissing: { table: 'history_import_checkpoint', column: 'source_size' },
    },
    {
        id: '0025_spur_cli_history_checkpoint_identity_mtime',
        sql: 'ALTER TABLE history_import_checkpoint ADD COLUMN source_mtime_ms REAL',
        addColumnIfMissing: { table: 'history_import_checkpoint', column: 'source_mtime_ms' },
    },
    {
        // 0702 R2: assistant-step duration provenance. NULL = the provider's own
        // measurement (or none); 'derived' = an ETL timestamp delta, which includes
        // queue and network time and must never be reported as provider-measured.
        id: '0026_spur_cli_history_message_duration_source',
        sql: 'ALTER TABLE history_message ADD COLUMN duration_source TEXT',
        addColumnIfMissing: { table: 'history_message', column: 'duration_source' },
    },
    {
        // 0716: single-flight for history.refresh — widen the pending-only partial
        // unique index to ACTIVE (pending OR processing) rows. Duplicate active rows
        // from the pre-index era are retired first (oldest active row survives; the
        // rest become terminal `failed` with an auditable last_error) so CREATE
        // UNIQUE INDEX cannot fail, then the pending-only index is dropped.
        id: '0027_spur_cli_history_refresh_active_unique',
        sql: HISTORY_REFRESH_ACTIVE_UNIQUE_SCHEMA_SQL,
    },
    {
        // 0722 (feature E6): direct task↔session attribution authority. Standalone
        // `CREATE TABLE IF NOT EXISTS` DDL — no guarded-column shape, so it applies
        // on any database unconditionally.
        id: '0028_spur_cli_history_task_session',
        sql: HISTORY_TASK_SESSION_SCHEMA_SQL,
    },
    {
        id: '0029_spur_cli_history_tool_call_indexes',
        sql: HISTORY_TOOL_CALL_INDEXES_SCHEMA_SQL,
    },
    {
        id: '0030_spur_cli_history_board_covering_indexes',
        sql: HISTORY_BOARD_COVERING_INDEXES_SCHEMA_SQL,
    },
    {
        id: '0031_spur_cli_history_board_tool_stats_columns',
        sql: HISTORY_BOARD_TOOL_STATS_COLUMNS_SCHEMA_SQL,
    },
    {
        // 0737 R2: materialized skill-call rollup backing the History Summary skill-load breakdown.
        // Freshness rides the shared `history_board_rollup_meta` row; rebuilt by `spur history analyze`.
        id: '0032_spur_cli_history_board_skill_5m',
        sql: HISTORY_BOARD_SKILL_5M_SCHEMA_SQL,
    },
    {
        // 0748 R2: record the applied importer schema version in the Spur migration ledger.
        id: '0033_spur_cli_importer_schema_version',
        sql: `INSERT OR REPLACE INTO "__spur_cli_migrations" (id, applied_at) VALUES ('${IMPORTER_SCHEMA_LEDGER_PREFIX}${IMPORTER_SCHEMA_KEY}', strftime('%s', 'now') * 1000);`,
    },
    {
        // 0739: Persist tool identity at import: effective_tool_name, tool_name_alias, and alias map.
        id: '0034_spur_cli_history_tool_identity',
        sql: HISTORY_TOOL_IDENTITY_SCHEMA_SQL,
    },
    {
        // 0740: Complete measure vector on existing rollup tables and enforce additivity invariant.
        id: '0035_spur_cli_history_measure_vector',
        sql: HISTORY_MEASURE_VECTOR_SCHEMA_SQL,
    },
    {
        // 0741: Incremental rollup refresh watermark, materialized bucket range, and
        // the history_message(imported_at) index. Idempotent CREATE TABLE/INDEX IF NOT EXISTS.
        id: '0036_spur_cli_history_rollup_watermark',
        sql: HISTORY_ROLLUP_WATERMARK_SCHEMA_SQL,
    },
    {
        // 0743: Dimension marts — day-grain Summary series and KPI-window table.
        // All statements idempotent (CREATE TABLE/INDEX IF NOT EXISTS).
        id: '0037_spur_cli_history_dimension_marts',
        sql: HISTORY_DIMENSION_MARTS_SCHEMA_SQL,
    },
    {
        // 0746: Retention compaction run-marker table (CREATE TABLE IF NOT EXISTS).
        id: '0038_spur_cli_retention_compaction_meta',
        sql: RETENTION_COMPACTION_META_SCHEMA_SQL,
    },
    {
        // 0763 (R4/R8): bounded rollup derivations candidate-set narrowing — one
        // index plus two raw coverage columns on history_board_source_daily. The
        // two columns are added together, so `raw_messages` guards idempotency.
        id: '0039_spur_cli_bounded_rollup_derivations',
        sql: BOUNDED_ROLLUP_DERIVATIONS_SCHEMA_SQL,
        addColumnIfMissing: { table: 'history_board_source_daily', column: 'raw_messages' },
    },
    {
        // 0799 (feature B5): durable latest-observation delivery record for quota-driven
        // executor disabling (ADR-111). Standalone `CREATE TABLE IF NOT EXISTS` — applies
        // unconditionally on any database, the 0028 precedent.
        id: '0040_spur_cli_agent_executor_updates',
        sql: AGENT_EXECUTOR_UPDATES_SCHEMA_SQL,
    },
    {
        // 0817: A21 execution-deadline/lease columns on legacy queue_jobs tables
        // (the 0.4.62-era enqueue/claim SQL writes them). addColumnIfMissing
        // guards with `timeout_ms`; table-absent DBs skip via the 0027 precedent.
        id: '0041_spur_cli_queue_jobs_deadline_lease_columns',
        sql: QUEUE_JOBS_DEADLINE_LEASE_COLUMNS_SCHEMA_SQL,
        addColumnIfMissing: { table: 'queue_jobs', column: 'timeout_ms' },
    },
    {
        // 0824: partial index serving the rollup effective_model fallback subquery;
        // standalone `CREATE INDEX IF NOT EXISTS` (0028 precedent).
        id: '0042_spur_cli_history_model_fallback_index',
        sql: HISTORY_MESSAGE_MODEL_FALLBACK_INDEX_SCHEMA_SQL,
    },
    {
        // 0832: request_key column + partial unique index on legacy inbox_messages
        // tables (ts-db 0.4.65 enqueueIdempotent writes the column). addColumnIfMissing
        // guards with `request_key`; table-absent DBs skip via the 0041 precedent.
        id: '0043_spur_cli_inbox_messages_request_key',
        sql: INBOX_MESSAGES_REQUEST_KEY_SCHEMA_SQL,
        addColumnIfMissing: { table: 'inbox_messages', column: 'request_key' },
    },
    {
        // 0833: completion-receipt columns on legacy coordination_runs tables
        // (the exit sink writes them on every invocation). addColumnIfMissing
        // guards with `message_ids_json`; table-absent DBs skip via the 0041
        // precedent (the drizzle/ folder-load path ships no 0010 step).
        id: '0044_spur_cli_coordination_runs_receipt_columns',
        sql: COORDINATION_RUNS_RECEIPT_COLUMNS_SCHEMA_SQL,
        addColumnIfMissing: { table: 'coordination_runs', column: 'message_ids_json' },
    },
    {
        // 0836: project_claims — the runtime claim boundary for single active
        // orchestrator ownership (R3). Standalone `CREATE TABLE IF NOT EXISTS` —
        // applies unconditionally on any database, the 0040 precedent.
        id: '0045_spur_cli_project_claims',
        sql: PROJECT_CLAIMS_SCHEMA_SQL,
    },
    {
        // 0838: project_strategy — the persisted per-project dispatch strategy
        // (rest|gtd) with its monotonic version fence. Standalone
        // `CREATE TABLE IF NOT EXISTS` — applies unconditionally on any
        // database, the 0045 precedent. (SPEC-DRIFT CORRECTION: the frozen
        // task spec names id 0045_spur_cli_project_strategy; 0045 was taken by
        // 0836's project_claims — the id is 0046.)
        id: '0046_spur_cli_project_strategy',
        sql: PROJECT_STRATEGY_SCHEMA_SQL,
    },
    {
        // 0863: durable single-flight for configured scheduler jobs. Retires
        // duplicate active `scheduler.custom` rows per job name, then creates the
        // partial unique index the tick relies on (the 0027 shape; an expression
        // index because the job name lives in the payload JSON).
        id: '0047_spur_cli_scheduler_custom_active_unique',
        sql: SCHEDULER_CUSTOM_ACTIVE_UNIQUE_SCHEMA_SQL,
    },
    {
        // 0890 (feature B6): ownership/provenance columns on agent_executor_updates —
        // `owner` (quota|probe) + `layer` (project) written with every observation,
        // plus `skipped_reason` for operator-owned classified no-ops (never
        // `last_error`, which stays failure-only). addColumnIfMissing guards with
        // `owner`; legacy NULL owners backfill to `quota` (B5 recorded quota only).
        id: '0048_spur_cli_agent_executor_updates_owner_columns',
        sql: AGENT_EXECUTOR_UPDATES_OWNER_COLUMNS_SCHEMA_SQL,
        addColumnIfMissing: { table: 'agent_executor_updates', column: 'owner' },
    },
    {
        // 0937 R1: nullable `terminal_reason` on `runs` — every closed run row ends with
        // a classified reason from the closed enum (packages/app terminal-reason.ts).
        // addColumnIfMissing guards with `terminal_reason`; engine 0.5.6 schema creates
        // it for new databases.
        id: '0049_spur_cli_runs_terminal_reason',
        sql: CLI_RUNS_TERMINAL_REASON_SCHEMA_SQL,
        addColumnIfMissing: { table: 'runs', column: 'terminal_reason' },
    },
    {
        // E93 1029: skill rollup classification grain (see the constant's doc for the
        // shadow-rebuild rationale). Journals without executing when the table is absent
        // (foundation-only journals); fresh DBs create the extended grain via 0032 + 0050.
        id: '0050_spur_cli_history_board_skill_5m_capability_grain',
        sql: HISTORY_BOARD_SKILL_5M_CAPABILITY_GRAIN_SCHEMA_SQL,
    },
    {
        // 1076: ADR-132 lineage edge on coordination_runs. The prefix is 0051, not the 0050 its
        // task text predicted — 0050 is the history-board capability grain above, which journals
        // without a drizzle file of its own. addColumnIfMissing guards with `parent_run_id`;
        // table-absent DBs skip via the 0041/0044 precedent.
        id: '0051_spur_cli_coordination_runs_parent',
        sql: COORDINATION_RUNS_PARENT_SCHEMA_SQL,
        addColumnIfMissing: { table: 'coordination_runs', column: 'parent_run_id' },
    },
    {
        // 1100: decision_logs — one row per decision invocation (§3.5 of
        // docs/design/decision-observability-and-adoption.md). Rows are written by the decision
        // log sink through DecisionLogDao, which prunes beyond the newest 10,000 by started_at.
        // Idempotent `CREATE TABLE IF NOT EXISTS`, so no column guard is needed.
        id: '0052_spur_cli_decision_logs',
        sql: DECISION_LOGS_SCHEMA_SQL,
    },
    {
        // 0204 P2: read receipt column behind `message.read`. addColumnIfMissing guards with
        // `read_at`; fresh DBs execute it too (the ts-db mirror DDL omits the column).
        id: '0053_spur_cli_inbox_messages_read_at',
        sql: INBOX_MESSAGES_READ_AT_SCHEMA_SQL,
        addColumnIfMissing: { table: 'inbox_messages', column: 'read_at' },
    },
    {
        // 1266 R1: rebuild inbox_messages as a Spur-owned table (ADR-143). DROP first so
        // both the 0001 ts-db mirror shape and a table-less legacy journal converge on the
        // §13 columns; old rows are intentionally discarded (operator decision A6).
        id: '0054_spur_cli_inbox_messages_rebuild',
        sql: INBOX_MESSAGES_REBUILD_SQL,
    },
    {
        // 1334 R4: A2A task/context ids live on the existing coordination run, never a new table.
        id: '0055_spur_cli_coordination_runs_a2a_remote_task',
        sql: COORDINATION_RUNS_A2A_REMOTE_TASK_SCHEMA_SQL,
        addColumnIfMissing: { table: 'coordination_runs', column: 'remote_task_id' },
    },
    {
        id: '0056_spur_cli_coordination_runs_a2a_remote_context',
        sql: COORDINATION_RUNS_A2A_REMOTE_CONTEXT_SCHEMA_SQL,
        addColumnIfMissing: { table: 'coordination_runs', column: 'remote_context_id' },
    },
    {
        // D96112 (task 1467): the served model rides the existing decision row, never a new table.
        id: '0057_spur_cli_decision_logs_served_model',
        sql: DECISION_LOGS_SERVED_MODEL_SCHEMA_SQL,
        addColumnIfMissing: { table: 'decision_logs', column: 'served_model' },
    },
    {
        // D95 R2 (task 1484): the ts-db-owned lease table, mirrored with IF NOT EXISTS so a
        // database where `ResourceLeaseDao` created it first converges instead of failing.
        id: '0058_spur_cli_resource_leases',
        sql: RESOURCE_LEASES_SCHEMA_SQL,
    },
    {
        // I622 R1 (task 1490): the RSI proposal queue and SIM trial ledger. Enums stay in TS so
        // I623/I624 can add values without a table rebuild.
        id: '0059_spur_cli_evolution_ledger',
        sql: EVOLUTION_LEDGER_SCHEMA_SQL,
    },
    {
        // I67 R2 (task 1539): the durable campaign lifetime and aggregate admission (ADR-158).
        id: '0060_spur_cli_improvement_campaigns',
        sql: IMPROVEMENT_CAMPAIGN_SCHEMA_SQL,
    },
    {
        // R2 (redundant-index audit): history indexes that no query needs, each one maintained
        // on every import. Safe to re-run; a VACUUM returns the pages to the OS.
        id: '0061_spur_cli_drop_redundant_history_indexes',
        sql: DROP_REDUNDANT_HISTORY_INDEXES_SQL,
    },
    {
        // 0061 correction: the session-model partial index is load-bearing for the rollup
        // derivation's model fallback; dropping it pushed every refresh past the job deadline.
        id: '0062_spur_cli_restore_history_session_model_index',
        sql: RESTORE_HISTORY_SESSION_MODEL_INDEX_SQL,
    },
    {
        // 1555 R10: conversation context gets its own column — a Board thread is an A2A context that
        // outlives individual protocol tasks and is not a planning-task linkage.
        id: '0063_spur_cli_inbox_messages_context_id',
        sql: INBOX_MESSAGES_CONTEXT_ID_SCHEMA_SQL,
        addColumnIfMissing: { table: 'inbox_messages', column: 'context_id' },
    },
    {
        // 1580 R3: the typed operation that produced the rendered body. NULL for text-only sends.
        id: '0064_spur_cli_inbox_messages_op',
        sql: INBOX_MESSAGES_OP_SCHEMA_SQL,
        addColumnIfMissing: { table: 'inbox_messages', column: 'op' },
    },
    {
        id: '0065_spur_cli_backfill_tool_call_started_at',
        sql: HISTORY_TOOL_CALL_STARTED_AT_BACKFILL_SQL,
    },
    {
        id: '0066_spur_cli_runtime_and_skill_indexes',
        sql: RUNTIME_AND_SKILL_INDEXES_SQL,
    },
    {
        // 1621 R3: the prospective daily observation ledger the recurrence attribution reads.
        id: '0067_spur_cli_evolution_daily_observations',
        sql: EVOLUTION_DAILY_OBSERVATIONS_SCHEMA_SQL,
    },
    {
        // 1656 R2: verified caller attribution (sender vs pull worker) on coordination runs.
        id: '0068_spur_cli_caller_attribution',
        sql: CALLER_ATTRIBUTION_SCHEMA_SQL,
        addColumnIfMissing: { table: 'coordination_runs', column: 'caller_id' },
    },
    {
        // 1656 R4: durable owner-bound corpus task claim table.
        id: '0069_spur_cli_task_claims',
        sql: TASK_CLAIMS_SCHEMA_SQL,
    },
    {
        // 1656 R3: pull-lane worker claim journal.
        id: '0070_spur_cli_worker_pull_claims',
        sql: WORKER_PULL_CLAIMS_SCHEMA_SQL,
    },
    {
        // 1656 R2: persist verified ingress identity before a deferred member starts.
        id: '0071_spur_cli_inbox_verified_caller',
        sql: 'ALTER TABLE inbox_messages ADD COLUMN caller_id TEXT;',
        addColumnIfMissing: { table: 'inbox_messages', column: 'caller_id' },
    },
    {
        // 1740 (feature B22): optional quota reset time on the pending-update row.
        id: '0072_spur_cli_agent_executor_updates_resets_at',
        sql: 'ALTER TABLE agent_executor_updates ADD COLUMN resets_at TEXT;',
        addColumnIfMissing: { table: 'agent_executor_updates', column: 'resets_at' },
    },
    {
        // G95 1749: parent assignment link (an inbox message id), separate from the planning-task
        // linkage in task_id and from the run link in parent_run_id.
        id: '0073_spur_cli_inbox_parent_assignment',
        sql: 'ALTER TABLE inbox_messages ADD COLUMN parent_assignment_id TEXT;',
        addColumnIfMissing: { table: 'inbox_messages', column: 'parent_assignment_id' },
    },
    {
        // G95 1749: project-qualified WBS link (`<project>:<wbs>`) carried beside the acceptance,
        // never a corpus completion claim.
        id: '0074_spur_cli_inbox_wbs',
        sql: 'ALTER TABLE inbox_messages ADD COLUMN wbs TEXT;',
        addColumnIfMissing: { table: 'inbox_messages', column: 'wbs' },
    },
    {
        // G95 1751: project-scoped mutation ledger for the scoped `bot_*` MCP writes — actor,
        // operation, normalized payload digest and the stored receipt for idempotent replay.
        id: '0075_spur_cli_bot_mutations',
        sql: `CREATE TABLE IF NOT EXISTS bot_mutations (
            project_path TEXT NOT NULL,
            mutation_id TEXT NOT NULL,
            actor TEXT NOT NULL,
            operation TEXT NOT NULL,
            digest TEXT NOT NULL,
            receipt_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (project_path, mutation_id)
        );`,
    },
    {
        // G95 1752: durable recovery evidence on a worker pull attempt — committed dispatch intent
        // before external I/O, provider binding (provider/external/follow-up ids), the suspended
        // wait record and quarantined late evidence.
        id: '0076_spur_cli_worker_pull_recovery',
        sql: `ALTER TABLE worker_pull_claims ADD COLUMN dispatch_intent_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN provider_binding_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN waiting_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN quarantine_json TEXT;`,
        addColumnIfMissing: { table: 'worker_pull_claims', column: 'dispatch_intent_json' },
    },
    {
        // G95 1753: metadata ledger for task-bound artifacts exchanged through the scoped bot tools —
        // opaque reference, creator, task, recipient, size, digest, media type, expiry and revocation.
        id: '0077_spur_cli_bot_artifacts',
        sql: `CREATE TABLE IF NOT EXISTS bot_artifacts (
            reference TEXT NOT NULL,
            project_path TEXT NOT NULL,
            task_id TEXT NOT NULL,
            creator TEXT NOT NULL,
            recipient TEXT,
            size INTEGER NOT NULL,
            digest TEXT NOT NULL,
            media_type TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            revoked_at INTEGER,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (project_path, reference)
        );`,
    },
];

/** Migration precondition table: a migration executes only when all declared prerequisites hold. */
interface MigrationPrecondition {
    tables?: readonly string[];
    columns?: ReadonlyArray<readonly [table: string, column: string]>;
    absentTables?: readonly string[];
    absentColumns?: ReadonlyArray<readonly [table: string, column: string]>;
    notNullColumns?: ReadonlyArray<readonly [table: string, column: string]>;
}

const MIGRATION_PRECONDITIONS: Readonly<Record<string, MigrationPrecondition>> = {
    '0011_spur_cli_system_events_sequence_idx': { tables: ['system_events'] },
    '0012_spur_cli_history_tool_call_args_raw': { tables: ['history_tool_call'] },
    '0014_spur_cli_system_events_name_occurred_idx': { tables: ['system_events'] },
    '0015_spur_cli_history_tool_call_call_id': { tables: ['history_tool_call'] },
    '0016_spur_cli_history_message_ts_nullable': {
        tables: ['history_message'],
        notNullColumns: [['history_message', 'ts']],
    },
    '0017_spur_cli_runs_status_completed_to_done': {
        tables: ['runs'],
        columns: [['runs', 'status']],
    },
    '0020_spur_cli_history_board_query_indexes': {
        tables: ['history_message'],
        columns: [
            ['history_message', 'seq'],
            ['history_message', 'duration_ms'],
            ['history_message', 'role'],
            ['history_message', 'input_tokens'],
            ['history_message', 'cache_read_tokens'],
        ],
    },
    '0022_spur_cli_history_performance_indexes': {
        tables: ['history_message', 'history_tool_call'],
        columns: [
            ['history_message', 'ts'],
            ['history_message', 'model'],
        ],
    },
    '0027_spur_cli_history_refresh_active_unique': { tables: ['queue_jobs'] },
    '0029_spur_cli_history_tool_call_indexes': {
        tables: ['history_message', 'history_tool_call'],
        columns: [['history_message', 'ts']],
    },
    '0030_spur_cli_history_board_covering_indexes': {
        tables: [
            'history_daily_stats',
            'history_board_tool_5m',
            'history_board_message_5m',
            'history_board_session_stats',
            'history_board_source_daily',
            'history_tool_call',
            'history_task_session',
        ],
    },
    '0031_spur_cli_history_board_tool_stats_columns': {
        tables: ['history_board_tool_stats'],
        absentColumns: [['history_board_tool_stats', 'fresh_input_tokens']],
    },
    '0034_spur_cli_history_tool_identity': { tables: ['history_tool_call'] },
    '0035_spur_cli_history_measure_vector': {
        tables: ['history_board_message_5m'],
        absentColumns: [['history_board_message_5m', 'cache_write_tokens']],
    },
    '0036_spur_cli_history_rollup_watermark': {
        absentTables: ['history_board_rollup_watermark'],
        tables: ['history_message'],
        columns: [['history_message', 'imported_at']],
    },
    '0039_spur_cli_bounded_rollup_derivations': {
        tables: ['history_message', 'history_board_source_daily'],
        columns: [['history_message', 'source_file']],
    },
    '0041_spur_cli_queue_jobs_deadline_lease_columns': { tables: ['queue_jobs'] },
    '0042_spur_cli_history_model_fallback_index': {
        tables: ['history_message'],
        columns: [['history_message', 'model']],
    },
    '0043_spur_cli_inbox_messages_request_key': { tables: ['inbox_messages'] },
    '0044_spur_cli_coordination_runs_receipt_columns': { tables: ['coordination_runs'] },
    '0047_spur_cli_scheduler_custom_active_unique': { tables: ['queue_jobs'] },
    '0049_spur_cli_runs_terminal_reason': { tables: ['runs'] },
    '0050_spur_cli_history_board_skill_5m_capability_grain': { tables: ['history_board_skill_5m'] },
    '0053_spur_cli_inbox_messages_read_at': { tables: ['inbox_messages'] },
    '0062_spur_cli_restore_history_session_model_index': {
        tables: ['history_message'],
        columns: [['history_message', 'model']],
    },
    '0063_spur_cli_inbox_messages_context_id': { tables: ['inbox_messages'] },
    '0065_spur_cli_backfill_tool_call_started_at': {
        tables: ['history_tool_call'],
        columns: [['history_message', 'ts']],
    },
};

async function satisfiesPrecondition(adapter: DbAdapter, cond: MigrationPrecondition | undefined): Promise<boolean> {
    if (!cond) return true;
    for (const table of cond.tables ?? []) {
        if (!(await tableExists(adapter, table))) return false;
    }
    for (const table of cond.absentTables ?? []) {
        if (await tableExists(adapter, table)) return false;
    }
    for (const [table, column] of cond.columns ?? []) {
        if (!(await columnExists(adapter, table, column))) return false;
    }
    for (const [table, column] of cond.absentColumns ?? []) {
        if (await columnExists(adapter, table, column)) return false;
    }
    for (const [table, column] of cond.notNullColumns ?? []) {
        if (!(await columnNotNull(adapter, table, column))) return false;
    }
    return true;
}

/** Filename marker for regenerated CLI-owned migrations. */
export const CLI_MIGRATION_FILE_MARKER = '_spur_cli_';

/**
 * True when the journal table exists and already lists every migration id — i.e.
 * {@link applyCliMigrations} has nothing to write. Pure reads, so it never takes a
 * write lock on the shared project DB.
 */
async function allMigrationsJournaled(adapter: DbAdapter, migrations: CliMigration[]): Promise<boolean> {
    if (migrations.length === 0) return true;
    if (!(await tableExists(adapter, '__spur_cli_migrations'))) return false;
    const placeholders = migrations.map(() => '?').join(', ');
    const row = await adapter.queryFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM "__spur_cli_migrations" WHERE id IN (${placeholders})`,
        ...migrations.map((m) => m.id),
    );
    if ((row?.n ?? 0) !== migrations.length) return false;

    // Fast-path: if migration 0033 is part of the suite, ensure the installed importer version is journaled.
    const has0033 = migrations.some((m) => m.id === '0033_spur_cli_importer_schema_version');
    if (has0033) {
        const currentVersionRow = await adapter.queryFirst<{ id: string }>(
            'SELECT id FROM "__spur_cli_migrations" WHERE id = ?',
            IMPORTER_SCHEMA_LEDGER_PREFIX + IMPORTER_SCHEMA_KEY,
        );
        if (!currentVersionRow) return false;
    }

    return true;
}

const splitSqlCache = new WeakMap<CliMigration, string[]>();

function getSplitMigrationSql(migration: CliMigration): string[] {
    let cached = splitSqlCache.get(migration);
    if (cached === undefined) {
        cached = splitSqlStatements(migration.sql);
        splitSqlCache.set(migration, cached);
    }
    return cached;
}

interface FreshCliSnapshot {
    ddlScript: string;
    ddlStatements: string[];
    journalIds: string[];
    templateBytes: Uint8Array | null;
}

let freshCliSnapshotPromise: Promise<FreshCliSnapshot> | undefined;

async function hasAnyTables(adapter: DbAdapter): Promise<boolean> {
    const row = await adapter.queryFirst<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1",
    );
    return row != null;
}

async function buildFreshCliSnapshot(): Promise<FreshCliSnapshot> {
    const { createDbAdapter } = await import('@gobing-ai/ts-db');
    const scratch = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    try {
        await applyCliMigrationsLoop(scratch, CLI_MIGRATIONS);
        const masterRows = await scratch.queryAll<{ type: string; sql: string | null }>(
            `SELECT type, sql FROM sqlite_master
             WHERE sql IS NOT NULL
               AND name NOT LIKE 'sqlite_%'
               AND name != '__spur_cli_migrations'
             ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, rowid ASC`,
        );
        const ddlStatements = masterRows.map((row) => row.sql?.trim() ?? '').filter((stmt) => stmt.length > 0);
        const ddlScript = `${ddlStatements.join(';\n')};`;
        const journalRows = await scratch.queryAll<{ id: string }>(
            'SELECT id FROM "__spur_cli_migrations" ORDER BY rowid ASC',
        );
        const journalIds = journalRows.map((row) => row.id);
        let templateBytes: Uint8Array | null = null;
        const rawSqlite = (scratch as { sqlite?: { exec?: (sql: string) => void; serialize?: () => Uint8Array } })
            .sqlite;
        if (typeof rawSqlite?.serialize === 'function') {
            rawSqlite.exec?.('VACUUM');
            templateBytes = rawSqlite.serialize();
        }
        return { ddlScript, ddlStatements, journalIds, templateBytes };
    } finally {
        await scratch.close();
    }
}

function getFreshCliSnapshot(): Promise<FreshCliSnapshot> {
    if (freshCliSnapshotPromise === undefined) {
        freshCliSnapshotPromise = buildFreshCliSnapshot().catch((err) => {
            freshCliSnapshotPromise = undefined;
            throw err;
        });
    }
    return freshCliSnapshotPromise;
}

/**
 * Return serialized SQLite bytes of a freshly migrated CLI database (lazily derived
 * once per process from `CLI_MIGRATIONS` so there is zero schema drift).
 */
export async function getFreshCliDbTemplateBytes(): Promise<Uint8Array | null> {
    return (await getFreshCliSnapshot()).templateBytes;
}

async function applyFreshCliSnapshot(adapter: DbAdapter): Promise<number> {
    const snapshot = await getFreshCliSnapshot();
    const now = Date.now();
    const rawSqlite = (adapter as { sqlite?: { exec?: (sql: string) => void } }).sqlite;
    if (typeof rawSqlite?.exec === 'function') {
        const journalValues = snapshot.journalIds.map((id) => `('${id.replaceAll("'", "''")}', ${now})`).join(', ');
        rawSqlite.exec(
            `BEGIN IMMEDIATE;\n` +
                `CREATE TABLE IF NOT EXISTS "__spur_cli_migrations" (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);\n` +
                `${snapshot.ddlScript}\n` +
                `INSERT INTO "__spur_cli_migrations" (id, applied_at) VALUES ${journalValues};\n` +
                `COMMIT;`,
        );
        return CLI_MIGRATIONS.length;
    }
    await adapter.exec(
        'CREATE TABLE IF NOT EXISTS "__spur_cli_migrations" (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)',
    );
    for (const stmt of snapshot.ddlStatements) {
        await adapter.exec(stmt);
    }
    for (const id of snapshot.journalIds) {
        await adapter.run('INSERT INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?)', id, now);
    }
    return CLI_MIGRATIONS.length;
}

/** Apply CLI-owned migrations with an isolated journal table. */
export async function applyCliMigrations(adapter: DbAdapter, migrations = CLI_MIGRATIONS): Promise<number> {
    // Read-only fast path. EVERY CLI invocation calls this, including read-only ones
    // like `rule run`, and the CREATE TABLE below is DDL — it takes a write lock on the
    // shared project DB even when there is nothing to migrate. Against a large
    // `.spur/spur.db` held open by a long-lived `spur self serve`, that turned routine
    // read-only commands into SQLITE_BUSY failures. When the journal already lists
    // every migration there is no work to do, so answer from a read and take no lock.
    if (await allMigrationsJournaled(adapter, migrations)) return 0;

    // Fresh-DB fast path: when migrating an empty database with the canonical CLI_MIGRATIONS,
    // replay the once-per-process self-derived DDL snapshot in one transaction instead of
    // executing 67 sequential migrations + ~180 PRAGMA probes every time.
    if (migrations === CLI_MIGRATIONS && !(await hasAnyTables(adapter))) {
        return applyFreshCliSnapshot(adapter);
    }

    return applyCliMigrationsLoop(adapter, migrations);
}

async function applyCliMigrationsLoop(adapter: DbAdapter, migrations: CliMigration[]): Promise<number> {
    await adapter.exec(
        'CREATE TABLE IF NOT EXISTS "__spur_cli_migrations" (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)',
    );

    let applied = 0;
    for (const migration of migrations) {
        const existing = await adapter.queryFirst<{ id: string }>(
            'SELECT id FROM "__spur_cli_migrations" WHERE id = ?',
            migration.id,
        );
        if (existing != null) continue;

        // Legacy foundations were journaled before importer tables joined CLI_SCHEMA_SQL.
        // Migration 0009 cannot create its history_message index until that idempotent
        // package-owned schema has been provisioned. 0024/0025's guarded ALTERs need the
        // same provisioning when the importer table is absent (0678).
        if (
            migration.id === '0009_spur_cli_history_message_run_idx' &&
            !(await tableExists(adapter, 'history_message'))
        ) {
            for (const statement of splitSqlStatements(HISTORY_IMPORT_SCHEMA_SQL)) {
                await adapter.exec(statement);
            }
            const versionLedgerId = IMPORTER_SCHEMA_LEDGER_PREFIX + IMPORTER_SCHEMA_KEY;
            await adapter.run('INSERT OR REPLACE INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?)', [
                versionLedgerId,
                Date.now(),
            ]);
        }
        if (
            (migration.id === '0024_spur_cli_history_checkpoint_identity' ||
                migration.id === '0025_spur_cli_history_checkpoint_identity_mtime') &&
            !(await tableExists(adapter, 'history_import_checkpoint'))
        ) {
            // Journaled as applied: the fresh-database path never needs the guard — the
            // importer seeds the checkpoint table with both identity columns already in place.
            await adapter.run('INSERT INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?)', [
                migration.id,
                Date.now(),
            ]);
            continue;
        }
        // Migration 0034 indexes and backfills history_tool_call.effective_tool_name /
        // tool_name_alias. HISTORY_IMPORT_SCHEMA_SQL declares both from 0.4.56 on, so a
        // fresh database arrives with them and these guards are no-ops; a database created
        // by 0.4.55 or earlier has neither, and still needs them provisioned before the
        // migration body runs. SQLite has no ADD COLUMN IF NOT EXISTS and the body spans
        // several statements, so `addColumnIfMissing` (one column, all-or-nothing) cannot
        // express it — guard per column here. Table-absent DBs fall through to
        // historyToolIdentitySkip below. 'unknown' matches the body's backfill predicate.
        if (
            migration.id === '0034_spur_cli_history_tool_identity' &&
            (await tableExists(adapter, 'history_tool_call'))
        ) {
            if (!(await columnExists(adapter, 'history_tool_call', 'effective_tool_name'))) {
                await adapter.exec(
                    "ALTER TABLE history_tool_call ADD COLUMN effective_tool_name TEXT NOT NULL DEFAULT 'unknown'",
                );
            }
            if (!(await columnExists(adapter, 'history_tool_call', 'tool_name_alias'))) {
                await adapter.exec(
                    "ALTER TABLE history_tool_call ADD COLUMN tool_name_alias TEXT NOT NULL DEFAULT 'unknown'",
                );
            }
        }

        const addColumnGuard = migration.addColumnIfMissing;
        const shouldApplySql =
            addColumnGuard === undefined ||
            ((await tableExists(adapter, addColumnGuard.table)) &&
                !(await columnExists(adapter, addColumnGuard.table, addColumnGuard.column)));

        const preconditionMet = await satisfiesPrecondition(adapter, MIGRATION_PRECONDITIONS[migration.id]);
        const historyToolIdentitySkip = migration.id === '0034_spur_cli_history_tool_identity' && !preconditionMet;

        if (shouldApplySql && preconditionMet) {
            for (const statement of getSplitMigrationSql(migration)) {
                if (migration.id === '0066_spur_cli_runtime_and_skill_indexes') {
                    const match = /\bON\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/i.exec(statement);
                    if (match?.[1] && !(await tableExists(adapter, match[1]))) continue;
                }
                await adapter.exec(statement);
            }
        }
        if (historyToolIdentitySkip && !(await tableExists(adapter, 'history_tool_alias_map'))) {
            await adapter.exec(
                'CREATE TABLE IF NOT EXISTS history_tool_alias_map (source TEXT NOT NULL, effective_tool_name TEXT NOT NULL, alias TEXT NOT NULL, PRIMARY KEY (source, effective_tool_name));',
            );
        }
        await adapter.run(
            'INSERT INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?)',
            migration.id,
            Date.now(),
        );
        applied += 1;
    }

    // 0748: sync importer schema and record the current version if migration 0033 is part of the suite
    // and the recorded importer version is behind the installed package.
    const has0033 = migrations.some((m) => m.id === '0033_spur_cli_importer_schema_version');
    if (has0033) {
        const currentVersionLedgerId = IMPORTER_SCHEMA_LEDGER_PREFIX + IMPORTER_SCHEMA_KEY;
        const recordedCurrent = await adapter.queryFirst<{ id: string }>(
            'SELECT id FROM "__spur_cli_migrations" WHERE id = ?',
            currentVersionLedgerId,
        );
        if (!recordedCurrent) {
            for (const statement of splitSqlStatements(HISTORY_IMPORT_SCHEMA_SQL)) {
                if (statement.startsWith('CREATE TABLE')) {
                    await adapter.exec(statement);
                }
            }
            await adapter.run('INSERT OR REPLACE INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?)', [
                currentVersionLedgerId,
                Date.now(),
            ]);
            applied += 1;
        }
    }

    return applied;
}

/** Load SQL migration files from a regenerated local migration folder. */
export async function loadSqlMigrations(folder: string): Promise<CliMigration[]> {
    const fs = createNodeFileSystem();
    const rawEntries = await fs.readDir(folder);
    const entries = rawEntries
        .filter((entry) => entry.endsWith('.sql') && entry.includes(CLI_MIGRATION_FILE_MARKER))
        .sort((left, right) => left.localeCompare(right));

    const migrations: CliMigration[] = [];
    for (const entry of entries) {
        migrations.push({
            id: entry.replace(/\.sql$/, ''),
            sql: await fs.readFile(join(folder, entry)),
        });
    }

    return migrations.length > 0 ? migrations : CLI_MIGRATIONS;
}

async function columnExists(adapter: DbAdapter, table: string, column: string): Promise<boolean> {
    const rows = await adapter.queryAll<{ name: string }>(`PRAGMA table_info("${table}")`);
    return rows.some((row) => row.name === column);
}

async function columnNotNull(adapter: DbAdapter, table: string, column: string): Promise<boolean> {
    const rows = await adapter.queryAll<{ name: string; notnull: number }>(`PRAGMA table_info("${table}")`);
    return rows.some((row) => row.name === column && row.notnull === 1);
}

async function tableExists(adapter: DbAdapter, table: string): Promise<boolean> {
    const row = await adapter.queryFirst<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        table,
    );
    return row != null;
}

/**
 * Split a SQL script into executable statements, respecting single/double-quoted
 * literals, `--` line comments, `/* ... *\/` block comments, and `BEGIN ... END;`
 * trigger blocks.
 */
export function splitSqlStatements(sql: string): string[] {
    const statements: string[] = [];
    let start = 0;
    let inSingle = false;
    let inDouble = false;
    let inLineComment = false;
    let inBlockComment = false;
    let beginDepth = 0;

    const isWordBoundary = (ch: string | undefined): boolean => !ch || !/[A-Za-z0-9_]/.test(ch);

    for (let i = 0; i < sql.length; i += 1) {
        const ch = sql[i];
        const next = sql[i + 1];

        if (inLineComment) {
            if (ch === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i += 1;
            }
            continue;
        }
        if (inSingle) {
            if (ch === "'" && next === "'") {
                i += 1;
            } else if (ch === "'") {
                inSingle = false;
            }
            continue;
        }
        if (inDouble) {
            if (ch === '"' && next === '"') {
                i += 1;
            } else if (ch === '"') {
                inDouble = false;
            }
            continue;
        }

        if (ch === '-' && next === '-') {
            inLineComment = true;
            i += 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i += 1;
            continue;
        }
        if (ch === "'") {
            inSingle = true;
            continue;
        }
        if (ch === '"') {
            inDouble = true;
            continue;
        }

        if (isWordBoundary(sql[i - 1])) {
            const slice5 = sql.slice(i, i + 5).toUpperCase();
            if (slice5 === 'BEGIN' && isWordBoundary(sql[i + 5])) {
                const head = sql.slice(start, i);
                if (/\bCREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(head)) {
                    beginDepth += 1;
                    i += 4;
                    continue;
                }
            }
            const slice3 = sql.slice(i, i + 3).toUpperCase();
            if (slice3 === 'END' && isWordBoundary(sql[i + 3]) && beginDepth > 0) {
                beginDepth -= 1;
                i += 2;
                continue;
            }
        }

        if (ch === ';' && beginDepth === 0) {
            const stmt = sql.slice(start, i).trim();
            if (stmt.length > 0 && !/^(?:--[^\n]*(?:\n|$)|\s|\/\*[\s\S]*?\*\/)*$/.test(stmt)) {
                statements.push(stmt);
            }
            start = i + 1;
        }
    }

    const tail = sql.slice(start).trim();
    if (tail.length > 0 && !/^(?:--[^\n]*(?:\n|$)|\s|\/\*[\s\S]*?\*\/)*$/.test(tail)) {
        statements.push(tail);
    }
    return statements;
}
