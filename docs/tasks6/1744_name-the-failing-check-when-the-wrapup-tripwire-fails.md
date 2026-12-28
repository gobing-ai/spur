---
schema_version: 1
name: Name the failing check when the wrapup tripwire fails
status: todo
template: feature-impl
created_at: 2026-12-28T22:16:52.164Z
updated_at: "2026-12-28T22:16:52.277Z"
feature_id: F54
priority: P2
tags:
  - wrapup
  - reliability
estimate_hours: 3

---

## 1744. Name the failing check when the wrapup tripwire fails

### Background

The tripwire state writes only PASS or FAIL. The failing test is buried in the stored action output, so finding the cause of a failed wrapup means querying the database.

Implements:
- R7 — a failed wrapup tripwire names the failing check

Rubric: E3 D1 L1 C1 R1 = 7; separate because it changes the wrapup workflow and reverts alone.

### Requirements

- [ ] R1. Record the tripwire output in a run-scoped log and register it as run evidence.
- [ ] R2. Show the failing check's name in the failed run's recorded evidence, readable from the invoking tree after the worktree is removed.
- [ ] R3. Route FAIL, a crash and a timeout to `failed`, and keep PASS for an unbound action or an empty command.

### Acceptance Criteria

- [ ] AC1 — a failed wrapup tripwire names the failing check (req: R1; R2; R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: F54

### History
