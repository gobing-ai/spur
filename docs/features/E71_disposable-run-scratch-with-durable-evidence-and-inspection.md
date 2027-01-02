---
schema_version: 1
id: "E71"
name: "Disposable run scratch with durable evidence and inspection"
status: done
priority: P2
tags: []
created_at: "2026-09-30T19:53:48.380Z"
updated_at: "2027-01-02T16:35:05.776Z"
---

# E71: Disposable run scratch with durable evidence and inspection

## Goal

Make completed execution scratch safely disposable without losing verification evidence, retained run inspection, resumability, or historical analytics.

## Scope

In scope:

- Inventory every `.spur/run/` producer, consumer and one-off cleanup site across commands, workflows, tests and portable plugin surfaces; classify scratch, lasting data and derived caches.
- Move lasting evidence and retained run/session records outside scratch and redirect all readers, writers, references and worktree exports. Reuse F93's tracked Testing parser where appropriate without weakening proof checks.
- Preserve attempt freshness, atomic publication, run identity, confined paths and recovery while fixing or removing inappropriate dependencies.
- Migrate existing data without data loss and prove that deleting completed scratch after all consumers finish leaves acceptance, inspection and analytics unchanged.
- Update owning contracts and regenerate installed/plugin surfaces through their owners.

Out of scope:

- Automatic terminal cleanup steps in individual commands/workflows, new schedulers or retention frameworks.
- New public CLI nouns, verbs or flags; changing retention durations or weakening verification requirements.
- Deleting live project data during planning, rewriting unrelated historical tasks, or replacing existing evidence parsers/stores unnecessarily.

### Approved follow-up — 2026-11-05

W6: complete task-to-run-to-failed-step navigation and safe recovery guidance through existing RunStoreService, run-record APIs and TraceTab. Expose expired scratch versus retained evidence, exact existing recovery commands and receipt validity. No new run ledger or automatic recovery action.

## Acceptance Criteria

