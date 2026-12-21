---
schema_version: 1
name: Freeze fixall baseline and D67 shared remediation contract
status: done
template: feature-impl
created_at: 2026-12-20T18:16:00.223Z
updated_at: "2026-12-21T00:27:49.224Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1642. Freeze fixall baseline and D67 shared remediation contract

### Background

Feature D68 R6. Current command plugins/sp/commands/dev-fixall.md:15-35 and dev-operations.md:741-767 define standalone confirmation and parent repair. Parent config/workflows/task-pipeline.yaml:598-656 projects non-PASS review into a formerly green log. D67 1637 is todo; separate worktree has uncommitted baseline fixtures. No landed D67 shared API exists in main.

**Refine corrections (2026-12-20)**
- Gate-log and findings were conflated: wrapper line 31 makes only --gate-log the repair-only signal; findings alone seeds standalone diagnosis.
- Task gate currently needs WBS (quality-gate.ts:1821); freeze reusable lower-level operations and do not fabricate a WBS.
- Workflow eval drives YAML/seeded task (pipeline-eval.ts:885-902); legacy direct invocation needs actual matched fixture measurement.

### Requirements

- [x] R1. Freeze legacy command flags, scope, default/custom validation, max-retry 3, findings-only standalone versus gate-log repair-only, parent review-lane input, output/exit contract and explicit known defects.
- [x] R2. Pin healthy, lint/type/test, coverage-only red, custom exit 2 vs timeout/spawn, repeated unchanged red, novel red, missing log, scope/symlink escape, unrelated edits and resume fixtures. Capture legacy direct command outcomes, full/targeted gate and actual model counts, elapsed and available cost.
- [x] R3. Publish source-anchored shared operation map and baseline evidence; distinguish current WBS-only gate, command.gate exit taxonomy and pending D67 contract. No implementation migration.

### Acceptance Criteria

- [x] AC1 — Legacy dev-fixall behavior and baseline are frozen before migration (req: R1, R2, R3)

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

**Intent (1563):** goal — freeze the legacy standalone `dev-fixall` behaviour, its fixture matrix and the source-anchored shared operation map before any migration. non-goals — no workflow YAML, engine, CLI verb/flag or adapter change; no candidate comparison. **AC1** (req: R1, R2, R3).

**Change map**

| File | Change |
| --- | --- |
| `docs/reports/workflow-owned-fixall-baseline.md:1` | Frozen baseline report: provenance (commit `917cbbd`, Bun 1.4.3, Spur 0.4.72, lockfile digest), R1 parity matrix (flags, scope, default/custom validation, max-retry 3, findings-only standalone vs `--gate-log` repair-only, parent review-lane input, output/exit contract), R2 fixture matrix F01–F16, observed §2.1 deterministic probes and §2.2 healthy-surface measurements (p50: lint 11356 ms, scoped biome 128 ms, targeted test 479 ms; full gate/model/cost `null` with reasons), R3 seam audit S1–S10 + gaps G1–G7, known defects D-01…D-09, replay commands. |
| `packages/app/tests/services/quality-gate-fixall-fixtures.json:1` | Pinned fixture matrix (16 fixtures): id, class (`deterministic`/`prose-only`), legacy behaviour, expected result, and a repo-relative anchor (`file` + `test` name or `quote`) every fixture binds to. |
| `packages/app/tests/services/quality-gate-fixall-baseline.test.ts:1` | Replay test: asserts every fixture anchor still exists at the commit and runs the 5 direct probes (coverage-only anchor, `commandGateOutcome` taxonomy, `extractFindings`, `qualityGateMain` WBS requirement, `captureGateGitTree` corpus exclusion vs code edit); writes `.spur/run/D68-baseline/deterministic-results.json` when the scratch dir exists. |

**Baseline evidence**

| Artifact | Result |
| --- | --- |
| `.spur/run/D68-baseline/deterministic-results.json:1` | 6 probes all pass; 16/16 fixture anchors present; probe elapsed recorded (P10 tree capture 128 ms). |
| `.spur/run/D68-baseline/observations.json:1` | 3 matched observations per measured surface with exit codes and elapsed; full gate + model/tokens recorded `null` with unavailable reason. |
| `packages/app/tests/services/quality-gate-fixall-baseline.test.ts:27` | Replay run from `packages/app`: `bun test tests/services/quality-gate-fixall-baseline.test.ts` → 6 pass, 0 fail, 306 ms. |

**Known defects frozen (no fix in this task):** D-01 gate-log/findings conflation (`plugins/sp/commands/dev-fixall.md:31`, `plugins/sp/skills/spur-dev/references/dev-operations.md:746`); D-02 double full-suite/full-gate prose (`dev-operations.md:752,755`); D-03 missing-log policy (`dev-operations.md:746`); D-04 cap-0/non-interactive exhaustion (`dev-operations.md:772-796`); D-05 consecutive-fix stop prose (`dev-operations.md:806`); D-06 WBS-required gate (`packages/app/src/services/quality-gate.ts:1821,1832`); D-07 custom exit-2 vs BLOCKED taxonomy (`packages/app/src/workflow/actions/command-gate.ts:25`); D-08 corpus excluded from tree capture (`packages/app/src/workflow/proof-input-fingerprint.ts:247`); D-09 parent review-lane append (`config/workflows/task-pipeline.yaml:590`).

**Downstream handoff:** 1643 consumes S1–S10 and gaps G1–G3/G6/G7; 1644 consumes G4/G5 and the flag/parity rows; 1645 replays F01–F16 against the candidate with `.spur/run/D68-baseline/` as the pinned baseline.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-fixall-baseline.md:44, packages/app/tests/services/quality-gate-fixall-fixtures.json:1 |
| R2 | MET | docs/reports/workflow-owned-fixall-baseline.md:65, docs/reports/workflow-owned-fixall-baseline.md:204, packages/app/tests/services/quality-gate-fixall-baseline.test.ts:72 |
| R3 | MET | docs/reports/workflow-owned-fixall-baseline.md:131, docs/reports/workflow-owned-fixall-baseline.md:156 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | every frozen fixture anchor still exists at the baseline commit (pass), P03 coverage-only red anchors the under-threshold row (pass), P04 command.gate exit taxonomy: 0 PASS, 1 FAIL, other BLOCKED (pass), P12 findings-only anchors are unique, sorted and capped (pass), P08 qualityGateMain requires a WBS (standalone has no task identity) (pass), P10 captureGateGitTree ignores corpus edits and reacts to code edits (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
|----|----------|---------|-------------|
| P1 | — | None | — |
| P2 | — | None | — |
| P3 | — | None | — |
| P4 | Advisory | Legacy defects D-01…D-09 frozen as report evidence, not fixed: gate-log/findings conflation (D-01), double full-suite/full-gate prose (D02), missing-log policy (D-03), cap exhaustion (D-04), consecutive-fix stop (D-05), WBS-required gate (D-06), custom exit-2 vs BLOCKED taxonomy (D-07), corpus-excluded tree capture (D-08), review-lane append (D-09). | Handed to 1643/1644/1645 per report §3 |

Verdict: PASS (R1 MET, R2 MET, R3 MET, AC1 MET). Evidence: `packages/app/tests/services/quality-gate-fixall-baseline.test.ts:72` (6 pass), `docs/reports/workflow-owned-fixall-baseline.md:38`.

### References

- Feature: D68

### History

- 2026-12-20T20:26:11.702Z todo → wip (system)
- 2026-12-20T20:29:12.059Z wip → testing (system)
- 2026-12-20T20:29:13.334Z testing → done (system)

