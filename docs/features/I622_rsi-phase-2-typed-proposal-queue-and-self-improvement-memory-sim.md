---
schema_version: 1
id: "I622"
name: "RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory (SIM)"
status: done
priority: P2
tags: []
created_at: "2026-11-29T06:30:37.796Z"
updated_at: "2026-11-29T09:56:29.699Z"
---

# I622: RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory (SIM)

## Goal

Replace prose-only handoffs between `history-anatomy`, `spur-doctor`, and `spur-composer` with a machine-readable SQLite proposal queue and Self-Improvement Memory (SIM) ledger so Spur records hypotheses, expected vs. measured deltas, and negative/reverted trials — preventing oscillation and repeated dead ends in autonomous RSI loops.

## Scope

### In Scope
- SQLite migration + DAOs (`packages/domain`) for `evolution_proposals` and `evolution_trials` in `.spur/spur.db`, storing `source`, `findingKey`, `targetSurface`, `targetPath`, `autonomyTier`, `hypothesis`, `expectedDelta`, `measuredDelta`, `status`, `cooldownUntil`, and negative-result root causes.
- Emit structured JSON proposals alongside Markdown from `history-anatomy` and `spur-doctor` into the proposal queue with deterministic deduplication on `(findingKey, targetPath)`.
- Add Self-Improvement Memory (SIM) negative-result lookup before proposing so rejected or rolled-back mutations (or surfaces inside an active `cooldownUntil` window) are never blindly retried.
- Expose read/query inspection and proposal/trial recording under existing `spur workflow` / `spur history` `--json` surfaces (no new top-level CLI noun).

### Out of Scope
- Autonomous mutation execution, worktree ratchet, and canary rollback (owned by **I623**).
- Cross-project aggregation and GEPA skill tuning (owned by **I624**).
- Any new top-level CLI noun (ADR-130).

## Acceptance Criteria

```gherkin
Feature: I622 — RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory (SIM)

  @core
  Scenario: R1 — SQLite migration and DAOs persist typed evolution proposals and trial outcomes
    # covers: I1
    Given a migrated ".spur/spur.db" database including the evolution ledger migration
    When a proposal and an associated trial outcome are persisted through the evolution DAOs
    Then "evolution_proposals" stores source, findingKey, targetSurface, targetPath, autonomyTier, hypothesis, expectedDelta, status, and cooldownUntil
    And "evolution_trials" stores proposalId, measuredDelta, outcome, negativeRootCause, and timestamps linked by foreign key to the proposal

  @core
  Scenario: R2 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
    # covers: I2
    Given a history-anatomy run or spur-doctor reflection pass over diagnostic findings
    When structured proposals are emitted alongside the human-readable Markdown report and ingested into the proposal queue
    Then each valid proposal is persisted in "evolution_proposals" with its source, findingKey, targetSurface, targetPath, and hypothesis
    And re-emitting a proposal with an existing active "(findingKey, targetPath)" key updates or deduplicates the existing row instead of inserting a duplicate

  @core
  Scenario: R3 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
    # covers: I3
    Given a target "(findingKey, targetPath)" with a prior rejected or reverted trial or an active cooldownUntil timestamp in "evolution_trials" and "evolution_proposals"
    When the SIM lookup service is queried before emitting or queueing a new proposal for that target
    Then the lookup returns the prior negative trials, root causes, and active cooldown state
    And proposal ingestion refuses or suppresses a duplicate proposal during cooldown unless an explicit new hypothesis overrides it

  @core
  Scenario: R4 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output
    # covers: I4
    Given proposals and trial records stored in ".spur/spur.db"
    When the operator or an agent queries proposals, trials, or SIM memory via existing "spur workflow" or "spur history" subcommands with "--json"
    Then deterministic machine-readable JSON is returned matching the SQLite ledger
    And "spur --help" contains no new top-level CLI noun

  @edge
  Scenario: R5 — Proposal ingestion fails closed on malformed JSON or missing required fields
    # covers: I1, I2
    Given a candidate proposal payload missing findingKey, targetPath, or hypothesis or carrying an invalid autonomyTier
    When the proposal ingestion service validates the payload
    Then validation fails closed with a typed schema error and writes zero rows to "evolution_proposals"

  @edge
  Scenario: R6 — SIM lookup handles empty ledger and expired cooldowns cleanly
    # covers: I3
    Given a fresh database with zero evolution_trials or a prior trial whose cooldownUntil timestamp is in the past
    When the SIM lookup service is queried for a "(findingKey, targetPath)" pair
    Then lookup returns an empty negative-trial list or cooldownActive false and permits queueing a fresh proposal
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1492 | Dual Markdown+JSON proposal emission and SIM lookup in history-anatomy and spur-doctor | done |
| 1491 | EvolutionService proposal ingestion, SIM negative-result lookup, and spur workflow ledger verbs | done |
| 1490 | SQLite evolution_proposals and evolution_trials migration and domain DAOs | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-11-29T06:49:41.362Z moved L2 → I622 (system)
- 2026-11-29T08:27:50.057Z backlog → active (system)
- 2026-11-29T09:43:33.190Z active → verifying (system)
- 2026-11-29T09:56:29.699Z verifying → done (system)

