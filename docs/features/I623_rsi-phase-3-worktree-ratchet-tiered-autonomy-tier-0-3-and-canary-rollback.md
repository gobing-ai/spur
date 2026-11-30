---
schema_version: 1
id: "I623"
name: "RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0-3), and Canary Rollback"
status: done
priority: P2
tags: []
created_at: "2026-11-29T06:30:49.551Z"
updated_at: "2026-11-30T08:43:21.611Z"
---

# I623: RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0-3), and Canary Rollback

## Goal

Close Spur's Recursive Self-Improvement loop safely with a scheduled, budget-bounded worktree ratchet (`config/workflows/rsi-loop.yaml`), a 4-tier blast-radius autonomy policy (Tier 0–3), and a Canary Watch with automatic snapshot rollback on live regression.

## Scope

### In Scope
- Author `config/workflows/rsi-loop.yaml` scheduled via `spur self serve` (`bootstrap.scheduler.jobs` + `JobWorkerService` + `job.await` `wait: daemon`) with single-flight locking, default nightly cap (3 trials / $2 USD / 20 min), and 72-hour per-surface cooldown.
- Implement detached worktree mutate → deterministic replay → Golden/Holdout Pareto eval ratchet reusing `spur workflow eval` and `worktree-lane-service.ts`.
- Enforce Tier 0–3 autonomy policy in `packages/app`:
  - Tier 0 (mechanical): auto-apply budget baselines, stale candidate resolution, `decision.outcome` backfills.
  - Tier 1 (local `.spur/` rules, workflows, decisions, context): auto-promote on Pareto PASS + open Canary Watch window (next N runs or 48h).
  - Tier 2 (shared `config/`, `plugins/sp/`, `packages/app/`): auto-open PR / Spur task with attached eval receipt for operator 1-click merge.
  - Tier 3 (security/auth rules, `tripwire.ts`, `packages/config` schema invariants, `.github/workflows/`, `99_PROJECT_CONSTITUTION.md`): hard-blocked from RSI mutation.
- Implement Canary Watch + automatic pre-mutation snapshot rollback + `evolution.rollback` EventBus event + SIM negative-trial logging on regression.
- Keep all Phase 3 surfaces under existing Spur CLI nouns (`workflow`, `self`, `history`, `rule`, `decision`) without adding any new top-level CLI noun (ADR-130).

### Out of Scope
- Cross-project gateway aggregation and GEPA reflective skill optimization (owned by **I624**).
- Autonomous edits to Tier-3 protected invariants.
- Any new top-level CLI noun (ADR-130).

## Acceptance Criteria

```gherkin
Feature: I623 — RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0-3), and Canary Rollback

  @core
  Scenario: R1 — Tier 0-3 autonomy policy classifies surfaces and hard-blocks Tier 3 protected invariants
    # covers: I3
    Given a queued evolution proposal targeting a repository path
    When the autonomy policy evaluator classifies the targetPath
    Then Tier 3 protected paths including security/auth rules, tripwire.ts, packages/config schema invariants, .github/workflows/, and docs/99_PROJECT_CONSTITUTION.md are hard-blocked from mutation with a recorded refusal
    And Tier 0 mechanical targets, Tier 1 local .spur/ overrides, and Tier 2 shared config/, plugins/sp/, and packages/app/ paths route to their declared promotion handlers

  @core
  Scenario: R2 — Detached worktree ratchet mutates, replays, and Pareto-evaluates candidates in isolation
    # covers: I2
    Given a queued Tier 1 or Tier 2 evolution proposal passing SIM cooldown lookup
    When the ratchet runner executes the candidate inside a detached git worktree
    Then it applies the mutation in the worktree, runs deterministic replay and tuning/holdout Pareto evaluation via spur workflow eval and promote-evaluate, and discards the worktree on failure without touching the live working tree
    And a rejected trial is recorded in evolution_trials with its negative root cause and cooldown

  @core
  Scenario: R3 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
    # covers: I3, I4
    Given a candidate mutation that passes deterministic replay, ADR-115 lint, and holdout Pareto dominance
    When the promotion handler applies the winning candidate
    Then a Tier 1 candidate snapshots the pre-mutation .spur/ target, writes the override, and opens a Canary Watch window for the next N runs or 48 hours
    And a Tier 2 candidate leaves shared files untouched on main and opens a Git PR or Spur task carrying the attached Pareto eval receipt

  @core
  Scenario: R4 — Canary Watch automatically rolls back regressed Tier 1 overrides and emits evolution.rollback
    # covers: I4
    Given an active Tier 1 Canary Watch whose live cohort regresses verifiedRate or trips operational tripwires above baseline
    When the Canary Watch evaluator settles the window on history.refresh or workflow completion
    Then the pre-mutation snapshot is restored to .spur/ automatically
    And an evolution.rollback event is emitted on the EventBus and a reverted negative trial with a 72-hour cooldown is recorded in evolution_trials

  @core
  Scenario: R5 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns
    # covers: I1, I5
    Given config/workflows/rsi-loop.yaml registered under bootstrap.scheduler.jobs on spur self serve
    When the nightly RSI loop executes
    Then it enforces single-flight locking, default caps of 3 trials, 2 USD, and 20 minutes wall-clock, and 72-hour per-surface cooldowns
    And spur workflow validate config/workflows/rsi-loop.yaml passes with zero errors and no new top-level CLI noun is added

  @edge
  Scenario: R6 — Nightly RSI loop stops cleanly when trial, cost, or wall-clock cap is reached
    # covers: I1
    Given an active rsi-loop.yaml cycle that reaches its configured maxTrials, maxUsd, or maxWallClockMs budget mid-run
    When the loop checks its remaining budget before dequeuing the next proposal
    Then it terminates cleanly without starting another trial and records remaining queued proposals untouched for the next cycle

  @edge
  Scenario: R7 — Healthy Canary Watch window locks the promoted baseline without rollback
    # covers: I4
    Given an active Tier 1 Canary Watch whose live cohort completes N runs or 48 hours with zero invariant regressions
    When the Canary Watch evaluator closes the window
    Then the snapshot is retired, the proposal transitions to promoted, and a positive trial record is persisted in evolution_trials
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1495 | Canary Watch settlement, automatic snapshot rollback, and evolution.rollback EventBus wiring | done |
| 1496 | Scheduled rsi-loop.yaml workflow with single-flight locking and nightly budget caps | done |
| 1493 | Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard | done |
| 1494 | Detached worktree ratchet runner with deterministic replay, Pareto eval, and Tier 1-2 dispatch | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-11-29T06:49:41.362Z moved L3 → I623 (system)
- 2026-11-30T03:06:42.050Z backlog → active (system)
- 2026-11-30T03:49:16.008Z active → verifying (system)
- 2026-11-30T08:43:21.611Z verifying → done (system)

