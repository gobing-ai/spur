---
schema_version: 1
id: "H41"
name: "Workflow-owned dogfood execution, mutation admission and evidence publication"
status: done
priority: P2
tags: []
created_at: "2026-12-20T18:15:10.552Z"
updated_at: "2026-12-21T06:47:33.701Z"
---

# H41: Workflow-owned dogfood execution, mutation admission and evidence publication

## Goal

Make dev-dogfood reliable, recoverable and efficient through persisted workflow-owned control and focused evidence-grounded agent skills, while preserving existing behavior and measurable compatibility.

## Scope

- In scope: Keep the driver/testee authority boundary and execute the actual user-facing testee. Use a persisted dogfood-pipeline.yaml with dynamic step cursor and bounded per-step retry. Plan/derive semantic steps in one work item, freeze actual invocation/args and gate classification; testee execution/repair may be model work where necessary. Use the host executor and identity-pinned receipts; pause the driver before independent top-level testee execution. Testee --agent controls only the testee execution surface. No nested workflow run or automatic dispatch recursion; support existing safe step-split/observe semantics. Keep raw output/exit status, write run-scoped ledger after each step attempt, guard workspace drift, freeze tracked mirror during proof windows, stage and certify final content against the frozen plan, ledger and run identity, atomically replace each report file, then certify matching readback from both paths; aborted outcomes remain truthful. Preserve default 2, explicit retry for mutating/pipeline testees, --max-retry 0 driver-only and every current flag. Broaden command-aware mutation classification only for verified omitted modes with explicit tests; preserve legacy gate diagnostic contract. Optimize by reusing actual gate/trace evidence and not driving implement-heavy testees repeatedly.
- In scope: existing command and backing skill content refinement, acceptance evidence, fixtures, installed adapter parity, empirical cost and reliability comparison.
- Out of scope: implementation or dispatch during ideation, broad/unjustified engine changes, external mutations, new public verbs without operator permission, D67 concurrent implementation.

## Acceptance Criteria

```gherkin
Feature: Workflow-owned dogfood execution, mutation admission and evidence publication
  @core
  Scenario: R1 — Admission and execution preserve testee authority and mutation policy
    # covers: I1, I2
    Given a frozen testee invocation and explicit or omitted retry policy
    When dogfood preflight classifies the testee and selects the existing execution surface
    Then mutating testees require explicit acknowledgement and observe-only bounds driver writes while preserving testee behavior

  @core
  Scenario: R2 — Dogfood work items and retries are bounded and resumable
    # covers: I1, I2
    Given derived testee steps and a run-scoped ledger
    When success, failure, drift, interruption or retry exhaustion occurs
    Then recorded actual outcomes control bounded repairs and resume without replaying completed mutating work or attributing external changes

  @core
  Scenario: R3 — Dogfood report publication is atomic and evidence certified
    # covers: I1, I2
    Given a live ledger and partially written or malformed intermediate report
    When the workflow finalizes, aborts or resumes publication
    Then complete is committed only after the existing report validator passes with matching ledger and footer, and failed publication never claims complete

  @core
  Scenario: R4 — Dogfood skills and command retain flexible observable execution
    # covers: I3
    Given slash, skill and shell testees and existing flags
    When the updated command runs inline or through a supported executor
    Then the semantic skill supplies only scoped planning, diagnosis and repair while workflow owns guards, report publication and typed outcomes

  @core
  Scenario: R5 — Dogfood workflow cost and integrity are measured
    # covers: I4, I5
    Given pinned observe, mutate, red, interrupted and proof-window fixtures
    When baseline and candidate are executed with matched inputs
    Then measured model calls, gate invocations, elapsed, cost where observed, ledger integrity and recovery results are recorded with no false complete


  @core
  Scenario: R6 — Legacy dev-dogfood behavior and baseline are frozen before migration
    # covers: I4, I5
    Given the existing direct command and representative healthy, failure and recovery fixtures
    When the baseline is captured before workflow changes
    Then the pinned fixture matrix, actual observed results, command/adapter identity and available metrics are reproducible
    And current implementation seams and expected outcomes are recorded for the candidate comparison

  @core
  Scenario: R7 — Known mutating review and repair testees require acknowledgement
    # covers: I2, I3
    Given review-session auto or triage, review triage, fixall or fixgha testees including installed aliases
    When dogfood admission runs without an explicit retry policy
    Then the gate refuses with exit 2 and explains that observe-only bounds driver mutation only
    And acknowledgement permits the testee with advisory while report-only and near-match inputs retain their existing behavior

```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1655 | Recognize mutating dogfood testee commands and triage modes | done |
| 1641 | Validate dogfood workflow parity, failure recovery and measured cost | done |
| 1638 | Freeze dogfood baseline, admission and ledger contracts | done |
| 1639 | Compose dogfood workflow and guarded ledger publication | done |
| 1640 | Refine dev-dogfood command and semantic driver skills | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-20T20:43:03.978Z backlog → active (system)
- 2026-12-21T06:47:31.487Z active → verifying (system)
- 2026-12-21T06:47:33.701Z verifying → done (system)

