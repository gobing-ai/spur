---
schema_version: 1
id: "I621"
name: "RSI Phase 1: Eval and Measurement Spine"
status: done
priority: P2
tags: []
created_at: "2026-11-29T06:30:18.719Z"
updated_at: "2026-11-30T02:45:38.088Z"
---

# I621: RSI Phase 1: Eval and Measurement Spine

## Goal

Establish a trustworthy, anti-overfitting evaluation and measurement spine for Spur so subsequent automatic Recursive Self-Improvement (RSI) loops can reliably distinguish genuine harness improvements from regressions across quality, speed, cost, and decision accuracy — using existing Spur CLI nouns and SQLite persistence without introducing new top-level commands.

## Scope

### In Scope
- Expand `config/templates/pipeline-eval/` from 1 minimal fixture to a stratified 8–12 fixture Golden Eval suite partitioned 70/30 into tuning vs. held-out validation fixtures (`spur workflow eval` honors `--split tuning|holdout|all`).
- Upgrade `spur workflow promote-evaluate` from `agentRunCount`-only comparison to a multi-objective Pareto dominance gate across `verifiedRate`, `verifiedWithoutCorrectionRate`, `wallClockMs`, `tokenCostUsd`, and holdout pass rate with strict zero-regression invariants.
- Populate numeric `tokenCostUsd` and `wallClockMs` ceilings in `config/pipeline-budgets.json` and enforce `spur workflow cost --budget` inside `spur-check-feature`.
- Evaluate and resolve the 4 pending `verdict: null` candidates in `config/workflow-candidates.json` (`task-pipeline-triage-lanes`, `check-dedup-task-pipeline`, `wrapup-drift-probe`, `idea-pipeline-guard-legibility`) before their 2026-12-24 deadline.
- Wire `decision.outcome` ground-truth logging for the four measurable catalog decisions — `failure-class`, `idea-recommendation`, `anatomy-validation-verdict`, and `executor-failure-class` — so `spur decision status --reliability` reports real accuracy. `maker-liveness` is excluded by its no-event probe design; `gate-evidence` and `needs-design` remain deferred until independent ground truth exists.
- Keep all surface additions inside existing CLI nouns (`workflow`, `history`, `rule`, `decision`, `self`) and `.spur/spur.db` (ADR-130).

### Out of Scope
- Typed proposal queue and Self-Improvement Memory (SIM) SQLite tables/DAOs (filed as follow-up feature **I622**).
- Automated nightly RSI loop (`rsi-loop.yaml`), detached worktree mutation ratchet, Tier 0–3 autonomy enforcement, and Canary Watch automatic rollback (filed as follow-up feature **I623**).
- Cross-project failure-signature aggregation across `~/.config/spur/projects.json` and GEPA reflective skill tuning (filed as follow-up feature **I624**).
- Any new top-level CLI noun (e.g., `spur evolve`), external SaaS eval service, or model weight fine-tuning.

## Acceptance Criteria

