---
schema_version: 1
name: Report every failed pipeline run with its cause
status: todo
template: standard
created_at: 2026-12-28T22:16:52.165Z
updated_at: "2026-12-28T22:16:52.392Z"
feature_id: F54
priority: P2
tags:
  - reliability
  - report
estimate_hours: 3

---

## 1745. Report every failed pipeline run with its cause

### Background

The failures were diagnosed during planning, but the result lives only in planning notes. A recorded report with a repeatable query lets later windows be compared fairly. Diagnosis so far: 24 of 60 wrapup and 20 of 148 task-pipeline runs failed since 2026-12-01, excluding dry runs.

Implements:
- R1 — every failed run in the window has an evidenced cause
- R4 — the improvement is measured with one query

Rubric: E3 D1 L1 C1 R1 = 7; a report-only deliverable that can run at any time.

### Requirements

- [ ] R1. List every failed run in the window with its run id, failing state, cause and whether the rejection was correct.
- [ ] R2. Exclude dry runs, list test-fixture runs separately, and mark a cause as unrecoverable when its log is gone.
- [ ] R3. Include one read-only query that reports failed and total runs per pipeline and per cause for a given window.
- [ ] R4. Run that query for the baseline (2026-12-01 to 2026-12-22) and the later window (from 2026-12-23), and state the sample limits.

### Acceptance Criteria

- [ ] AC1 — every failed run in the window has an evidenced cause (req: R1; R2)
- [ ] AC2 — the improvement is measured with one query (req: R3; R4)

The report must contain the query text and the run ids, so that every figure can be reproduced.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach: write `docs/reports/2026-12-28-pipeline-failure-causes.md` from `.spur/spur.db`, opened read-only. Per-cause counts group by terminal reason and the last state entered; the per-run table carries the finer cause.

Candidate avoidable cause to confirm or reject from the runs: after a review verdict of PARTIAL or FAIL, repair receives the gate log rather than the review findings, so review-only findings use up the retries. If confirmed, propose it as follow-up work; do not fix it here.

Reason: the evidence exists, so no new command or table is needed.

Rejected: a new reporting command, which needs separate consent for its public surface.

Invariants: `runs.started_at` mixes ISO text and integers, so the query normalizes both; no run row is changed; the later window is too small to prove improvement on its own, and the report says so and gives the rerun command.

`mutationPolicy: none` for source code: the report is the deliverable. Integrated acceptance proof (AC1, AC2): rerun the query and match its totals to the report's tables.

### Plan

1. Write the query and check its totals against a direct count of runs.
2. Classify each failed run from its transitions and stored output.
3. Write the report with both windows, limits and proposed follow-ups.
4. Rerun the query and compare every total with the report.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
