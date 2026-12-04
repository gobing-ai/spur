---
schema_version: 1
name: Integrate workflow-eval receipts with measured-loop pause and resume
status: todo
template: feature-impl
created_at: 2026-12-04T21:16:43.187Z
updated_at: "2026-12-04T21:17:42.359Z"
feature_id: I68
priority: P2
tags:
  - measured-improvement
  - measurement-resume
estimate_hours: 12

dependencies: ["1542"]
---

## 1543. Integrate workflow-eval receipts with measured-loop pause and resume

### Background

I68 needs a typed pending measurement rather than an ordinary subprocess comparator call. Implements: R1 — Service comparison only at a supported top-level boundary; R3 — Gate repeated timing gains on real correctness; R4 — Keep final fixtures independent from tuning; R5 — Resume the exact pending measurement once; R6 — Refuse foreign or changed evidence and preserve unknown cost; R7 — Preserve legacy evaluation and installed experiment operation. Current measured-improvement score parsing at packages/app/src/workflow/actions/measured-improvement.ts:462 is synchronous-result only. WorkflowResumeOps at packages/app/src/services/workflow-resume-ops.ts:163 already handles typed external pauses, but generic skip-entry continuation is not measurement consumption.

Depends on the preceding top-level service task and transitively I64 task 1534. No dependency on I65/I66/I67; unattended campaign servicing is unsupported. The separate I64 lane must finish before its interfaces are extended.

Rubric: parent E22 D2 L3 C1 R1 = 29. This child E12 D1 L3 C1 R1 = 18. Keep transport union, persisted partial samples, native re-entry and final gate cohesive because they jointly prevent skipped/double evaluation. Above the usual 8h target but below force-split 16h; splitting by state/testing phase would make the resume invariant unreadable across tasks.

### Requirements

- [ ] R1. Add workflow-eval catalog/profile preparation with nonempty protected JSON comparison recipe/bindings and opt-in workflow-eval-receipt evaluator kind, preserving process evaluators and legacy explicit JSON/YAML states.
- [ ] R2. Persist immutable requests, pending operation/cursor and partial-sample checkpoints before pausing; never invoke comparator service from the parent, child agent or evaluator.
- [ ] R3. Extend native typed pause handling to validate receipts before resume mutation and re-enter the exact operation, consuming each request once without duplicate attempts, prior samples or skipped final validation.
- [ ] R4. Enforce qualified timing/correctness, tuning/final separation, identity/deadline integrity and unknown-cost semantics through baseline, negative control, candidate and both final substeps.
- [ ] R5. Ship installed full-loop clean-host servicing proof and authoring guidance; retain source-unchanged, legacy host/job.await resume and ordinary task behavior.

### Acceptance Criteria

- [ ] AC1 — Service comparison only at a supported top-level boundary (req: R2)
- [ ] AC2 — Gate repeated timing gains on real correctness (req: R4)
- [ ] AC3 — Keep final fixtures independent from tuning (req: R4)
- [ ] AC4 — Resume the exact pending measurement once (req: R2;R3)
- [ ] AC5 — Refuse foreign or changed evidence and preserve unknown cost (req: R3;R4)
- [ ] AC6 — Preserve legacy evaluation and installed experiment operation (req: R1;R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/workflow-eval-improvement.md §§4 and 6–7 with the preceding task’s service/receipt schemas. Extend the I64-normalized evaluator union with {kind:workflow-eval-receipt,bindingsPath}, keeping {command,args} unchanged. Profile evaluatorAsset is meaningful protected JSON recipe, no no-op script. Measurement issuance checkpoints pendingMeasurement and returns ActionResult.pause:true. WorkflowResumeOps identifies this typed pause before answers/drift/status writes, validates the fixed receipt and requests explicit re-entry; generic continue cannot skip it.

Decisions: checkpoint baseline/negative/candidate/outer/final cursors and consumed hashes, with no fresh comparator launch or recalibration on resume. Global/evaluation deadlines include external wait. Current final policy remains correctness and non-regression, not adoption. Preserve legacy process-state reading, host work-item receipts and daemon job.await semantics. No new broker, scheduling or auto-adoption.

### Plan

1. Inspect delivered I64 normalizer/evaluator types and all process-only evaluator callers, finalization flow and native resume ownership. Confirm the preceding service/receipt contract and external clean-host proof path.
2. First write packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts and resume regression cases for every measurement phase, partial repetitions, final baseline-to-winner pause, foreign/drifted/late receipts, consume crash, duplicate continue and unknown cost.
3. Extend the tagged evaluator/profile and protected recipe/binding preparation, preserving old JSON/YAML process behavior and rejecting unsupported metrics or fixture scope.
4. Implement request issuance/persisted cursors plus typed native receipt validation/re-entry; keep existing selection/calibration/final algorithms authoritative and never advance on a missing result.
5. From a genuine clean host run installed full-loop request/service/continue proof with an incorrect fast control/candidate and a final-only regression; inspect actual native parent/child traces and preserve source hashes, requests, receipts and qualified observations.
6. Update measured-improvement selection/authoring guidance and run focused task gates, including legacy process and host/job.await paths. Positive servicing cannot run under a nested task context; leave a concrete handoff if needed. Run one I68 feature verification only after both tasks/prerequisites and clean-host evidence complete.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
