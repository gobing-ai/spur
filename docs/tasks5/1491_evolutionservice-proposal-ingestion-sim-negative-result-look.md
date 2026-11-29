---
schema_version: 1
name: EvolutionService proposal ingestion, SIM negative-result lookup, and spur workflow ledger verbs
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.320Z
updated_at: "2026-11-29T08:07:00.515Z"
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

- [ ] R1. Implement `EvolutionService` in `packages/app/src/services/evolution-service.ts` with strict Zod validation (`evolutionProposalInputSchema`), deterministic deduplication on active `(findingKey, targetPath)`, and fail-closed rejection on malformed payloads.
- [ ] R2. Implement `lookupMemory({ findingKey, targetPath, now })` returning prior negative trials (`rejected` | `reverted` | `error`), root causes, and active `cooldownUntil` status; suppress duplicate/cooled-down proposals during ingestion unless an explicit new hypothesis overrides.
- [ ] R3. Register four flat two-level CLI verbs under `spur workflow` (`proposals`, `proposal-ingest`, `memory`, `trial-record`) supporting `--json` and `--json-envelope` without adding any new top-level CLI noun (ADR-130, A35).

- [ ] R4. (Refine 2026-11-28, supersedes R2's signature) `lookupMemory({ findingKey?, targetPath?, now, limit = 200 })` → `{ negativeTrials[], cooldowns[{findingKey, targetPath, cooldownUntil}], cooldownActive, cooldownUntil }`. `cooldownActive`/`cooldownUntil` are meaningful only when both keys are given. With no keys the call lists every active cooldown and the newest negative trials.
- [ ] R5. (Refine 2026-11-28) `ingestProposals(items, { now })` validates every item with `evolutionProposalInputSchema` before any write.
  - Any invalid item → `ValidationError` naming the item index and field; zero rows.
  - Valid items write in one transaction. Per item: SIM suppression (`sim-cooldown` / `sim-repeat-negative`, bypassed only by `overrideHypothesis: true` with a hypothesis that differs from every prior negative one), else update in place of the active row (`evidenceRef`, `updatedAt`), else insert `queued`.
  - Returns `{ inserted[], updated[], suppressed[{findingKey, targetPath, reason}] }`. Suppressed items are not persisted.
- [ ] R6. (Refine 2026-11-28) `recordTrial({ proposalId, outcome, measuredDelta, rootCause?, cooldownHours?, runId?, now })` runs in one transaction.
  - `rootCause` is required for `rejected|reverted|error`.
  - Proposal status follows the outcome (`promoted`, `pr-opened`, `rejected`, `reverted`); `error` returns it to `queued`.
  - `cooldownHours` sets `cooldownUntil = now + h`. An unknown proposal id → `NotFoundError`.
- [ ] R7. (Refine 2026-11-28) Exit codes: usage errors (missing `--file`, bad flag) exit 2; payload or schema failures and unknown ids exit 1 with a `VALIDATION_FAILED`/`NOT_FOUND` JSON error. Every verb supports `--json` and `--json-envelope`.

- [ ] R8. (Refine 2026-11-29, cross-task from I624 1497) The `evolutionProposalInputSchema` `source` enum accepts `'cross-project-aggregator'`, with a schema test case.

### Acceptance Criteria

- [ ] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [ ] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [ ] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output
- [ ] AC4 — Proposal ingestion fails closed on malformed JSON or missing required fields
- [ ] AC5 — SIM lookup handles empty ledger and expired cooldowns cleanly

- [ ] AC6 — (Refine 2026-11-28, scopes AC1 to ingestion) Ingesting the same payload twice yields one active row per `(findingKey, targetPath)`: the second run reports it under `updated` with a refreshed `updatedAt`
- [ ] AC7 — (Refine 2026-11-28) A file with one invalid item among valid ones exits 1 and writes zero rows; `spur workflow memory --json` with no filters lists every active cooldown and returns `[]` lists on an empty ledger
- [ ] AC8 — (Refine 2026-11-28) `apps/cli/tests/json-envelope-inventory.test.ts` counts 103 advertising verbs, and the facade reference and help pages list the four verbs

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
