---
schema_version: 1
name: Freeze fixall baseline and D67 shared remediation contract
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:00.223Z
updated_at: "2026-12-20T19:11:47.839Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

---

## 1642. Freeze fixall baseline and D67 shared remediation contract

### Background

Feature D68 R6. Current command plugins/sp/commands/dev-fixall.md:15-35 and dev-operations.md:741-767 define standalone confirmation and parent repair. Parent config/workflows/task-pipeline.yaml:598-656 projects non-PASS review into a formerly green log. D67 1637 is todo; separate worktree has uncommitted baseline fixtures. No landed D67 shared API exists in main.

**Refine corrections (2026-12-20)**
- Gate-log and findings were conflated: wrapper line 31 makes only --gate-log the repair-only signal; findings alone seeds standalone diagnosis.
- Task gate currently needs WBS (quality-gate.ts:1821); freeze reusable lower-level operations and do not fabricate a WBS.
- Workflow eval drives YAML/seeded task (pipeline-eval.ts:885-902); legacy direct invocation needs actual matched fixture measurement.

### Requirements

- [ ] R1. Freeze legacy command flags, scope, default/custom validation, max-retry 3, findings-only standalone versus gate-log repair-only, parent review-lane input, output/exit contract and explicit known defects.
- [ ] R2. Pin healthy, lint/type/test, coverage-only red, custom exit 2 vs timeout/spawn, repeated unchanged red, novel red, missing log, scope/symlink escape, unrelated edits and resume fixtures. Capture legacy direct command outcomes, full/targeted gate and actual model counts, elapsed and available cost.
- [ ] R3. Publish source-anchored shared operation map and baseline evidence; distinguish current WBS-only gate, command.gate exit taxonomy and pending D67 contract. No implementation migration.

### Acceptance Criteria

- [ ] AC1 — Legacy dev-fixall behavior and baseline are frozen before migration (req: R1, R2, R3)

Verification: pinned baseline fixture JSON, actual command output and metrics, source-anchored reuse map; candidate comparison belongs to 1645.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:11:47.839Z

- Baseline waits for D67? No, measure current command now; shared API re-audited after 1637 lands.
- Repair-only selector? --gate-log only; --findings alone seeds standalone.

### Design

- Pin main SHA, command/skill and installed adapter/CLI version, model/executor, Bun/lockfile, fixture tree and exact command/config. Measure actual legacy invocation on isolated inputs; workflow eval only for equivalent YAML runs. At least three matched healthy observations per available surface; unavailable metrics null with reason, label historical incident and deterministic fixture separately.
- Existing targets: plugins/sp/commands/dev-fixall.md, dev-operations.md §10, packages/app/tests/services/quality-gate*.test.ts, packages/app/tests/workflow/actions/command-gate.test.ts and task-pipeline-proof-chain.test.ts. Include findings-only, log +/- anchors, appended review, zero test failures with coverage red, custom completed exit 2, blocked launch/timeout, no-progress, cap, scope and drift.
- Inspect qualityGateMain (quality-gate.ts:1821), runQualityGate (1512), extractFindings (178), scanCoverageShortfalls (257), captureGateGitTree (1466), acquireGateLock (1300), actions/command-gate.ts:25,228-297, proof-input-fingerprint.ts:49. Current WBS/tree proof differs from arbitrary command inputs; D67 API pending 1637 landing.
- Handoff docs/reports/workflow-owned-fixall-baseline.md and .spur/run/D68-baseline/ fixture/result JSON with SHA, commands and evidence. 1643 uses seam map, 1644 uses parity matrix, 1645 paired comparison. Baseline can run independently.

### Plan

1. Pin source/installed adapter identities and actual current callers before migration (R1).
2. Construct repeatable expected fixture matrix and distinguish known defects (R1/R2).
3. Execute legacy direct command on isolated matched inputs and record actual observations (R2).
4. Publish baseline and reuse/gap map for downstream; label D67 unlanded (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D68

### History
