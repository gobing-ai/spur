---
schema_version: 1
name: Dispatch and recover reserved campaign experiments
status: todo
template: feature-impl
created_at: 2026-12-04T20:53:28.230Z
updated_at: "2026-12-04T20:54:39.933Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-dispatch
estimate_hours: 8

dependencies: ["1539"]
---

## 1540. Dispatch and recover reserved campaign experiments

### Background

I67 must close the reservation-to-child-launch interruption gap without duplicating an experiment. Implements: R2 — Enforce aggregate admission across repeated ticks; R3 — Select only qualified proposals within declared scope; R4 — Recover the same child experiment after interruption; R6 — Pause stop and expire without losing active child ownership. WorkflowRunOptions.runId exists at packages/app/src/services/workflow-service.ts:75 and workflow run --help supports --run-id/--async; actual duplicate creation safety still requires E2E proof.

Depends on the preceding activation/admission task, transitively I64/I66. Current measured-improvement receipt layout is packages/app/src/workflow/actions/measured-improvement.ts:348; child IDs must be safe path segments. No current campaign dispatcher is assumed.

Rubric: parent E22 D3 L3 C1 R1 = 30. This child E8 D1 L2 C1 R1 = 13; selection, stable launch and interruption recovery share one child-ownership invariant. Keep them cohesive; do not split CLI dispatch from recovery proof.

### Requirements

- [ ] R1. Discover at most the declared bounded retained proposal window, applying explicit target/profile bindings, queued eligibility, cooldown, prior-admission exclusion and qualified I64/I66 preparation without fresh model discovery.
- [ ] R2. Persist an immutable launch specification and stable child run id with full worst-case credit reservation before dispatching the existing installed measured-improvement workflow.
- [ ] R3. Reconcile before/after launch interruptions and duplicate ticks against the same child identity; block uncertain/mismatched state rather than creating replacement work, resetting budgets or auto-answering gates.
- [ ] R4. Respect pause/expiry/stop, candidate limits and remaining lifetime; request native cancellation and retain cleanup-pending ownership until terminal state/process cleanup are reconciled.

### Acceptance Criteria

- [ ] AC1 — Enforce aggregate admission across repeated ticks (req: R2;R3)
- [ ] AC2 — Select only qualified proposals within declared scope (req: R1)
- [ ] AC3 — Recover the same child experiment after interruption (req: R2;R3)
- [ ] AC4 — Pause stop and expire without losing active child ownership (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-campaigns.md §5 through application improvement-campaign/dispatch.ts and existing service/builtin seams. At most one child is nonterminal per activation and one proposal is newly admitted per tick. Selection reads EvolutionService and frozen activation bindings; admission is the preceding task’s DAO service. Launch installed CLI argv with reserved --run-id, --async and frozen vars; inspect native persisted definition/request identity before treating a child as owned. No nested child graph or shell interpolation.

Decisions: no host-session unattended executor, inferred target, fresh-id retry, automatic calibration reset, lease-as-liveness assumption or recursive campaign dispatch. Native continue/cancel retain paused/interrupt ownership. Rich I66/canary outcome interpretation and recurring scheduler guidance are left to the monitoring task.

### Plan

1. Consume completed activation/admission and I64/I66 contracts; verify actual workflow run/trace/cancel behavior and reservation-ID ownership before source changes.
2. First write packages/app/tests/improvement-campaign/dispatch-e2e.test.ts with real SQLite and native child CLI: cooldown/unbound skips, before-launch crash, after-launch-before-receipt crash, two launchers, wrong child identity, paused/interrupted child, expiry and cancel uncertainty.
3. Implement deterministic bounded selection/preparation and persisted launch specifications, with full credit and expiry fit checked before dispatch.
4. Add native async argv dispatch/reconciliation and existing workflow tick branches; on ambiguity record blocked state and preserve claims. Do not run the child state graph in process.
5. Prove one actual child under duplicate/restarted ticks in an installed temporary project; retain child trace, reservation counters, final receipts and source-unchanged proof. Test JSON/YAML bindings and native cancel/continue boundaries.
6. Run focused/task gates; hand stable child reconciliation and ownership results to monitoring. No production scheduler/config activation or source adoption.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
