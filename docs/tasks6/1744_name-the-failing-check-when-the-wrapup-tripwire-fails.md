---
schema_version: 1
name: Name the failing check when the wrapup tripwire fails
status: done
template: feature-impl
created_at: 2026-12-28T22:16:52.164Z
updated_at: "2026-12-29T07:21:00.185Z"
feature_id: F54
priority: P2
tags:
  - wrapup
  - reliability
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1744. Name the failing check when the wrapup tripwire fails

### Background

The tripwire state writes only PASS or FAIL. The failing test is buried in the stored action output, so finding the cause of a failed wrapup means querying the database.

Implements:
- R7 — a failed wrapup tripwire names the failing check

Rubric: E3 D1 L1 C1 R1 = 7; separate because it changes the wrapup workflow and reverts alone.

### Requirements

- [x] R1. Record the tripwire output in a run-scoped log and register it as run evidence.
- [x] R2. Show the failing check's name in the failed run's recorded evidence, readable from the invoking tree after the worktree is removed.
- [x] R3. Route FAIL, a crash and a timeout to `failed`, and keep PASS for an unbound action or an empty command.

### Acceptance Criteria

- [x] AC1 — a failed wrapup tripwire names the failing check (req: R1; R2; R3)

Focused checks: `(cd packages/app && bun test tests/workflow/wrapup-pipeline.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/sdlc-action-workflow-defaults.test.ts)`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach: in `config/workflows/wrapup-pipeline.yaml`, replace the raw shell in `doc-tripwire` with a soft-failing `command.gate` that runs `sh -c` on the same trusted variable, with a result file, a log file and a timeout, as `metrics-record` does. Then extract the failing test names from the log into the run evidence.

Reason: the typed gate already keeps output, exit code and timeout.

Rejected: parsing the database after the fact, which leaves the run itself without a cause.

Invariants: exit 1 is FAIL and any other non-zero code is BLOCKED, so the failure edge must match everything except PASS; the tripwire command and its trusted-config rule do not change; the workflow version increases by one. The log file name starts with the run id, so existing worktree persistence copies it.

Integrated acceptance proof (AC1): the end-to-end wrapup test runs the pipeline in a temporary linked worktree with one red repo-wide check, removes the worktree, and reads the failing check's name from the invoking tree. No UI, so no browser proof applies.

### Plan

1. Write the failing worktree case, plus unbound, empty, crash and timeout cases.
2. Replace the shell action and update the failure edge.
3. Record the failing test names and register the log.
4. Update the workflow header, version and the existing tripwire tests that assert the shell text.
5. Run the focused wrapup and workflow contract suites, then `bun run spur-check`.

### Solution

Goal: the wrap-up doc tripwire is a bounded typed gate whose run-scoped log is registered as run evidence and names the failing check after the worktree is gone.
Non-goals: no new public spur noun/verb/flag, no engine code changes, and the trusted docTripwireCmd string with its config rule is unchanged.
Addresses: AC1 (req: R1; R2; R3).

| Site | Change |
| --- | --- |
| `config/workflows/wrapup-pipeline.yaml:7-9` | Header shape comment records the bounded soft tripwire gate and its failing-check evidence (1037/1744). |
| `config/workflows/wrapup-pipeline.yaml:31` | Workflow version bumped 12 -> 13. |
| `config/workflows/wrapup-pipeline.yaml:48` | Comment updated: the gate (not the old hop branch) writes PASS for an empty command. |
| `config/workflows/wrapup-pipeline.yaml:165-172` | doc-tripwire onEnter replaced by a soft command.gate (sh -c on docTripwireCmd, result file, run-scoped log file, 120 s timeout), a shell that extracts (fail) names from the log into the run-scoped failures file and stdout, and a run.artifact registering the log. |
| `config/workflows/wrapup-pipeline.yaml:241` | Failure edge now matches every status except PASS, routing FAIL, crash/timeout BLOCKED and a missing status to failed; PASS still routes to metrics-record. |
| `packages/app/tests/workflow/wrapup-pipeline.test.ts:131-156` | Version pin and rationale updated to 13 for the 1744 tripwire gate. |
| `packages/app/tests/workflow/wrapup-pipeline.test.ts:933-1086` | Tripwire test harness and pins: typed gate/log/artifact shape, failure-edge routing across FAIL/BLOCKED/PASS/missing, and helpers driving the real gate runner and extraction shell. |
| `packages/app/tests/workflow/wrapup-pipeline.test.ts:1088-1239` | 1744 R1/R2/R3 behavior cases: a red check records its failing name in the log, failures file and durable artifact; unbound and empty command PASS; crash and timeout record BLOCKED; the existing real ADR tripwire behavior is retained through the new gate. |
| `packages/app/tests/workflow/wrapup-pipeline-e2e.test.ts:38-69` | runCli accepts extra env overrides (undefined keys removed) so the fixture can enable its project config. |
| `packages/app/tests/workflow/wrapup-pipeline-e2e.test.ts:270-393` | Linked-worktree E2E: a temp repo with one red repo-wide check runs the pipeline in a linked worktree, persists out, removes the worktree, and reads the failing check name from the invoking tree's log, failures file, durable artifact, run record and artifact DB row. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/wrapup-pipeline.yaml:166, config/workflows/wrapup-pipeline.yaml:171, packages/app/tests/workflow/wrapup-pipeline.test.ts:1088 |
| R2 | MET | config/workflows/wrapup-pipeline.yaml:170, packages/app/tests/workflow/wrapup-pipeline-e2e.test.ts:362 |
| R3 | MET | config/workflows/wrapup-pipeline.yaml:166, config/workflows/wrapup-pipeline.yaml:241, packages/app/tests/workflow/wrapup-pipeline.test.ts:1005, packages/app/tests/workflow/wrapup-pipeline.test.ts:1135 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | design-conformance | — | config/workflows/wrapup-pipeline.yaml:165, config/workflows/wrapup-pipeline.yaml:241 |
| P4 | shell-ownership-doc-drift | — | docs/design/workflow-shell-ownership.md:283 |
| P4 | non-fail-line-tripwire-summary | — | config/workflows/wrapup-pipeline.yaml:170 |
| P4 | tripwire-log-resume-conflict | — | packages/app/src/workflow/actions/run-artifact.ts:68 |

### References

- Feature: F54

### History

- 2026-12-29T07:06:03.689Z todo → wip (system)
- 2026-12-29T07:20:59.211Z wip → testing (system)
- 2026-12-29T07:21:00.180Z testing → done (system)

