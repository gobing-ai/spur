---
schema_version: 1
name: Compose standalone fixall workflow and bounded targeted recovery
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:00.226Z
updated_at: "2026-12-20T19:11:52.226Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 6

dependencies: ["1642", "1637"]
---

## 1643. Compose standalone fixall workflow and bounded targeted recovery

### Background

Feature D68 R1/R3; depends on 1642 and 1637. qualityGateMain at packages/app/src/services/quality-gate.ts:1821 requires WBS; runQualityGate :1512 writes WBS receipts; command.gate at packages/app/src/workflow/actions/command-gate.ts:25,228-297 maps exit 0/1/other to PASS/FAIL/BLOCKED. Arbitrary custom commands can exit 2 on real failure. Current D67 API is not available until separate worktree lands.

**Refine corrections (2026-12-20)**
- Only --gate-log selects leaf; findings alone remains standalone. Command/leaf AC belongs to 1644.
- WBS/tree receipt cannot certify arbitrary standalone command; use host run-scoped evidence including command and relevant inputs, including authorized corpus files.
- Raw nonzero custom command and transport refusal differ; preserve actual exit/log through scoped adapter, retain existing command.gate taxonomy.
- Freeze state vars, progress and attempt budget, scope and current proof guards; no unchanged duplicate gate.

### Requirements

- [ ] R1. Compose config/workflows/fixall-pipeline.yaml using existing engine, trusted preflight and bounded run-scoped gate→repair→recheck→report; no synthetic WBS or duplicate gate owner. Actual terminal outcome, no model-authored PASS.
- [ ] R2. Enforce canonical workspace/scope, unrelated edit preservation, trusted exact command, complete log/exit/coverage, timeout/lock and current relevant input identity; reject missing/stale proof, scope escape and transport failure. Only current actual successful gate yields PASS.
- [ ] R3. Default three repair attempts, zero disables repair; actual repair counts once, new actionable red continues within cap, unchanged identical failure stops without duplicate full gate. Persist attempt and recovery state; prove host/subprocess engine cases with real fixture commands.

### Acceptance Criteria

- [ ] AC1 — Standalone fixall owns a bounded quality-gate repair workflow (req: R1, R3)
- [ ] AC2 — Fixall scope and gate evidence are enforced (req: R2, R3)

Verification: real graph engine fixtures, actual gate exit/log, scope proof and gate/repair count; repair-only command parity belongs to 1644.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:11:52.225Z

- Synthetic WBS? No: shared run-scoped operation if needed.
- Raw custom exit 2? Distinguish real completed failure from transport/refusal without changing command.gate global semantics.
- D67 API? Pending 1637; re-audit actual names/seams on landing.

### Design

- Graph name fixall-pipeline, kind state-machine, preflight → gate → repair → recheck → report → done|failed|blocked; frozen validationCommand, scope, maxRetry=3, initialFindings, spurBin, executor and engine runId. Bound iterations above legal path; guards read recorded outcomes. No new user flags/verbs.
- D67 dependency 1637 must land; reuse actual shared gate/diagnostic operations or minimal non-task run-context seam. Existing task gate requires WBS; no synthetic task IDs. Preserve command.gate 0/1/other typed contract: normalize actual completed custom nonzero where diagnostic evidence is repairable via trusted shell/exec seam, distinguish usage/launch/timeout/signal as blocked; preserve raw exit and complete log. Existing lock/timeout/process-group mechanisms, no new scheduler. Never interpolate model command text.
- Run artifacts .spur/run/<runId>-fixall-<attempt>-gate.log, gate.status, findings.json, repair.json and summary. Reuse command.gate logFile, extractFindings and scanCoverageShortfalls. Bind trusted command+actual relevant inputs/contents; task tree capture excludes corpus by default, so use appropriate proof-input fingerprint excludeGlobs including relevant corpus or conservatively disallow reuse. Scope normalize file/dir, symlink containment, preserve unrelated pre-existing edits and detect drift. No destructive rollback. Fail closed on unavailable identity, stale evidence or unauthorized change.
- Red routes to focused repair work item with full log, scope and diagnostics, targeted probes. On actual changed inputs/evidence recheck once; repeated identical failure with unchanged input stops; existing transient retries remain separate bounded policy. Return real PASS only from authoritative current gate. 1644 owns activation and repair-only leaf, not graph recursion.
- Tests: actual engine fixtures in packages/app/tests/workflow/fixall-pipeline.test.ts; existing command-gate.test.ts, quality-gate-timeout/tree-receipt/lock tests. Cover healthy one full gate/no model; exit 2, coverage zero-test-fail, custom command with spaces, missing evidence, scope/symlink, dirty tree, no-progress, novel red, cap 0/3, interrupted/resume, timeout, lock. Validate/dry-run and composition budget decision; publish exact graph/vars contract to 1644.

### Plan

1. Require 1642 baseline and landed 1637; map actual API and author fail-first fixtures (R1/R2).
2. Compose graph and narrow reusable non-task gate seam, prove raw execution and diagnostics (R1/R2).
3. Add attempt/progress/scope/freshness and terminal guards; real engine/host/subprocess recovery proof (R2/R3).
4. Validate/dry-run and budget rationale, publish activation and fixture evidence to 1644 (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D68

### History
