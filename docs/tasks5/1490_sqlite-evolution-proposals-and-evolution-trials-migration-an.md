---
schema_version: 1
name: SQLite evolution_proposals and evolution_trials migration and domain DAOs
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.318Z
updated_at: "2026-11-29T08:07:00.149Z"
feature_id: I622
priority: P1
tags:
  - rsi
  - sim
  - sqlite
  - domain
  - I622
estimate_hours: 4

---

## 1490. SQLite evolution_proposals and evolution_trials migration and domain DAOs

### Background

Feature I622 (RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory), design doc `docs/design/rsi-proposal-queue-and-sim.md` §1. Currently diagnostic proposals live only as ephemeral Markdown prose. This task establishes the SQLite persistence layer in `.spur/spur.db` via `@gobing-ai/spur-domain`. Covers feature scenarios R1 and R5.

**Refine corrections (2026-11-28)**

- "DAOs extend `BaseDao`" (R2, design §1.2) → no `BaseDao` class exists; `packages/domain/src/dao/base.ts` only exports `createId(prefix)`. Current CLI-owned DAOs are plain classes `constructor(private readonly adapter: DbAdapter)` issuing raw SQL (`packages/domain/src/dao/decision-log-dao.ts:187–193`) → implement both DAOs in that shape, using `createId('evp')` / `createId('evt')` for ids.
- "Drizzle table definitions in `packages/domain/src/schema/evolution.ts`" (Plan step 2) → recent CLI-owned tables (`decision_logs` 0052, `resource_leases` 0058) have no Drizzle schema module; row/insert interfaces live in the DAO file → no `schema/evolution.ts`; export the DAOs and their row types from `packages/domain/src/index.ts` like `DecisionLogDao`.
- "Author `drizzle/0059…sql` and register it" (Plan step 1) → registration is three coupled edits: an exported `EVOLUTION_LEDGER_SCHEMA_SQL` constant in `packages/domain/src/migrations.ts`, an entry `{ id: '0059_spur_cli_evolution_ledger', sql }` appended to `CLI_MIGRATIONS` (after `:1697`), and the byte-matching `drizzle/0059_spur_cli_evolution_ledger.sql` (read by `loadSqlMigrations`, `migrations.ts:2057`). `packages/domain/tests/dao/migrations.test.ts` asserts each `CLI_MIGRATIONS[n].sql` by index (`:207–242`) → add the 0059 assertion there. 0058 is the latest prefix (verified `ls drizzle`).
- FK cascade relies on `PRAGMA foreign_keys = ON` → the ts-db bun-sqlite adapter sets it by default (`node_modules/@gobing-ai/ts-db/dist/adapters/bun-sqlite.js:8`); the cascade test proves it on the in-memory adapter.
- AC2 "proposal ingestion fails closed on malformed JSON" → payload/Zod validation is `EvolutionService` (task 1491). At the DAO layer the fail-closed obligation is: a tier outside 0..3 or an orphan `proposal_id` is rejected by SQLite and writes zero rows → AC2 rescoped to that.
- Timestamps: the repo mixes INTEGER epoch (`queue_jobs`) and TEXT ISO (`decision_logs.started_at`, `migrations.ts:203`); the design fixes RFC3339 TEXT → kept.

- **Erratum (2026-11-28, same day):** the first line above ("no `BaseDao` class exists") is withdrawn. `BaseDao` is exported by `@gobing-ai/ts-db` (`node_modules/@gobing-ai/ts-db/dist/index.d.ts:2`), and `InboxDao extends BaseDao` (`packages/domain/src/dao/inbox-dao.ts:237`). Only `packages/domain/src/dao/base.ts` lacks it. Resolution: the DAOs **extend ts-db `BaseDao`**, which gives the protected `adapter` and `tx()`, and use raw SQL. The original R2 wording was right. R4's "plain classes" is superseded by this line. Design §1.2 now says so.

### Requirements

- [ ] R1. Add SQLite migration `drizzle/0059_spur_cli_evolution_ledger.sql` creating `evolution_proposals` (id, source, finding_key, target_surface, target_path, autonomy_tier, hypothesis, expected_delta_json, status, cooldown_until, evidence_ref, created_at, updated_at) and `evolution_trials` (id, proposal_id FK cascade, run_id, measured_delta_json, outcome, negative_root_cause, created_at) with dedupe and cooldown indexes.
- [ ] R2. Implement `EvolutionProposalDao` and `EvolutionTrialDao` in `packages/domain/src/dao/` extending `BaseDao` over `@gobing-ai/ts-db`, plus schema exports in `packages/domain/src/schema/` and migration registration in `packages/domain/src/migrations.ts`.
- [ ] R3. Enforce valid enum/tier constraints and foreign-key integrity in DAO tests using in-memory SQLite, keeping offline migration verification (`A331`) green.