```gherkin
Feature: I621 — RSI Phase 1: Eval and Measurement Spine

  @core
  Scenario: R1 — Golden Eval suite ships 8 to 12 stratified fixtures split 70/30 into tuning and holdout
    # covers: I1
    Given the eval fixture directory "config/templates/pipeline-eval/"
    When the fixture manifest and templates are inspected via "spur workflow eval --dry-run --json"
    Then between 8 and 12 stratified fixture templates are registered covering fast-lane, standard, bug-fix, refactor, red-gate recovery, safety-lane, and ambiguous-spec categories
    And approximately 70 percent of fixtures are labeled split "tuning" and approximately 30 percent are labeled split "holdout"
    And "spur workflow eval --split tuning --dry-run --json" selects only tuning fixtures while "--split holdout" selects only holdout fixtures

  @core
  Scenario: R2 — Pareto promotion evaluation gates on multi-objective dominance with zero-regression invariants
    # covers: I2
    Given a workflow candidate with recorded baseline and candidate metrics for verifiedRate, verifiedWithoutCorrectionRate, wallClockMs, tokenCostUsd, and holdoutPassRate
    When "spur workflow promote-evaluate <id> --json" evaluates the candidate
    Then the candidate receives verdict "promote" only when verifiedRate and holdoutPassRate do not regress, zero new boundary or ADR-115 errors occur, no tracked metric regresses beyond tolerance, and at least one target objective strictly improves
    And a candidate that lowers agentRunCount while regressing verifiedRate or holdoutPassRate receives verdict "delete" with the failing invariant named in the report

  @core
  Scenario: R3 — Pipeline budgets populate and enforce numeric tokenCostUsd and wallClockMs ceilings
    # covers: I3
    Given "config/pipeline-budgets.json" defines per-pipeline modelQueries, wallClockMs, and tokenCostUsd ceilings
    When "spur workflow cost --budget config/pipeline-budgets.json --json" runs as part of "spur-check-feature"
    Then measured workflows with real terminal runs are checked against both wallClockMs and tokenCostUsd ceilings
    And any ceiling breach or silent numeric raise without a same-commit decision record causes the gate to exit non-zero naming the offending pipeline and metric

  @core
  Scenario: R4 — Pending workflow candidates in workflow-candidates.json are evaluated and resolved before deadline
    # covers: I4
    Given the four pending candidates in "config/workflow-candidates.json" with deadline "2026-12-24"
    When each candidate is evaluated with "spur workflow promote-evaluate <id> --json" and resolved with "spur workflow promote-resolve <id>"
    Then none of the four candidates remain with verdict null
    And "spur workflow promote-check --json" exits zero with zero overdue or unresolved candidate findings

  @core
  Scenario: R5 — Measurable catalog decisions emit ground-truth decision.outcome events for reliability scoring
    # covers: I5
    Given the four measurable catalog decisions "failure-class", "idea-recommendation", "anatomy-validation-verdict", and "executor-failure-class"
    When a workflow or service completes the downstream step governed by each measurable catalog decision
    Then a corresponding "decision.outcome" event is persisted with the decision correlation id and observed ground-truth outcome
    And "spur decision status --reliability --json" reports non-null accuracy metrics once outcomes are recorded for the relevant accepted or fallback samples

  @core
  Scenario: R6 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage
    # covers: I6
    Given the Spur CLI command registry and database schema
    When "spur --help" is inspected after Phase 1 lands
    Then no new top-level CLI noun is added
    And all eval, promotion, budget, and decision-outcome capabilities are exposed through existing "workflow", "decision", "history", "rule", or "self" subcommands backed by ".spur/spur.db"

  @edge
  Scenario: R7 — Pareto promote-evaluate handles incomplete or zero-run history without false promotion
    # covers: I2
    Given a workflow candidate whose candidate or baseline cohort has zero terminal runs or missing holdout eval records
    When "spur workflow promote-evaluate <id> --json" runs
    Then the evaluator refuses to emit verdict "promote"
    And the JSON output names the missing metric evidence instead of treating null values as zero

  @edge
  Scenario: R8 — Budget gate fails closed on malformed budget entries while tolerating unmeasured workflows
    # covers: I3
    Given a workflow entry in "config/pipeline-budgets.json" whose measured run count is zero
    When "spur workflow cost --budget config/pipeline-budgets.json --json" runs
    Then an unmeasured workflow does not fail on missing runtime samples
    And a malformed or negative numeric ceiling in the budget file exits non-zero with a schema error
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1489 | Catalog-wide decision.outcome ground-truth logging for reliability scoring | done |
| 1486 | Stratified Golden Eval fixture suite and --split support for spur workflow eval | done |
| 1487 | Multi-objective Pareto promotion gate for spur workflow promote-evaluate | done |
| 1488 | Enforce numeric tokenCostUsd and wallClockMs budgets and resolve pending workflow candidates | done |
<!-- END AUTO-GENERATED -->

## Notes

- **2026-11-30 — R5 scope amended with operator approval.** I621 now covers the four catalog decisions with independent, measurable ground truth: `failure-class`, `idea-recommendation`, `anatomy-validation-verdict`, and `executor-failure-class`. `maker-liveness` is excluded because its catalog probe intentionally emits no decision log or `decision.*` event. `gate-evidence` and `needs-design` remain deferred until an independent settlement signal exists; the routing caused by a decision is not independent evidence. This scope correction does not waive any test, verdict, or shippable gate.

## History

- 2026-11-29T06:49:41.362Z moved L1 → I621 (system)
- 2026-11-29T09:04:20.560Z backlog → active (system)
- 2026-11-29T20:43:06.213Z active → verifying (system)
- 2026-11-30T02:45:38.088Z verifying → done (system)

