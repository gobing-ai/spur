---
schema_version: 1
name: EvolutionService proposal ingestion, SIM negative-result lookup, and spur workflow ledger verbs
status: done
template: feature-impl
created_at: 2026-11-29T06:59:06.320Z
updated_at: "2026-11-30T03:01:01.894Z"
feature_id: I622
priority: P1
tags:
  - rsi
  - sim
  - workflow
  - cli
  - I622
estimate_hours: 6

dependencies: ["1490"]
done_forced: "false"
done_reason: unforced close
---

## 1491. EvolutionService proposal ingestion, SIM negative-result lookup, and spur workflow ledger verbs

### Background

Feature I622 (RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory), design doc `docs/design/rsi-proposal-queue-and-sim.md` §2 and §4. Depends on the SQLite evolution ledger migration and DAOs task. Implements the fail-closed ingestion, deduplication, SIM negative-result memory service, and flat two-level CLI verbs under `spur workflow`. Covers feature scenarios R2, R3, R4, R5, and R6.

**Refine corrections (2026-11-28)**

- `lookupMemory({ findingKey, targetPath, now })` with both keys required (R2) → design §4 gives `spur workflow memory` optional `--finding-key`/`--target`, and 1492 queries memory *before* enrichment, when no keys are known yet → both filters optional. With no filter the call returns every active cooldown and the newest negative trials, bounded by `--limit` (default 200).
- AC1 "history-anatomy and spur-doctor emit structured JSON proposals" → emission is task 1492. This task owns ingestion and dedupe of an emitted payload → AC1 is read as "an ingested payload is deduplicated on active `(findingKey, targetPath)`" (AC6).
- Ingest atomicity unstated → feature R5 requires zero rows on a malformed payload. Validate the whole file first, then write in one transaction using the `bun:sqlite` client-transaction pattern (`packages/domain/src/dao/inbox-dao.ts:180–250`). One invalid item rejects the file.
- SIM-suppressed items → the design names a `suppressed` status but no reason column. Suppressed items are returned in the result with their reason (`sim-cooldown` / `sim-repeat-negative`) and are **not** persisted; `suppressed` stays reserved for I623.
- `ValidationError` source → `@gobing-ai/ts-utils` (used at `packages/app/src/services/workflow-resume-ops.ts:10`).
- Public-surface parity (missing from the plan) → four new verbs touch:
  - `apps/cli/tests/json-envelope-inventory.test.ts:301`: the count goes 99 → 103, with a dated comment line.
  - The hand-written help pages `docs/help/cmd_workflow.md`, `docs/help/spur-cli-matrix.md` and `docs/help2/workflow.md` (no generator found).
  - The facade reference `plugins/sp/skills/spur-cli/references/workflows.md`, which is the parity authority.
- Public-surface consent → AGENTS.md requires explicit operator consent, with design context, for new public verbs. Design context exists (I622 R4, `docs/design/rsi-proposal-queue-and-sim.md` §4); consent is not recorded in the corpus → recorded under Dependencies as a precondition for `wip`.

- **Precondition (refine 2026-11-28):** before this task moves to `wip`, record explicit operator consent for the four new public `spur workflow` verbs (AGENTS.md public-surface consent; design context `docs/design/rsi-proposal-queue-and-sim.md` §4).
- (There is no Dependencies section; the consent gate is recorded here.)

- **Operator consent recorded (2026-11-28):** the operator approved the four public `spur workflow` verbs `proposals`, `proposal-ingest`, `memory` and `trial-record`, as designed in `docs/design/rsi-proposal-queue-and-sim.md` §4. The precondition for `wip` above is satisfied.

### Requirements

- [x] R1. Implement `EvolutionService` in `packages/app/src/services/evolution-service.ts` with strict Zod validation (`evolutionProposalInputSchema`), deterministic deduplication on active `(findingKey, targetPath)`, and fail-closed rejection on malformed payloads.
- [x] R2. Implement `lookupMemory({ findingKey, targetPath, now })` returning prior negative trials (`rejected` | `reverted` | `error`), root causes, and active `cooldownUntil` status; suppress duplicate/cooled-down proposals during ingestion unless an explicit new hypothesis overrides.
- [x] R3. Register four flat two-level CLI verbs under `spur workflow` (`proposals`, `proposal-ingest`, `memory`, `trial-record`) supporting `--json` and `--json-envelope` without adding any new top-level CLI noun (ADR-130, A35).

