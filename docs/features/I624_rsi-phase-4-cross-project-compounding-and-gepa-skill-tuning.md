---
schema_version: 1
id: "I624"
name: "RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning"
status: done
priority: P2
tags: []
created_at: "2026-11-29T06:30:54.699Z"
updated_at: "2026-11-30T19:04:37.808Z"
---

# I624: RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning

## Goal

Scale Spur's RSI capability across all registered local projects by aggregating recurring failure signatures at the gateway daemon level and running GEPA-style reflective prompt/skill optimization to produce eval-verified Tier-2 PRs for shared Spur skills and workflows.

## Scope

### In Scope
- Gateway-level (`spur self serve --gateway`) local-first cross-project aggregation of anonymized failure signatures, `verified-outcome` regressions, and rule/decision traces across all local projects in `~/.config/spur/projects.json`.
- Reflective GEPA-style prompt and skill optimizer targeting `plugins/sp/skills/` using multi-project raw failure traces and SIM negative memory.
- Automatic Tier-2 PR generation (or Spur task fallback when offline) against `spur-new` whenever a failure signature recurs across >=2 projects and a candidate skill/workflow patch passes held-out Pareto evaluation with an attached eval receipt.
- Keep all Phase 4 surfaces under existing Spur CLI nouns (`projects`, `workflow`, `self`, `history`) with zero new top-level CLI nouns (ADR-130).

### Out of Scope
- Auto-merging Tier-2 shared `plugins/sp/` or `config/` changes without operator review.
- Cloud/multi-tenant telemetry upload (strictly local-first across the operator's registered projects).
- Any new top-level CLI noun (ADR-130).

## Acceptance Criteria

```gherkin
Feature: I624 — RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning

  @core
  Scenario: R1 — Gateway cross-project aggregator collects anonymized failure signatures across registered local projects
    # covers: I1, I4
    Given multiple local projects registered in "~/.config/spur/projects.json" with SQLite traces and verified-outcome records
    When the cross-project aggregator runs under the gateway or existing "spur projects" CLI verb with "--json"
    Then it aggregates anonymized failure signatures, verified-outcome regressions, and rule/decision traces locally without uploading telemetry
    And signatures recurring across at least two distinct projects are flagged as cross-project candidates with redacted project-specific paths and secrets

  @core
  Scenario: R2 — Reflective GEPA skill optimizer synthesizes minimal task-agnostic patches from multi-project traces and SIM memory
    # covers: I2
    Given a cross-project failure signature backed by raw multi-project failure traces and prior SIM negative trials
    When the GEPA reflective optimizer targets a shared skill under "plugins/sp/skills/"
    Then it inspects the raw failure traces and SIM negative memory to draft a minimal, task-agnostic skill patch without repeating rejected edits
    And the candidate patch passes skill-structure and plugin-smoke validation before entering live holdout evaluation

  @core
  Scenario: R3 — Cross-project Pareto winners open Tier-2 PRs or tasks against spur-new with attached holdout eval receipts
    # covers: I3
    Given a candidate shared skill or workflow patch for a failure signature recurring across at least two projects
    When the candidate passes detached-worktree tuning and held-out Pareto evaluation
    Then a Tier-2 Git PR (or Spur task when offline) is opened against "spur-new" attaching the anonymized cross-project evidence and Pareto holdout eval receipt
    And the shared branch is never auto-merged without operator approval

  @core
  Scenario: R4 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution
    # covers: I4
    Given the Spur CLI command registry and gateway server
    When Phase 4 commands and endpoints are inspected via "spur --help"
    Then no new top-level CLI noun is added and all cross-project aggregation and GEPA optimization surfaces live under existing "projects", "workflow", "self", or "history" commands
    And zero external cloud telemetry endpoints are contacted

  @edge
  Scenario: R5 — Cross-project aggregator tolerates missing, unmigrated, or locked project databases
    # covers: I1
    Given "~/.config/spur/projects.json" contains one unreachable or unmigrated project alongside two healthy local projects
    When the cross-project aggregator runs
    Then it skips the unhealthy project with a structured warning in the JSON output and still completes aggregation across the healthy projects

  @edge
  Scenario: R6 — Single-project failure signatures do not trigger upstream Tier-2 PRs
    # covers: I3
    Given a failure signature observed in only one registered project
    When the cross-project compounding gate evaluates candidate promotion
    Then the signature stays scoped to that project's local Tier-1/project loop and does not open a Tier-2 PR against "spur-new"
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1499 | Cross-project Tier-2 PR factory against spur-new with holdout eval receipts | done |
| 1497 | Cross-project anonymized failure-signature aggregator and spur projects signals verb | done |
| 1498 | Reflective GEPA skill and prompt optimizer with structural and Pareto pre-gates | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-11-29T06:49:41.362Z moved L4 → I624 (system)
- 2026-11-30T03:43:08.124Z backlog → active (system)
- 2026-11-30T19:04:36.044Z active → verifying (system)
- 2026-11-30T19:04:37.808Z verifying → done (system)