```gherkin
Feature: Disposable run scratch with durable evidence and inspection

  @core
  # covers: I2, I3
  Scenario: R1 — Every run storage dependency and cleanup site has a disposition
    Given commands, workflows, plugin surfaces and tests that reference run storage directly or through computed paths
    When the ownership audit traces each producer and all consumers
    Then each reference has an owner, lifetime, cleanup behavior, disposition and verification check
    And one-off invalidation is distinguished from terminal housekeeping and unrelated temporary storage

  @core
  # covers: I1, I3, I4
  Scenario: R2 — Task and feature evidence remains valid without completed scratch
    Given recorded task verdicts, proof identities and feature verification receipts
    When completed scratch is removed after evidence persistence and all consumers finish
    Then task and feature acceptance and verified-outcome analytics produce the same results
    And missing, malformed, stale, divergent or superseded evidence still cannot satisfy completion

  @core
  # covers: I1, I3, I4
  Scenario: R3 — Retained run inspection and artifact references survive scratch removal
    Given terminal logging-enabled inline and subprocess runs with retained records and artifact references
    When their completed scratch is removed after persistence
    Then existing inspection surfaces read the same redacted records and referenced artifacts from durable storage
    And run identity, append order, no-log behavior and legacy record classification are preserved

  @core
  # covers: I1, I3, I4
  Scenario: R4 — Session history and exported results remain available outside scratch
    Given agent sessions, a planning handoff and worktree results needed by later consumers
    When their durable persistence and history import obligations are satisfied before scratch disposal
    Then later history reads and worktree result consumers retain their data
    And active or paused runs remain recoverable without premature disposal

  @core
  # covers: I2, I3, I4, I5
  Scenario: R5 — Temporary handoffs retain freshness and confinement safeguards
    Given a previous attempt answer, escalation question or PASS marker and an unrelated active run
    When a new attempt executes or required local invalidation is reviewed
    Then old artifacts cannot satisfy the new attempt
    And atomic publication, symlink confinement and unrelated active run ownership are preserved
    And redundant cleanup is removed only after equivalent correctness is demonstrated

  @core
  # covers: I1, I3, I4
  Scenario: R6 — Existing lasting data is preserved before its scratch dependency is retired
    Given valid legacy evidence and run records alongside active, paused, malformed and conflicting candidates
    When the migration classifies and persists the valid lasting data
    Then migrated records keep their identity and content and repeating migration is harmless
    And unresolved candidates are reported and preserved without fabricated evidence
    And a persistence failure prevents successful disposal of the affected scratch

  @core
  # covers: I1, I2, I3, I4, I5
  Scenario: R7 — Completed scratch is disposable without per-workflow cleanup machinery
    Given isolated completed runs whose lasting data and consumer obligations are settled
    When regression tests remove completed scratch twice and execute a subsequent command
    Then acceptance, analytics and retained inspection remain unchanged and absent scratch is recreated as needed
    And command, workflow, unit-test and installed plugin contracts agree on temporary-only run storage
    And no per-workflow terminal cleanup step or new public CLI surface is required

  @core
  Scenario: R8 — Run evidence and valid recovery are reachable from the affected task
    Given one failed and one paused run linked to a task
    When the operator navigates from the task or run to the cause
    Then redacted step evidence and a valid existing recovery action are reachable within two navigation steps without executing the action automatically

  @core
  Scenario: R9 — Expired scratch is distinguished from durable recovery evidence
    Given a completed run whose disposable scratch expired and stale or missing proof fixtures
    When the operator inspects run evidence or recovery eligibility
    Then retained provenance remains usable while expired scratch and invalid proof are explicit and cannot be reused as fresh evidence
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1767 | Correct persist-out handling of synthetic Fleet member records | done |
| 1769 | Bound persist-out reference work to the transferred evidence and replay set | done |
| 1025 | Persist task and feature evidence outside run scratch | done |
| 1049 | Block automatic worktree teardown when provenance is skipped for an external-key conflict | done |
| 1046 | Emit inline pipeline action rows so run close needs no post-hoc backfill | done |
| 1043 | Persist-out must be fail-closed and replay-repairable before row transfer | done |
| 1141 | Rule: durable records must not cite run scratch as evidence | done |
| 1027 | Verify disposable scratch and reconcile cleanup safeguards | done |
| 1026 | Retain run records sessions and artifacts outside scratch | done |
| 1089 | Keep worktree-batch evidence references and prior-task evidence resolvable after teardown | done |
| 1148 | Worktree teardown bookkeeping: cited-scope persist-out-check, skipped-item report, markerless landing record | done |
| 1140 | Retarget task done_reason evidence pointers from run scratch to durable evidence | done |
| 1165 | Pin the landing-record and persist-out reconcile failure diagnostics | done |
| 1139 | Unblock workflow housekeeping from legacy evidence-migration failures | done |
| 1024 | Audit run storage ownership and one-off cleanup | done |
| 1307 | Link task failures and paused runs to retained evidence and safe recovery | done |
| 1149 | Worktree batch transitions cannot land their task-lifecycle row when the invoking tree owns the identity | done |
| 1145 | Refuse executable source registered from run scratch | cancelled |
| 1045 | Add missing persist-out branch tests for non-ENOENT abort and external-key-conflict exclusion | done |
<!-- END AUTO-GENERATED -->

## Notes

### Approved simplification follow-up — 2026-11-05

Robin approved this plan and requested feature updates/new features and implementation tasks on 2026-11-05; continued the same corpus conversion in the next message. Approval covers planning this scope, not deployment, new public verbs, new dependencies, gate weakening, or production data changes.

Plan: `docs/plans/2026-11-05-simplification-and-product-enhancement.md`. Review: `docs/reports/2026-11-05-codebase-review.md`. Historical scenarios, completed tasks and verification receipts remain intact; new scenarios describe follow-up work and do not retroactively certify implementation. Conditional cleanup remains unscheduled until the named decision/evidence gate is met.

## History

- 2026-10-01T20:33:10.176Z backlog → active (system)
- 2026-10-01T20:36:04.005Z active → verifying (system)
- 2026-10-01T21:04:25.881Z verifying → done (system)
- 2026-10-01T21:54:11.400Z done → active (system)
- 2026-10-02T04:16:01.957Z active → verifying (system)
- 2026-10-02T04:16:02.520Z verifying → done (system)
- 2026-10-02T05:45:50.763Z done → active (system)
- 2026-10-07T00:12:34.017Z active → verifying (system)
- 2026-10-07T00:12:34.683Z verifying → done (system)
- 2026-10-09T17:56:08.510Z done → active (system)
- 2026-11-07T02:20:35.322Z active → verifying (system)
- 2026-11-07T02:20:36.494Z verifying → done (system)
- 2027-01-02T15:56:27.668Z done → active (system)
- 2027-01-02T15:57:00.406Z active → verifying (system)
- 2027-01-02T16:35:05.776Z verifying → done (system)
