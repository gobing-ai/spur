---
schema_version: 1
name: Integrate workflow-eval receipts with measured-loop pause and resume
status: done
template: feature-impl
created_at: 2026-12-04T21:16:43.187Z
updated_at: "2026-12-06T17:16:07.158Z"
feature_id: I68
priority: P2
tags:
  - measured-improvement
  - measurement-resume
estimate_hours: 12

dependencies: ["1542"]
done_forced: "false"
done_reason: unforced close
---

## 1543. Integrate workflow-eval receipts with measured-loop pause and resume

### Background

I68 needs a typed pending measurement rather than an ordinary subprocess comparator call. Implements: R1 — Service comparison only at a supported top-level boundary; R3 — Gate repeated timing gains on real correctness; R4 — Keep final fixtures independent from tuning; R5 — Resume the exact pending measurement once; R6 — Refuse foreign or changed evidence and preserve unknown cost; R7 — Preserve legacy evaluation and installed experiment operation. Current measured-improvement score parsing at packages/app/src/workflow/actions/measured-improvement.ts:462 is synchronous-result only. WorkflowResumeOps at packages/app/src/services/workflow-resume-ops.ts:163 already handles typed external pauses, but generic skip-entry continuation is not measurement consumption.

Depends on the preceding top-level service task and transitively I64 task 1534. No dependency on I65/I66/I67; unattended campaign servicing is unsupported. The separate I64 lane must finish before its interfaces are extended.

Rubric: parent E22 D2 L3 C1 R1 = 29. This child E12 D1 L3 C1 R1 = 18. Keep transport union, persisted partial samples, native re-entry and final gate cohesive because they jointly prevent skipped/double evaluation. Above the usual 8h target but below force-split 16h; splitting by state/testing phase would make the resume invariant unreadable across tasks.

### Requirements

- [x] R1. Add workflow-eval catalog/profile preparation with nonempty protected JSON comparison recipe/bindings and opt-in workflow-eval-receipt evaluator kind, preserving process evaluators and legacy explicit JSON/YAML states.
- [x] R2. Persist immutable requests, pending operation/cursor and partial-sample checkpoints before pausing; never invoke comparator service from the parent, child agent or evaluator.
- [x] R3. Extend native typed pause handling to validate receipts before resume mutation and re-enter the exact operation, consuming each request once without duplicate attempts, prior samples or skipped final validation.
- [x] R4. Enforce qualified timing/correctness, tuning/final separation, identity/deadline integrity and unknown-cost semantics through baseline, negative control, candidate and both final substeps.
- [x] R5. Ship installed full-loop clean-host servicing proof and authoring guidance; retain source-unchanged, legacy host/job.await resume and ordinary task behavior.

### Acceptance Criteria

- [x] AC1 — Service comparison only at a supported top-level boundary (req: R2)
- [x] AC2 — Gate repeated timing gains on real correctness (req: R4)
- [x] AC3 — Keep final fixtures independent from tuning (req: R4)
- [x] AC4 — Resume the exact pending measurement once (req: R2;R3)
- [x] AC5 — Refuse foreign or changed evidence and preserve unknown cost (req: R3;R4)
- [x] AC6 — Preserve legacy evaluation and installed experiment operation (req: R1;R5)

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

Delivered in commits c11799337 (profile kind), aad35ea13 (pause/resume) and bba05b3e3 (measurement re-entry); completed in this change set.