- [x] R4. (Refine 2026-11-28, supersedes R2's signature) `lookupMemory({ findingKey?, targetPath?, now, limit = 200 })` → `{ negativeTrials[], cooldowns[{findingKey, targetPath, cooldownUntil}], cooldownActive, cooldownUntil }`. `cooldownActive`/`cooldownUntil` are meaningful only when both keys are given. With no keys the call lists every active cooldown and the newest negative trials.
- [x] R5. (Refine 2026-11-28) `ingestProposals(items, { now })` validates every item with `evolutionProposalInputSchema` before any write.
  - Any invalid item → `ValidationError` naming the item index and field; zero rows.
  - Valid items write in one transaction. Per item: SIM suppression (`sim-cooldown` / `sim-repeat-negative`, bypassed only by `overrideHypothesis: true` with a hypothesis that differs from every prior negative one), else update in place of the active row (`evidenceRef`, `updatedAt`), else insert `queued`.
  - Returns `{ inserted[], updated[], suppressed[{findingKey, targetPath, reason}] }`. Suppressed items are not persisted.
- [x] R6. (Refine 2026-11-28) `recordTrial({ proposalId, outcome, measuredDelta, rootCause?, cooldownHours?, runId?, now })` runs in one transaction.
  - `rootCause` is required for `rejected|reverted|error`.
  - Proposal status follows the outcome (`promoted`, `pr-opened`, `rejected`, `reverted`); `error` returns it to `queued`.
  - `cooldownHours` sets `cooldownUntil = now + h`. An unknown proposal id → `NotFoundError`.
- [x] R7. (Refine 2026-11-28) Exit codes: usage errors (missing `--file`, bad flag) exit 2; payload or schema failures and unknown ids exit 1 with a `VALIDATION_FAILED`/`NOT_FOUND` JSON error. Every verb supports `--json` and `--json-envelope`.

- [x] R8. (Refine 2026-11-29, cross-task from I624 1497) The `evolutionProposalInputSchema` `source` enum accepts `'cross-project-aggregator'`, with a schema test case.

### Acceptance Criteria

- [x] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [x] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [x] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output
- [x] AC4 — Proposal ingestion fails closed on malformed JSON or missing required fields
- [x] AC5 — SIM lookup handles empty ledger and expired cooldowns cleanly

- [x] AC6 — (Refine 2026-11-28, scopes AC1 to ingestion) Ingesting the same payload twice yields one active row per `(findingKey, targetPath)`: the second run reports it under `updated` with a refreshed `updatedAt`
- [x] AC7 — (Refine 2026-11-28) A file with one invalid item among valid ones exits 1 and writes zero rows; `spur workflow memory --json` with no filters lists every active cooldown and returns `[]` lists on an empty ledger
- [x] AC8 — (Refine 2026-11-28) `apps/cli/tests/json-envelope-inventory.test.ts` counts 103 advertising verbs, and the facade reference and help pages list the four verbs

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:44:15.223Z

- **Memory query keys (closed 2026-11-28):** optional; keyless lists every active cooldown and the newest negatives. Why: 1492 queries before any finding key exists.
- **Ingest atomicity (closed 2026-11-28):** all-or-nothing per file. Why: feature R5 requires zero rows on a malformed payload.
- **Suppressed items (closed 2026-11-28):** returned, not persisted. Why: there is no reason column; persisting them would bloat the active-key index's neighbourhood with no consumer. `suppressed` stays reserved for I623.
- **Verb placement (closed 2026-11-28):** `spur workflow`, per design §4. Operator consent is a recorded precondition, not an open question.

#### Q&A entry — 2026-11-29T07:47:54.322Z

- **Public-surface consent (closed 2026-11-28):** granted by the operator for the four `spur workflow` verbs in design §4.

### Design

- **Approach:** Keep all business logic (validation, dedupe, SIM cooldown suppression, trial recording) in `packages/app/src/services/evolution-service.ts` and wire thin Commander wrappers in `apps/cli/src/commands/workflow/` (ADR-021).
- **Rejected alternative:** Adding a new top-level `spur evolve` noun — rejected per ADR-130 and A35 surface restraint.
- **Invariants:** Invalid payloads write zero rows; empty ledger or expired cooldown returns `cooldownActive: false` and permits fresh proposals; `trial-record` atomically inserts the trial and updates proposal status/cooldown.

- **Refine amendment (2026-11-28) — dependencies injected:** `EvolutionService` takes `{ proposals: EvolutionProposalDao, trials: EvolutionTrialDao, transaction }` (from 1490). The CLI context builds it from `getDb()` like the other DB-backed workflow verbs. No business logic lives in the four Commander files.
- **Refine amendment (2026-11-28) — repeat-negative identity:** compare hypotheses by trimmed, whitespace-collapsed, case-folded text. That is enough to catch a verbatim retry without trying to judge semantic sameness. `ponytail:` exact-text match; add a similarity check only if retries reworded by the model show up in the ledger.

### Plan

1. Author `packages/app/src/services/evolution-service.ts` with Zod schemas, `ingestProposals`, `listProposals`, `lookupMemory`, and `recordTrial`.
2. Export `EvolutionService` from `packages/app/src/index.ts`.
3. Add thin CLI verb registrations (`proposals`, `proposal-ingest`, `memory`, `trial-record`) under `apps/cli/src/commands/workflow/` and wire them in `apps/cli/src/commands/workflow/index.ts`.
4. Add unit tests in `packages/app/tests/services/evolution-service.test.ts` and CLI tests in `apps/cli/tests/commands/workflow/` covering valid ingestion, dedupe, malformed payload fail-closed, SIM cooldown suppression, expired cooldown, and `--json` output.

**Refine amendments (2026-11-28):**
- Step 1 implements R4–R6, using the inbox-dao transaction pattern for ingest and trial-record.
- Step 3 also updates `apps/cli/tests/json-envelope-inventory.test.ts:301` (99 → 103), `docs/help/cmd_workflow.md`, `docs/help/spur-cli-matrix.md`, `docs/help2/workflow.md` and `plugins/sp/skills/spur-cli/references/workflows.md`.
- Step 4 adds tests for AC6–AC8: idempotent re-ingest, all-or-nothing on a mixed file, keyless memory listing, override with a distinct vs an identical hypothesis, `error` outcome → `queued`, missing root cause → exit 1.

### Solution

- **`packages/app/src/services/evolution-service.ts:1`** — `EvolutionService` owns every rule the four verbs need. `evolutionProposalInputSchema` (Zod, `:64`) validates `source` (all seven, incl. `cross-project-aggregator` for I624), `findingKey`, `targetSurface`, `targetPath`, `autonomyTier` 0..3, non-empty `hypothesis`, object `expectedDelta`, optional `evidenceRef`/`overrideHypothesis`. `ingestProposals` (`:217`) parses **every** item before any write (`:218-229`), so a bad payload writes nothing, then decides each item from reads (SIM suppression → active-row update → insert) and applies all writes in one batch. `lookupMemory` (`:172`) returns `{negativeTrials, cooldowns, cooldownActive, cooldownUntil}`. `recordTrial` (`:304`) maps outcome→status (`error` → `queued`), requires a root cause for `rejected|reverted|error`, and writes the trial + proposal move atomically.
- **`packages/domain/src/dao/evolution-proposal-dao.ts:154`** — `applyIngest({inserts, touches})` (`:154`) batches the ingest writes through `adapter.batch`, and `findById` (`:167`) backs the not-found check. `adapter.batch` is the atomic primitive because a drizzle `tx` bracket does **not** roll back an awaited callback on the bun:sqlite driver (verified empirically before choosing).
- **`packages/domain/src/dao/evolution-trial-dao.ts:109`** — `recordWithStatus({trial, proposalId, status, cooldown_until, updated_at})` (`:109`): the trial INSERT and the proposal UPDATE in one batch, so a trial can never land without the status move it implies.
- **`apps/cli/src/commands/workflow/evolution.ts:1`** and its registration in `apps/cli/src/commands/workflow/index.ts:43` — the four flat verbs (`proposals`, `proposal-ingest`, `memory`, `trial-record`) with zero new top-level nouns (ADR-130 / A35). Each is a thin wrapper over `context.getDb()` + the two DAOs; `EvolutionValidationError` → `VALIDATION_FAILED` (exit 1), `EvolutionNotFoundError` → `NOT_FOUND` (exit 1), missing required flags → exit 2, and every verb threads `--json` / `--json-envelope`.
- **Tests** — `packages/app/tests/services/evolution-service.test.ts` pins R1/R4-R6: schema vocabulary (incl. I624's source), validate-all-then-write, dedupe update-in-place, both suppression reasons, the override rule (distinct hypothesis only), expired cooldown, empty ledger, `error` → `queued`, missing root cause, unknown id (18 tests) pins R1/R4-R6: schema vocabulary (incl. I624's source), validate-all-then-write, dedupe update-in-place, both suppression reasons, the override rule (distinct hypothesis only), expired cooldown, empty ledger, `error` → `queued`, missing root cause, unknown id. `apps/cli/tests/commands/workflow/evolution.test.ts` pins the surface: exit codes, `--json`/`--json-envelope` payloads, the suppressed-item report, and the usage-vs-payload split.
- **Docs** — `apps/cli/tests/json-envelope-inventory.test.ts:302` (99 → 103 advertising verbs), `docs/help/cmd_workflow.md`, `docs/help2/workflow.md`, `docs/help/spur-cli-matrix.md` (verb rows + counts) and `plugins/sp/skills/spur-cli/references/workflows.md` (operation table + usage block) list the four verbs; `docs/04_DESIGN.md:203` indexes the surface against the I622 design satellite.
- **Naming note** — the typed errors are `EvolutionValidationError` / `EvolutionNotFoundError` (not bare `ValidationError` / `NotFoundError`) so `packages/app`'s barrel has no generic name collision with future services; the CLI maps each to the documented `VALIDATION_FAILED` / `NOT_FOUND` code.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/evolution-service.ts:64-77` defines strict Zod input validation; `:222-230` validates every item before any write; active dedupe updates in place at `:247-252`. Fresh schema/service tests passed 18/18. |
| R2 | MET | `packages/app/src/services/evolution-service.ts:177-213` returns negative trials/root causes and cooldown state; suppression at `:286-305` allows only a distinct `overrideHypothesis`. Fresh cooldown/repeat-negative/override tests passed. |
| R3 | MET | Four flat verbs are registered at `apps/cli/src/commands/workflow/evolution.ts:72,126,173,222`, with JSON/envelope output and no new top-level noun. Envelope census remains 103 verbs and help-doc parity passes. |
| R4 | MET | `lookupMemory` at `packages/app/src/services/evolution-service.ts:177-213` implements optional filters, bounded lists, keyed-only `cooldownActive`/`cooldownUntil`, and keyless listing of every active cooldown. Tests at `packages/app/tests/services/evolution-service.test.ts:199-284` passed. |
| R5 | MET | Validation precedes all writes at `packages/app/src/services/evolution-service.ts:222-230`; the adapter's synchronous transaction wraps every batch operation (@gobing-ai/ts-db `dist/adapters/bun-sqlite.js` line 75). Per-item suppression/update/insert returns the documented triple; mixed-invalid files write zero rows. |
| R6 | MET | `packages/app/src/services/evolution-service.ts:309-345` requires negative root causes, maps `error` to queued, computes cooldown, and throws on unknown ids; `EvolutionTrialDao.recordWithStatus` at `packages/domain/src/dao/evolution-trial-dao.ts:109-133` atomically inserts trial and updates proposal. |
| R7 | MET | `apps/cli/src/commands/workflow/evolution.ts:88-105,183-193,248-270` now routes unknown status/outcome and malformed limits/cooldowns through usage exit 2 before any SQLite query; payload and unknown-id errors remain exit 1. New regression at `apps/cli/tests/commands/workflow/evolution.test.ts:207-250` passed, and all 20 CLI/parity tests passed. |
| R8 | MET | `packages/app/src/services/evolution-service.ts:39-49` includes `cross-project-aggregator`; `packages/app/tests/services/evolution-service.test.ts:61-73` passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | test | `packages/app/tests/services/evolution-service.test.ts:84-114` persists queued and dedupes re-ingest; CLI golden ingest/list produced exactly one active row for `verifyall-golden`. |
| AC-2 | MET | test | `packages/app/tests/services/evolution-service.test.ts:127-176` covers cooldown, repeat-negative, and distinct-only override; golden rejected trial appears in memory with `cooldownActive: true`. |
| AC-3 | MET | test | All four verbs emit JSON/envelope at `apps/cli/tests/commands/workflow/evolution.test.ts:50-217`; real disposable-project CLI receipt at `.spur/run/verifyall-I622-20261130T025200Z-1491-golden-*.json` proves ingest/list/trial/memory. |
| AC-4 | MET | test | `packages/app/tests/services/evolution-service.test.ts:116-125` and `apps/cli/tests/commands/workflow/evolution.test.ts:152-165` prove one invalid item writes zero rows with `VALIDATION_FAILED`. |
| AC-5 | MET | test | Empty ledger and expired cooldown cases passed at `packages/app/tests/services/evolution-service.test.ts:199-208,262-284`; post-cooldown acceptance passed at `:178-196`. |
| AC-6 | MET | test | `packages/app/tests/services/evolution-service.test.ts:98-114` and `apps/cli/tests/commands/workflow/evolution.test.ts:86-98` prove second ingest reports `updated` with refreshed timestamp and one active row. |
| AC-7 | MET | test | Mixed file failure writes zero rows at `apps/cli/tests/commands/workflow/evolution.test.ts:152-165`; keyless memory and empty-ledger behavior passed at `packages/app/tests/services/evolution-service.test.ts:199-260`. |
| AC-8 | MET | test | `apps/cli/tests/json-envelope-inventory.test.ts:301-303` asserts 103 advertising verbs; help/facade docs at `docs/help/cmd_workflow.md:475-549`, `docs/help2/workflow.md:257-320`, `docs/help/spur-cli-matrix.md:80-125`, and `plugins/sp/skills/spur-cli/references/workflows.md:123-126` list all four; help parity passes. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Three-dimensional review of the 1491 diff (16 files, +1515/−25). Every requirement and AC resolves to a `path:line` witness; the witnesses are 18 service tests, 10 CLI surface tests, the envelope census (103 verbs) and the docs/help flag parity check.

**Functional traceability** — R1-R8 MET. The service owns validation, dedupe, SIM suppression and trial recording; the four verbs only build the service from `context.getDb()` and map typed errors to `VALIDATION_FAILED` / `NOT_FOUND` / usage exit 2.

**SECUA** — no shell interpolation, DAO statements stay parameterized, three distinct failure outcomes all routed through `writeJsonError` so `--json-envelope` never silently degrades. Ingest decides from reads then applies one `adapter.batch`, so a racing duplicate trips the partial unique index and fails the whole batch instead of half-writing; `adapter.batch` replaced a drizzle `tx` bracket after a probe showed the bun:sqlite driver does not roll back an awaited callback.

**Architecture** — business logic sits in `packages/app` (ADR-021), persistence in `packages/domain` (ADR-011), and the CLI carries no rules. Zero new top-level nouns (ADR-130 / A35): the verbs join `workflow eval` / `workflow promote-*`. The two domain batch helpers keep cross-table atomicity in the DAO layer instead of leaking the adapter into the service.

**Docs** — surface docs updated in the same change: `docs/help/cmd_workflow.md`, `docs/help2/workflow.md`, `docs/help/spur-cli-matrix.md`, the `sp:spur-cli` facade reference and the `docs/04_DESIGN.md` index. `help-doc-parity` and `json-envelope-inventory` both pass.

**Findings** — P1-P3: none open. P4 (informational): delta objects stay caller-shaped JSON (no per-metric validation) by design. P4 (pre-existing, unrelated): `packages/app/tests/services/quality-gate-receipt.test.ts` times out at 5 s on this machine — reproduced identically on the clean base commit.

Disposition: **PASS** (0 P1/P2/P3 open).

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T08:52:38.242Z todo → wip (system)
- 2026-11-29T08:54:32.105Z wip → testing (system)
- 2026-11-29T08:54:34.093Z testing → done (system)

