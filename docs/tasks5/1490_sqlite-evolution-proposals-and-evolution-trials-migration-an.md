---
schema_version: 1
name: SQLite evolution_proposals and evolution_trials migration and domain DAOs
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.318Z
updated_at: "2026-11-29T06:59:06.397Z"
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

### Requirements

- [ ] R1. Add SQLite migration `drizzle/0059_spur_cli_evolution_ledger.sql` creating `evolution_proposals` (id, source, finding_key, target_surface, target_path, autonomy_tier, hypothesis, expected_delta_json, status, cooldown_until, evidence_ref, created_at, updated_at) and `evolution_trials` (id, proposal_id FK cascade, run_id, measured_delta_json, outcome, negative_root_cause, created_at) with dedupe and cooldown indexes.
- [ ] R2. Implement `EvolutionProposalDao` and `EvolutionTrialDao` in `packages/domain/src/dao/` extending `BaseDao` over `@gobing-ai/ts-db`, plus schema exports in `packages/domain/src/schema/` and migration registration in `packages/domain/src/migrations.ts`.
- [ ] R3. Enforce valid enum/tier constraints and foreign-key integrity in DAO tests using in-memory SQLite, keeping offline migration verification (`A331`) green.

### Acceptance Criteria

- [ ] AC1 — SQLite migration and DAOs persist typed evolution proposals and trial outcomes
- [ ] AC2 — Proposal ingestion fails closed on malformed JSON or missing required fields

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Follow ADR-011 (`packages/domain` as sole `@gobing-ai/ts-db` consumer) with next 4-digit migration prefix `0059` after `0058_spur_cli_resource_leases.sql`.
- **Rejected alternative:** Storing proposals in flat `.spur/evolution/*.jsonl` files — rejected because atomic dedupe, cooldown queries, and Board DB browser visibility (`G631`) require SQLite.
- **Invariants:** `evolution_trials.proposal_id` references `evolution_proposals(id)` with `ON DELETE CASCADE`; `autonomy_tier` is bounded to `0..3`; all timestamps are RFC3339 UTC strings.

### Plan

1. Author `drizzle/0059_spur_cli_evolution_ledger.sql` and register it in `packages/domain/src/migrations.ts`.
2. Add Drizzle table definitions and typed row/insert interfaces in `packages/domain/src/schema/evolution.ts` and re-export from `packages/domain/src/schema/index.ts`.
3. Implement `EvolutionProposalDao` and `EvolutionTrialDao` in `packages/domain/src/dao/` with CRUD, active `(finding_key, target_path)` lookup, and negative-trial/cooldown queries.
4. Add in-memory SQLite unit tests under `packages/domain/tests/` covering CRUD, FK cascade, dedupe lookup, and offline migration check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
