---
schema_version: 1
name: SQLite evolution_proposals and evolution_trials migration and domain DAOs
status: done
template: feature-impl
created_at: 2026-11-29T06:59:06.318Z
updated_at: "2026-11-30T02:54:39.118Z"
feature_id: I622
priority: P1
tags:
  - rsi
  - sim
  - sqlite
  - domain
  - I622
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Add SQLite migration `drizzle/0059_spur_cli_evolution_ledger.sql` creating `evolution_proposals` (id, source, finding_key, target_surface, target_path, autonomy_tier, hypothesis, expected_delta_json, status, cooldown_until, evidence_ref, created_at, updated_at) and `evolution_trials` (id, proposal_id FK cascade, run_id, measured_delta_json, outcome, negative_root_cause, created_at) with dedupe and cooldown indexes.
- [x] R2. Implement `EvolutionProposalDao` and `EvolutionTrialDao` in `packages/domain/src/dao/` extending `BaseDao` over `@gobing-ai/ts-db`, plus schema exports in `packages/domain/src/schema/` and migration registration in `packages/domain/src/migrations.ts`.
- [x] R3. Enforce valid enum/tier constraints and foreign-key integrity in DAO tests using in-memory SQLite, keeping offline migration verification (`A331`) green.

- [x] R4. (Refine 2026-11-28, supersedes R2's `BaseDao`/schema wording) DAOs are plain raw-SQL classes over `DbAdapter` (decision-log-dao shape); row and insert interfaces live in the DAO files; both DAOs and types are exported from `packages/domain/src/index.ts`. No Drizzle schema module.
- [x] R5. (Refine 2026-11-28) DDL: `CHECK (autonomy_tier BETWEEN 0 AND 3)`; a partial `CREATE UNIQUE INDEX evolution_proposals_active_key_idx ON evolution_proposals (finding_key, target_path) WHERE status IN ('queued','evaluating')`; `evolution_proposals_cooldown_idx (target_path, cooldown_until)`; `evolution_trials_proposal_idx (proposal_id, created_at DESC)`. All statements `IF NOT EXISTS`. Enum columns (`source`, `target_surface`, `status`, `outcome`) carry no CHECK — they are validated by typed DAO unions and the 1491 Zod schema, so a new source or status needs no table rebuild.
- [x] R6. (Refine 2026-11-28) `EvolutionProposalDao`: `insert`, `findActive(findingKey, targetPath)`, `touch(id, evidenceRef, updatedAt)`, `updateStatus(id, status, cooldownUntil, updatedAt)`, `list({ statuses?, targetPath?, limit })` (newest `updated_at` first). `EvolutionTrialDao`: `insert`, `listForProposal(id)`, `listNegative({ findingKey?, targetPath?, limit })` joining proposals (outcome in `rejected|reverted|error`, newest first). Reads tolerate a missing table (return empty), like `DecisionLogDao`.

- [x] R8. (Refine 2026-11-29, cross-task from I624 1497) The `EvolutionProposalSource` TS union includes `'cross-project-aggregator'` alongside the design §1.1 sources.

### Acceptance Criteria

- [x] AC1 — SQLite migration and DAOs persist typed evolution proposals and trial outcomes
- [x] AC2 — Proposal ingestion fails closed on malformed JSON or missing required fields

- [x] AC3 — (Refine 2026-11-28, scopes AC2 to the DAO layer) Inserting a proposal with `autonomy_tier` 4 or a trial with an unknown `proposal_id` throws and leaves both tables at zero rows; a second active proposal on the same `(finding_key, target_path)` violates the partial unique index, while one whose first row is `rejected` inserts
- [x] AC4 — (Refine 2026-11-28) `CLI_MIGRATIONS` ends with `0059_spur_cli_evolution_ledger`, whose SQL equals the `drizzle/0059_spur_cli_evolution_ledger.sql` body, and applying migrations twice is idempotent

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

- **`packages/domain/src/migrations.ts:1383`** — new `EVOLUTION_LEDGER_SCHEMA_SQL` (byte-identical to the drizzle file) plus the `0059_spur_cli_evolution_ledger` entry appended to `CLI_MIGRATIONS:1740`. DDL carries only the constraints the later phases cannot evolve: `CHECK (autonomy_tier BETWEEN 0 AND 3)`, the `ON DELETE CASCADE` FK, the partial unique `evolution_proposals_active_key_idx` and the cooldown/status/trial indexes. Enums stay in TS because SQLite cannot alter a CHECK when I623 adds values (R5).
- **`drizzle/0059_spur_cli_evolution_ledger.sql:1`** — the folder-load twin of that constant, so `loadSqlMigrations` (regenerated-migration path) applies exactly the same bytes.
- **`packages/domain/src/dao/evolution-proposal-dao.ts:1`** — `EvolutionProposalDao extends BaseDao` (raw SQL through the ts-db adapter, as `InboxDao` does): `insert`, `findActive(findingKey, targetPath)`, `touch`, `updateStatus`, `list({statuses, targetPath, limit})`. Source/status/tier/surface unions live here; `cross-project-aggregator` is already in the source union (R8). Reads catch `no such table: evolution_%` and return empty, matching the CLI-owned DAO table-absence precedent (R6).
- **`packages/domain/src/dao/evolution-trial-dao.ts:1`** — `EvolutionTrialDao extends BaseDao`: `insert`, `listForProposal`, and `listNegative({findingKey, targetPath, limit})`, which joins each `rejected|reverted|error` trial to its proposal so the SIM caller sees the failed hypothesis and root cause.
- **`packages/domain/src/dao/index.ts:35`** — barrel exports for both DAOs and their row/insert/union types (re-exported through `packages/domain/src/index.ts` via `./dao`), so `packages/app` never imports `@gobing-ai/ts-db` directly (ADR-011).
- **Tests** — `packages/domain/tests/dao/evolution-proposal-dao.test.ts` covers the tier CHECK, the active-key dedupe (active conflict vs rejected-then-new), `touch`/`updateStatus`/`list` and the missing-table read; `packages/domain/tests/dao/evolution-trial-dao.test.ts` covers the orphan-FK rejection, cascade delete, `listNegative` filtering/limit and the missing-table read (one test file per DAO: the `require-corresponding-test` rule pairs them by filename). `packages/domain/tests/dao/migrations.test.ts` gains the AC4 index/byte-match assertions and the idempotent second apply, and the five hardcoded migration-count expectations move by one (0059 is now the tail).
- **Why not a Drizzle schema module:** the last two CLI-owned tables (`decision_logs`, `resource_leases`) keep row types in the DAO file; a Drizzle definition is only needed for `EntityDao`-style CRUD, which these DAOs do not use (refined R4).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `drizzle/0059_spur_cli_evolution_ledger.sql:5-34` creates both tables with every required column, the FK cascade, and dedupe/cooldown/trial indexes. `packages/domain/src/migrations.ts:1403-1448` carries the twin DDL and `:1747-1748` registers 0059. |
| R2 | MET | `packages/domain/src/dao/evolution-proposal-dao.ts:132` and `evolution-trial-dao.ts:84` extend ts-db `BaseDao`; migration is registered and both DAOs/types are exported through `packages/domain/src/dao/index.ts:46-64` and the domain barrel. The later erratum supersedes R4's raw-class wording. |
| R3 | MET | In-memory tests prove tier CHECK (`packages/domain/tests/dao/evolution-proposal-dao.test.ts:46`), orphan FK rejection and cascade (`packages/domain/tests/dao/evolution-trial-dao.test.ts:64-84`). Fresh migration/offline ownership suites passed 92/92 and `self migrate --check` reported the installed version matched. |
| R4 | MET | Raw SQL runs through the ts-db adapter; row/insert unions live in the DAO files and are exported. No Drizzle schema module exists, while the documented erratum settles the final `BaseDao` shape rather than the earlier plain-class wording. |
| R5 | MET | `drizzle/0059_spur_cli_evolution_ledger.sql:11` bounds tier 0..3; `:20` is the partial unique active-key index, `:21` the cooldown index, and `:32` the descending proposal/trial index. Statements use IF NOT EXISTS and enum columns have no CHECK. |
| R6 | MET | Proposal methods at `packages/domain/src/dao/evolution-proposal-dao.ts:137-243` and trial methods at `evolution-trial-dao.ts:89-181` implement all named reads/writes, including negative joins and newest-first ordering. Missing-table reads return empty and are proven at `packages/domain/tests/dao/evolution-proposal-dao.test.ts:110` and `evolution-trial-dao.test.ts:148`. |
| R8 | MET | `packages/domain/src/dao/evolution-proposal-dao.ts:8-16` includes `cross-project-aggregator`; `packages/domain/tests/dao/evolution-proposal-dao.test.ts:119-123` passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | test | `packages/domain/tests/dao/evolution-proposal-dao.test.ts:32-44` and `evolution-trial-dao.test.ts:50-62` persist and read typed proposals/trials; fresh combined suite passed 92/92. |
| AC-2 | MET | test | DAO-altitude failure modes passed: tier 4 throws with zero rows (`evolution-proposal-dao.test.ts:46-55`) and unknown proposal id throws (`evolution-trial-dao.test.ts:64-71`). Payload JSON/Zod validation is independently covered by 1491. |
| AC-3 | MET | test | `packages/domain/tests/dao/evolution-proposal-dao.test.ts:57-71` proves active duplicate rejection and rejected-then-new insertion, plus the tier/FK zero-row checks above. |
| AC-4 | MET | test | `packages/domain/tests/dao/migrations.test.ts:379-397` asserts 60 migrations, 0059 at index 59, and byte-matching DDL; `:400-414` proves second application is a no-op. Live `self migrate --check` also passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Three-dimensional review of the 1490 diff (9 files, +776/−11). Requirements and ACs are all MET with `path:line` evidence; the witnesses are the two DAO test files (14 pass) and the migration assertions in `migrations.test.ts` (71 pass) plus `migration-ownership.test.ts` (7 pass).

**Functional traceability** — R1–R6 and R8 each resolve to the DDL fragment, DAO method or test that implements them; AC2 is judged at the DAO altitude the task's refine note fixes (tier CHECK + orphan FK), with payload/Zod validation explicitly 1491's.

**SECUA** — every statement is parameterized; the only interpolated fragments are `?`-lists derived from array lengths. Writes propagate (constraints are the arbiter), reads degrade to empty only on `no such table: evolution_*` so a foundation-only DB never crashes. The partial unique index — not application code — holds "one active proposal per key" under concurrent ingests.

**Architecture** — one seam (migration + DAO), no service/CLI leak; enum vocabularies stay in TypeScript so I623/I624 extend them without a table rebuild. One deliberate addition beyond R5's index list: `evolution_proposals_status_idx (status, updated_at)` backstopping the required `list({statuses})` ordering.

**Findings** — P1–P3: none open. P4 (informational): `ORDER BY updated_at DESC` assumes UTC RFC3339 stamps, which the design fixes; a non-UTC stamp would be a 1491 caller defect.

Disposition: **PASS** (0 P1/P2/P3 open).

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T08:23:51.911Z todo → wip (system)
- 2026-11-29T08:27:48.561Z wip → testing (system)
- 2026-11-29T08:27:50.970Z testing → done (system)

