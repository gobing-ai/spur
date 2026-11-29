---
schema_version: 1
name: EvolutionService proposal ingestion, SIM negative-result lookup, and spur workflow ledger verbs
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.320Z
updated_at: "2026-11-29T07:00:18.275Z"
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

### Requirements

- [ ] R1. Implement `EvolutionService` in `packages/app/src/services/evolution-service.ts` with strict Zod validation (`evolutionProposalInputSchema`), deterministic deduplication on active `(findingKey, targetPath)`, and fail-closed rejection on malformed payloads.
- [ ] R2. Implement `lookupMemory({ findingKey, targetPath, now })` returning prior negative trials (`rejected` | `reverted` | `error`), root causes, and active `cooldownUntil` status; suppress duplicate/cooled-down proposals during ingestion unless an explicit new hypothesis overrides.
- [ ] R3. Register four flat two-level CLI verbs under `spur workflow` (`proposals`, `proposal-ingest`, `memory`, `trial-record`) supporting `--json` and `--json-envelope` without adding any new top-level CLI noun (ADR-130, A35).

### Acceptance Criteria

- [ ] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [ ] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [ ] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output
- [ ] AC4 — Proposal ingestion fails closed on malformed JSON or missing required fields
- [ ] AC5 — SIM lookup handles empty ledger and expired cooldowns cleanly

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Keep all business logic (validation, dedupe, SIM cooldown suppression, trial recording) in `packages/app/src/services/evolution-service.ts` and wire thin Commander wrappers in `apps/cli/src/commands/workflow/` (ADR-021).
- **Rejected alternative:** Adding a new top-level `spur evolve` noun — rejected per ADR-130 and A35 surface restraint.
- **Invariants:** Invalid payloads write zero rows; empty ledger or expired cooldown returns `cooldownActive: false` and permits fresh proposals; `trial-record` atomically inserts the trial and updates proposal status/cooldown.

### Plan

1. Author `packages/app/src/services/evolution-service.ts` with Zod schemas, `ingestProposals`, `listProposals`, `lookupMemory`, and `recordTrial`.
2. Export `EvolutionService` from `packages/app/src/index.ts`.
3. Add thin CLI verb registrations (`proposals`, `proposal-ingest`, `memory`, `trial-record`) under `apps/cli/src/commands/workflow/` and wire them in `apps/cli/src/commands/workflow/index.ts`.
4. Add unit tests in `packages/app/tests/services/evolution-service.test.ts` and CLI tests in `apps/cli/tests/commands/workflow/` covering valid ingestion, dedupe, malformed payload fail-closed, SIM cooldown suppression, expired cooldown, and `--json` output.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