- R1 profile/evaluator: the `workflow-eval` profile kind and `{kind:'workflow-eval-receipt'}` evaluator are in packages/app/src/workflow/improvement/contract.ts:71,107,165,231,248. `{command,args}` process evaluators are unchanged. The bundled protected recipe and profile are config/improvement/evaluators/workflow-eval.recipe.json and config/improvement/profiles/workflow-eval.json, and the binding schema lives in packages/config (tests: packages/config/tests/improvement.test.ts).
- R2 issuance: packages/app/src/workflow/actions/measured-improvement.ts:1147-1176 seals the request, checkpoints `pendingMeasurement` (operation, cursor, consumed hashes) and returns `pause: true`. The parent never invokes the comparator.
- R3 resume: packages/app/src/services/workflow-resume-ops.ts:169-173,262 detects the typed pending measurement before any mutation, validates the exact receipt (`assertMeasurementReceiptReady`, packages/app/src/workflow/improvement/workflow-eval/pause.ts:52; refusals `receipt-missing` and `request-identity`) and re-enters with `rerun-enter`. measured-improvement.ts:1014-1054 consumes the receipt once and clears `pendingMeasurement`. Re-entry dedupes on the sealed request; any other re-entry into an initialized run is refused (measured-improvement.ts:830-838). config/workflows/measured-improvement.yaml marks start/calibrate/evaluate/finalize `resumeRerun` (replay matrix: packages/app/tests/workflow/replay-matrix.test.ts, identity-deduplicated).
- R4: the receipt's qualified correctness and timing gates baseline, negative control, candidate and both final substeps. Tuning and holdout splits are separate requests. The deadline covers the external wait (measured-improvement.ts:1305). Unknown cost is preserved.
- R5: the installed full-loop clean-host proof is docs/report/2026-12-05-workflow-eval-clean-host/: negative control rejected, candidate accepted, final `pass`, refusals recorded. Authoring guidance is in plugins/sp/skills/measured-improvement/references/profile-guide.md and docs/design/workflow-eval-improvement.md. Legacy process states and host/job.await resume are unchanged (existing workflow-resume-ops tests).

Tests: packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts (each measurement phase, partial repetitions, foreign/drifted receipts, duplicate continue), packages/app/tests/services/workflow-resume-ops.test.ts, packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts, packages/app/tests/workflow/replay-matrix.test.ts.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/improvement/contract.ts:71`, `packages/app/src/workflow/improvement/contract.ts:231`, `config/improvement/profiles/workflow-eval.json`, `config/improvement/evaluators/workflow-eval.recipe.json`; tests `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:283`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:327`, `packages/config/tests/improvement.test.ts` |
| R2 | MET | `packages/app/src/workflow/actions/measured-improvement.ts:1147`, `packages/app/src/workflow/actions/measured-improvement.ts:1176`; tests `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:230`, `packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts:84` |
| R3 | MET | `packages/app/src/services/workflow-resume-ops.ts:169`, `packages/app/src/workflow/improvement/workflow-eval/pause.ts:52`, `packages/app/src/workflow/actions/measured-improvement.ts:1014`, `packages/app/src/workflow/actions/measured-improvement.ts:830`; tests `packages/app/tests/services/workflow-resume-ops.test.ts:116`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:344`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:430`, `packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts:97`, `packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts:104`, `packages/app/tests/workflow/replay-matrix.test.ts:59` |
| R4 | MET | `packages/app/src/workflow/actions/measured-improvement.ts:1305`; tests `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:230`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:365`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:398`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:418` |
| R5 | MET | `docs/report/2026-12-05-workflow-eval-clean-host/README.md` (installed full loop, final verdict pass); guidance `plugins/sp/skills/measured-improvement/references/profile-guide.md`, `docs/design/workflow-eval-improvement.md`; legacy resume `packages/app/tests/services/workflow-resume-ops.test.ts` green |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Service comparison only at a supported top-level boundary | MET | test | `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:230`, `packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts:84` |
| Gate repeated timing gains on real correctness | MET | test | `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:230`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:283` |
| Keep final fixtures independent from tuning | MET | test | `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:418`, `packages/app/tests/workflow/improvement/workflow-eval/request.test.ts:58` |
| Resume the exact pending measurement once | MET | test | `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:344`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:430`, `packages/app/tests/services/workflow-resume-ops.test.ts:116` |
| Refuse foreign or changed evidence and preserve unknown cost | MET | test | `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:365`, `packages/app/tests/workflow/workflow-eval-improvement-e2e.test.ts:398`, `packages/app/tests/workflow/improvement/workflow-eval/pause.test.ts:104` |
| Preserve legacy evaluation and installed experiment operation | MET | command | `docs/report/2026-12-05-workflow-eval-clean-host/run.sh` installed-tarball full loop; spur-check exit 0 (13939 pass / 0 fail, per-file coverage gate clean); test:heavy exit 0 (73+89 pass / 0 fail) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-06T17:10:28.491Z todo → wip (system)
- 2026-12-06T17:10:29.422Z wip → testing (system)
- 2026-12-06T17:14:22.456Z testing → wip (system)
- 2026-12-06T17:16:05.361Z wip → testing (system)
- 2026-12-06T17:16:07.067Z testing → done (system)