- [ ] R4. (Refine 2026-11-28, supersedes R2's `BaseDao`/schema wording) DAOs are plain raw-SQL classes over `DbAdapter` (decision-log-dao shape); row and insert interfaces live in the DAO files; both DAOs and types are exported from `packages/domain/src/index.ts`. No Drizzle schema module.
- [ ] R5. (Refine 2026-11-28) DDL: `CHECK (autonomy_tier BETWEEN 0 AND 3)`; a partial `CREATE UNIQUE INDEX evolution_proposals_active_key_idx ON evolution_proposals (finding_key, target_path) WHERE status IN ('queued','evaluating')`; `evolution_proposals_cooldown_idx (target_path, cooldown_until)`; `evolution_trials_proposal_idx (proposal_id, created_at DESC)`. All statements `IF NOT EXISTS`. Enum columns (`source`, `target_surface`, `status`, `outcome`) carry no CHECK — they are validated by typed DAO unions and the 1491 Zod schema, so a new source or status needs no table rebuild.
- [ ] R6. (Refine 2026-11-28) `EvolutionProposalDao`: `insert`, `findActive(findingKey, targetPath)`, `touch(id, evidenceRef, updatedAt)`, `updateStatus(id, status, cooldownUntil, updatedAt)`, `list({ statuses?, targetPath?, limit })` (newest `updated_at` first). `EvolutionTrialDao`: `insert`, `listForProposal(id)`, `listNegative({ findingKey?, targetPath?, limit })` joining proposals (outcome in `rejected|reverted|error`, newest first). Reads tolerate a missing table (return empty), like `DecisionLogDao`.

- [ ] R8. (Refine 2026-11-29, cross-task from I624 1497) The `EvolutionProposalSource` TS union includes `'cross-project-aggregator'` alongside the design §1.1 sources.

### Acceptance Criteria

- [ ] AC1 — SQLite migration and DAOs persist typed evolution proposals and trial outcomes
- [ ] AC2 — Proposal ingestion fails closed on malformed JSON or missing required fields

- [ ] AC3 — (Refine 2026-11-28, scopes AC2 to the DAO layer) Inserting a proposal with `autonomy_tier` 4 or a trial with an unknown `proposal_id` throws and leaves both tables at zero rows; a second active proposal on the same `(finding_key, target_path)` violates the partial unique index, while one whose first row is `rejected` inserts
- [ ] AC4 — (Refine 2026-11-28) `CLI_MIGRATIONS` ends with `0059_spur_cli_evolution_ledger`, whose SQL equals the `drizzle/0059_spur_cli_evolution_ledger.sql` body, and applying migrations twice is idempotent

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:42:54.632Z

- **DAO shape (closed 2026-11-28):** raw-SQL classes, not Drizzle/`BaseDao`. Why: `BaseDao` does not exist, and recent CLI-owned tables follow the `DecisionLogDao` pattern.
- **Enum enforcement (closed 2026-11-28):** CHECK on `autonomy_tier` only; enums in TS/Zod. Why: SQLite cannot alter a CHECK, and I623 adds sources and statuses.
- **Dedupe index (closed 2026-11-28):** partial UNIQUE over active statuses. Why: it makes the design's "one active proposal per key" a DB invariant under concurrent ingests.

### Design

- **Approach:** Follow ADR-011 (`packages/domain` as sole `@gobing-ai/ts-db` consumer) with next 4-digit migration prefix `0059` after `0058_spur_cli_resource_leases.sql`.
- **Rejected alternative:** Storing proposals in flat `.spur/evolution/*.jsonl` files — rejected because atomic dedupe, cooldown queries, and Board DB browser visibility (`G631`) require SQLite.
- **Invariants:** `evolution_trials.proposal_id` references `evolution_proposals(id)` with `ON DELETE CASCADE`; `autonomy_tier` is bounded to `0..3`; all timestamps are RFC3339 UTC strings.

- **Refine amendment (2026-11-28) — shape:** raw-SQL DAOs (`DecisionLogDao` pattern), ids via `createId`, TEXT RFC3339 timestamps, JSON columns written with `JSON.stringify` and parsed on read. The DB enforces only tier and dedupe identity; enum vocabularies live in TypeScript unions so later phases (I623 `canary-rollback`) add values without a table rebuild (SQLite cannot alter a CHECK).
- **Refine amendment (2026-11-28) — dedupe at the DB:** the partial unique index makes "one active proposal per key" a DB invariant; the service (1491) still looks up first and updates in place, so the index is a backstop against concurrent ingests, not the primary path.

- **Refine amendment (2026-11-29) — supersedes the "raw-SQL DAOs (`DecisionLogDao` pattern)" line above:** the DAOs extend ts-db `BaseDao`, as `InboxDao` does (`packages/domain/src/dao/inbox-dao.ts:237`), and use raw SQL through its adapter and `tx()`. The other shape details (ids, timestamps, JSON columns) stand. See the Background erratum.

### Plan

1. Author `drizzle/0059_spur_cli_evolution_ledger.sql` and register it in `packages/domain/src/migrations.ts`.
2. Add Drizzle table definitions and typed row/insert interfaces in `packages/domain/src/schema/evolution.ts` and re-export from `packages/domain/src/schema/index.ts`.
3. Implement `EvolutionProposalDao` and `EvolutionTrialDao` in `packages/domain/src/dao/` with CRUD, active `(finding_key, target_path)` lookup, and negative-trial/cooldown queries.
4. Add in-memory SQLite unit tests under `packages/domain/tests/` covering CRUD, FK cascade, dedupe lookup, and offline migration check.

**Refine amendments (2026-11-28), superseding steps 1–2:**
1. Add `EVOLUTION_LEDGER_SCHEMA_SQL` to `packages/domain/src/migrations.ts` (R1 + R5 DDL), append `{ id: '0059_spur_cli_evolution_ledger', sql: EVOLUTION_LEDGER_SCHEMA_SQL }` to `CLI_MIGRATIONS`, and write the byte-identical `drizzle/0059_spur_cli_evolution_ledger.sql`.
2. Add `packages/domain/src/dao/evolution-proposal-dao.ts` and `evolution-trial-dao.ts` (R6) and export them plus row types from `packages/domain/src/index.ts`; no schema module.
3. Tests (`packages/domain/tests/dao/`): the 0059 index assertion in `migrations.test.ts`; DAO tests for CRUD, cascade delete, tier CHECK, partial-unique behaviour (active conflict vs rejected-then-new), `listNegative` filters, and missing-table reads (AC3/AC4).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
