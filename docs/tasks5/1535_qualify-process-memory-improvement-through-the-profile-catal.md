---
schema_version: 1
name: Qualify process-memory improvement through the profile catalog
status: todo
template: feature-impl
created_at: 2026-12-04T19:27:23.572Z
updated_at: "2026-12-04T19:27:42.478Z"
feature_id: I65
priority: P2
tags:
  - measured-improvement
  - resource-evaluation
estimate_hours: 8

dependencies: ["1534"]
---

## 1535. Qualify process-memory improvement through the profile catalog

### Background

I65 adds process-local peak RSS, not heap or process-tree memory, through I64’s catalog. Implements: R1 — Measure process memory with fixed correctness gates; R4 — Report unsupported and failed evaluation honestly; R5 — Freeze profile fixtures and execution identity; R6 — Deliver both profiles through the existing improvement entry.

Depends on I64 task 1534 and its transitive preparation/adapter prerequisites; the I64 interfaces are proposed until delivered. Existing engine score parsing is packages/app/src/workflow/actions/measured-improvement.ts:462 and source protection is :382. Bun resourceUsage must be qualified on the actual runtime.

Rubric: parent E16 D2 L3 C1 R1 = 23, split into two independently qualified scenario deliveries. This child E8 D1 L3 C1 R1 = 14; keep cohesive because descriptor, worker, calibration and installed proof share one review/rollback boundary. No separate schema or documentation task.

### Requirements

- [ ] R1. Deliver code-peak-rss v1 through the existing catalog, preparation and goal-first entry, with strict kind-specific bindings, missing-input readiness and unchanged explicit JSON/YAML contracts.
- [ ] R2. Measure fresh single-process workers in bytes with fixed correctness, sample aggregation, environment identity and sensitive allocation controls as specified in docs/design/measured-improvement-evaluator-catalog.md §4.1.
- [ ] R3. Refuse unavailable/noisy/failed measurements without fabricated scores; retain incumbent and final gates, freeze all consumed artifacts and reject runtime/input drift.
- [ ] R4. Ship repeatable installed-package E2E artifacts and authoring guidance that disclose startup/process-local semantics and trust limits.

### Acceptance Criteria

- [ ] AC1 — Measure process memory with fixed correctness gates (req: R2;R3)
- [ ] AC2 — Report unsupported and failed evaluation honestly (req: R3)
- [ ] AC3 — Freeze profile fixtures and execution identity (req: R3)
- [ ] AC4 — Deliver both profiles through the existing improvement entry (req: R1;R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Extend the I64 config kind/bindings and bundled descriptor/adapter assets; reuse prepareImprovement and the current workflow. Adapter spawns an attached Bun worker, reads actual post-exit resourceUsage, deep-checks JSON output, calibrates protected high/low/wrong-output controls, then emits the existing score/passed envelope. Median inner samples and mean outer repetitions are explicit; variability failure has no numeric score. Fixed OS/arch/runtime and file identities enter frozen preparation. See docs/design/measured-improvement-evaluator-catalog.md §§3–4.1 and 5.

Decisions: choose runtime peak RSS over ps snapshots; no process-tree claim, new dependency, second loop or money cap. Preparation performs no execution. One writer modifies shared schema call sites after I64. Reject a standalone collector framework.

### Plan

1. Inspect delivered I64 catalog/types, root schema and installed bundle seam; confirm task 1534 is done and reconcile interfaces through the owning design before edits.
2. Before implementation, write E2E failure cases for incorrect lower-memory output, final-only failure, noisy/missing RSS, crash/timeout, source mutation and runtime drift; define controlled allocation sensitivity thresholds for the test environment.
3. Add the descriptor, strict resource bindings and declared self-contained worker assets; implement measured RSS and control calibration under the outer executor deadline.
4. Connect preparation, goal-selection guidance, frozen identity and installed asset discovery; preserve explicit contracts and existing loop failures.
5. Run installed-package positive/negative RSS experiments outside the checkout; save command, package/runtime and fixture hashes, calibration and final receipts. Add the authoring example and limits.
6. Run focused workspace checks and the task pipeline gate. Coordinate one feature verification after both I65 tasks and I64 prerequisites complete; do not mark unavailable-runtime evidence as PASS.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
