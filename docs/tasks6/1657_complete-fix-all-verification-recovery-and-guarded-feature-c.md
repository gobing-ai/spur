---
schema_version: 1
name: Complete fix-all verification recovery and guarded feature closure
status: done
template: feature-impl
created_at: 2026-12-21T06:48:26.733Z
updated_at: "2026-12-21T07:01:57.745Z"
feature_id: D67

done_forced: "false"
done_reason: unforced close
---

## 1657. Complete fix-all verification recovery and guarded feature closure

### Background

The standalone verification graph and batch coordinator can leave selected ready tasks unstarted, ignore actionable minor review findings, miscount ship repairs and leave strictly shippable features active. The operator requests completion with force/focus all/fix all/next.

### Requirements

- [x] R1. Route actionable findings through bounded scoped repair and preserve truthful residuals.
- [x] R2. Advance feature lifecycle after strict PASS and successful task completion, once per batch.
- [x] R3. Complete explicitly selected implementation-ready tasks under the full completion flag combination while preserving ordinary verification.

### Acceptance Criteria

- [x] AC1 — Fix policies govern bounded recovery before final verdict (req: R1)
- [x] AC2 — Task completion and feature shippability are guarded and deduplicated (req: R2)
- [x] AC3 — Command modes preserve existing verification behavior (req: R3)

Verification: AC1 uses the gate/repair and minor/cap route fixtures, AC2 uses the independent feature receipt and guarded advancement fixtures, AC3 uses existing admission, contract and batch aggregate checks.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse verify-pipeline, guarded task/feature CLI transitions, and batch task admission. Preserve bounded retries and task certification. No new public flags or override of readiness or mutation guards.

### Plan

- [ ] Extend graph route fixtures before changing workflow.
- [ ] Repair review and ship routing, and document completion orchestration.
- [ ] Run focused and feature verification gates and record evidence.

### Solution

| File | Change |
| --- | --- |
| config/workflows/verify-pipeline.yaml:287 | Correct repair-counter ownership, route unresolved minor findings, stop feature checks on failed certification/recording, guard receipt refresh and feature advancement. |
| plugins/sp/commands/dev-verify.md:51 | Explicit completion flag combination and guarded next semantics. |
| plugins/sp/skills/code-verification/SKILL.md:108 | Implement-ready admission and lifecycle exit contract. |
| plugins/sp/skills/code-verification/references/verify-remediation.md:62 | Document minor/residual policy. |
| plugins/sp/skills/spur-dev/references/dev-operations.md:149 | Dependency-ordered completion and once-after-all feature advancement. |
| docs/design/workflow-owned-verification.md:45 | Document corrected lifecycle contract. |
| packages/app/tests/workflow/verify-pipeline.test.ts:326 | Regression fixtures for minor repair, cap, strict feature advancement and refusal. |
| plugins/sp/skills/spur-dev/references/flag-glossary.md:118 | Reconcile completion and force flag semantics. |
| plugins/sp/skills/next-router/references/routing-table.md:87 | Reconcile wrap and guarded feature closure routing. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/verify-pipeline.yaml:287, config/workflows/verify-pipeline.yaml:315, config/workflows/verify-pipeline.yaml:327, packages/app/tests/workflow/verify-pipeline.test.ts:326, packages/app/tests/workflow/verify-pipeline.test.ts:367 |
| R2 | MET | config/workflows/verify-pipeline.yaml:411, config/workflows/verify-pipeline.yaml:436, plugins/sp/skills/spur-dev/references/dev-operations.md:162, packages/app/tests/workflow/verify-pipeline.test.ts:399, packages/app/tests/workflow/verify-pipeline.test.ts:429 |
| R3 | MET | plugins/sp/commands/dev-verify.md:51, plugins/sp/skills/code-verification/SKILL.md:108, plugins/sp/skills/spur-dev/references/dev-operations.md:149, packages/app/tests/workflow/verify-pipeline.test.ts:326 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | verify-pipeline routing fixtures (D67 1635 R2) > certify route: PASS records; repairable FAIL repairs only and within the review cap (pass), verify-pipeline routing fixtures (D67 1635 R2) > ship repair increments the same counter consulted by the cap (pass), verify-pipeline routing fixtures (D67 1635 R2) > gate route: PASS → review, BLOCKED → failed, red gate repairs only per policy/cap/progress (pass), verify-pipeline routing fixtures (D67 1635 R2) > report terminal: done only on certified PASS with ship PASS/SKIPPED (pass) |
| AC2 | MET | test | verify-pipeline routing fixtures (D67 1635 R2) > feature receipt refresh is independent and waits for non-receipt blockers (pass), verify-pipeline routing fixtures (D67 1635 R2) > feature advancement requires next and strict ship PASS (pass), verify-pipeline routing fixtures (D67 1635 R2) > record route: strict ship applies only for fixPolicy=all + feature + single mode (pass) |
| AC3 | MET | test | verify-pipeline routing fixtures (D67 1635 R2) > preflight route: runnable → gate, skipped → skipped, anything else → failed (pass), sp plugin structure — functional split invariants (task 0161 / ADR-028) > dev-verify repairs before final verdict and chain decisions (pass), sp plugin structure — functional split invariants (task 0161 / ADR-028) > R21b — shippable readiness gate on verify/verifyall (default with --fix all) (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: D67

### History

- 2026-12-21T06:50:09.556Z backlog → todo (system)
- 2026-12-21T06:50:10.228Z todo → wip (system)
- 2026-12-21T07:01:55.765Z wip → testing (system)
- 2026-12-21T07:01:57.591Z testing → done (system)

