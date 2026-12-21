---
schema_version: 1
id: "D67"
name: "Workflow-owned standalone verification and bounded remediation"
status: done
priority: P2
tags: []
created_at: "2026-12-20T08:24:51.911Z"
updated_at: "2026-12-21T07:14:03.198Z"
---

# D67: Workflow-owned standalone verification and bounded remediation

## Goal

Make standalone task verification reliable, evidence-grounded and efficient by having a persisted workflow enforce the verification lifecycle and by focusing model work on semantic review and repair. Preserve existing command behavior and measurable compatibility.

## Scope

- In scope: canonical verification workflow, inline/subprocess executor parity, current command selectors and policies, shared evidence certification, bounded repairs, gate freshness, safe recording and shippability, batch coordination, and observable repeatable performance and correctness comparisons.
- In scope: confirm shared operation seams and propose narrowly justified workflow or engine improvements, preserving existing task-pipeline contracts.
- Out of scope: production implementation or dispatch during ideation, new public CLI verbs, unrestricted engine restructuring, expanding unrelated task requirements, or bypassing checks.

## Acceptance Criteria

```gherkin
Feature: Workflow-owned standalone verification and bounded remediation
  @core
  Scenario: R1 — Standalone verification runs through a persisted workflow
    # covers: I1, I2
    Given a task and the existing verification command
    When verification runs on the host or a selected subprocess
    Then the workflow owns preflight, evidence collection, review, certification, remediation, recording, and handoff
    And semantic review is consolidated into one model work item per unchanged review attempt

  @core
  Scenario: R2 — Command modes preserve existing verification behavior
    # covers: I3
    Given the existing selectors, flags, task statuses, batch and pipeline entry points
    When each supported mode is exercised
    Then a repeatable compatibility matrix proves equivalent flag parsing, target scoping, executor selection, transition and report behavior
    And terminal re-audits do not reopen tasks

  @core
  Scenario: R3 — Certification rejects invalid or stale proof
    # covers: I2, I4
    Given current task criteria and run-bound evidence
    When missing, stale, foreign, fabricated, duplicate or invalid evidence is submitted
    Then the shared deterministic certifier blocks unsupported PASS and records the reason
    And valid proof yields a canonical verdict and equivalent Testing projection

  @core
  Scenario: R4 — Fix policies govern bounded recovery before final verdict
    # covers: I4, I5
    Given a known failing gate or preliminary non-PASS verdict
    When verification executes with none, blockers-first or all remediation
    Then the selected policy controls authorized fixes and targeted checks before final certification
    And unchanged failed attempts, exhausted retries, interruptions and permission blockers produce inspectable non-PASS outcomes

  @core
  Scenario: R5 — Task completion and feature shippability are guarded and deduplicated
    # covers: I2, I3, I5
    Given a standalone or batch run with task and feature gate receipts
    When final certification, recording and next routing occur
    Then the task transition consumes current PASS evidence and feature readiness uses the strict feature check
    And stale or missing receipts are refreshed once per applicable tree and the batch runs the feature check once

  @core
  Scenario: R6 — Verification reliability and cost are measured reproducibly
    # covers: I6, I8
    Given labeled healthy, red-gate, invalid-proof and interrupted fixtures and a pinned baseline
    When the baseline and workflow are exercised with equivalent inputs
    Then a repeatable artifact records correctness, model calls, gate invocations, elapsed time, tokens where available, and recovery outcomes
    And adoption requires no false PASS, no redundant full gate on unchanged tree and no additional healthy-path model stage

  @core
  Scenario: R7 — Shared workflow enhancements are evidence justified
    # covers: I7, I8
    Given the existing task pipeline, host executor and evidence operations
    When the implementation design is reviewed
    Then the recorded decision compares alternatives and identifies existing reusable operations, confirmed gaps, and explicit deferred candidates
    And the planned tasks include dependency ordering, runnable E2E scenarios, and acceptance evidence

  @core
  Scenario: R8 — Existing verification behavior is captured before migration
    # covers: I3, I6
    Given the current command and representative healthy, failed, stale and interrupted fixtures
    When the baseline is frozen before workflow changes
    Then a repeatable artifact records current behavior, model and gate counts, elapsed time and available token data
    And the expected outcomes and fixture identities are pinned for the candidate comparison
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1657 | Complete fix-all verification recovery and guarded feature closure | done |
| 1636 | Integrate dev-verify command and skills with verification workflow | done |
| 1634 | Share run-bound verification evidence and gate operations | done |
| 1637 | Certify verification workflow behavior and performance before adoption | done |
| 1635 | Compose standalone verification workflow with guarded remediation | done |
| 1633 | Freeze verification parity and measured baseline | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-20T08:29:03.201Z moved N → D67 (system)
- 2026-12-20T19:15:37.074Z backlog → active (system)
- 2026-12-21T07:14:01.885Z active → verifying (system)
- 2026-12-21T07:14:03.198Z verifying → done (system)

