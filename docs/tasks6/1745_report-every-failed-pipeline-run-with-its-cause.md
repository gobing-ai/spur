---
schema_version: 1
name: Report every failed pipeline run with its cause
status: done
template: standard
created_at: 2026-12-28T22:16:52.165Z
updated_at: "2026-12-29T08:14:25.850Z"
feature_id: F54
priority: P2
tags:
  - reliability
  - report
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1745. Report every failed pipeline run with its cause

### Background

The failures were diagnosed during planning, but the result lives only in planning notes. A recorded report with a repeatable query lets later windows be compared fairly. Diagnosis so far: 24 of 60 wrapup and 20 of 148 task-pipeline runs failed since 2026-12-01, excluding dry runs.

Implements:
- R1 — every failed run in the window has an evidenced cause
- R4 — the improvement is measured with one query

Rubric: E3 D1 L1 C1 R1 = 7; a report-only deliverable that can run at any time.

### Requirements

- [x] R1. List every failed run in the window with its run id, failing state, cause and whether the rejection was correct.
- [x] R2. Exclude dry runs, list test-fixture runs separately, and mark a cause as unrecoverable when its log is gone.
- [x] R3. Include one read-only query that reports failed and total runs per pipeline and per cause for a given window.
- [x] R4. Run that query for the baseline (2026-12-01 to 2026-12-22) and the later window (from 2026-12-23), and state the sample limits.

### Acceptance Criteria

- [x] AC1 — every failed run in the window has an evidenced cause (req: R1; R2) [docs-only]
- [x] AC2 — the improvement is measured with one query (req: R3; R4) [docs-only]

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

- [x] 1. Write the query and check its totals against a direct count of runs.
- [x] 2. Classify each failed run from its transitions and stored output.
- [x] 3. Write the report with both windows, limits and proposed follow-ups.
- [x] 4. Rerun the query and compare every total with the report.

### Solution

Goal: deliver a read-only failure-cause report for `wrapup-pipeline` and `task-pipeline` over the baseline and later windows, driven by one reproducible read-only query.
Non-goals: no source or test changes, no new command or public surface, no fix to the candidate cause (proposed only), and no mutation of any run row or `.spur/spur.db`.
AC ids addressed: AC1 (R1, R2), AC2 (R3, R4).

| File:line | What changed and why |
| --- | --- |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:1` | Report deliverable: data source (invoking tree's DB opened `mode=ro`), windows, and cause/rejection definitions. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:50` | Single read-only query: normalizes mixed ISO/integer `started_at`, excludes dry and test-fixture runs, groups failed and total runs by pipeline and cause (`terminal_reason @ failing_state`). |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:106` | Baseline (2026-12-01..2026-12-22) query output, matching the direct count and totals tables. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:125` | Later window (2026-12-23..2026-12-28) query output, matching the direct count and totals tables. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:141` | Pipeline failed/total/rate totals for both windows. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:159` | Baseline wrapup per-run table: run id, failing state, finer cause, log status, rejection correctness. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:182` | Baseline task-pipeline per-run table: run id, failing state, finer cause, log status, rejection correctness (including 4 unrecoverable gate causes marked). |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:207` | Later wrapup per-run table. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:217` | Later task-pipeline per-run table. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:238` | Dry-run exclusion list (5 failed dry runs, ids). |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:248` | Test-fixture runs listed separately (3 `spur-1249-*` wrapup fixture runs, including 1 failed). |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:256` | Sample limits: small later window, mixed workflow versions, cancellations, missing logs, fixture/raw denominator reconciliation. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:286` | Candidate avoidable cause verdict: literal mechanism rejected (repair receives appended review answer and anchors); retry-burn on non-repairable review findings confirmed and proposed as follow-up work. |
| `docs/reports/2026-12-28-pipeline-failure-causes.md:320` | Rerun commands for both windows against the read-only DB. |

No source or test files changed (`mutationPolicy: none`); the report and this Solution section are the deliverable. Rerunning the query from the report reproduced every total in the baseline and later tables.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/2026-12-28-pipeline-failure-causes.md:159, docs/reports/2026-12-28-pipeline-failure-causes.md:182, docs/reports/2026-12-28-pipeline-failure-causes.md:207, docs/reports/2026-12-28-pipeline-failure-causes.md:217 |
| R2 | MET | docs/reports/2026-12-28-pipeline-failure-causes.md:21, docs/reports/2026-12-28-pipeline-failure-causes.md:42, docs/reports/2026-12-28-pipeline-failure-causes.md:67, docs/reports/2026-12-28-pipeline-failure-causes.md:70, docs/reports/2026-12-28-pipeline-failure-causes.md:187, docs/reports/2026-12-28-pipeline-failure-causes.md:238, docs/reports/2026-12-28-pipeline-failure-causes.md:248 |
| R3 | MET | docs/reports/2026-12-28-pipeline-failure-causes.md:50, docs/reports/2026-12-28-pipeline-failure-causes.md:86, docs/reports/2026-12-28-pipeline-failure-causes.md:103, docs/reports/2026-12-28-pipeline-failure-causes.md:320 |
| R4 | MET | docs/reports/2026-12-28-pipeline-failure-causes.md:106, docs/reports/2026-12-28-pipeline-failure-causes.md:125, docs/reports/2026-12-28-pipeline-failure-causes.md:141, docs/reports/2026-12-28-pipeline-failure-causes.md:256, docs/reports/2026-12-28-pipeline-failure-causes.md:258, docs/reports/2026-12-28-pipeline-failure-causes.md:275 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | static-ref | docs/tasks6/1745_report-every-failed-pipeline-run-with-its-cause.md:38, docs/reports/2026-12-28-pipeline-failure-causes.md:159, docs/reports/2026-12-28-pipeline-failure-causes.md:182, docs/reports/2026-12-28-pipeline-failure-causes.md:187, docs/reports/2026-12-28-pipeline-failure-causes.md:207, docs/reports/2026-12-28-pipeline-failure-causes.md:217 |
| AC2 | MET | static-ref | docs/tasks6/1745_report-every-failed-pipeline-run-with-its-cause.md:39, docs/reports/2026-12-28-pipeline-failure-causes.md:50, docs/reports/2026-12-28-pipeline-failure-causes.md:106, docs/reports/2026-12-28-pipeline-failure-causes.md:125, docs/reports/2026-12-28-pipeline-failure-causes.md:141 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | prior-finding-ac-evidence-tag-resolved | — | docs/tasks6/1745_report-every-failed-pipeline-run-with-its-cause.md:38, docs/tasks6/1745_report-every-failed-pipeline-run-with-its-cause.md:39, packages/app/src/services/task-verdict.ts:371 |
| P4 | design-conformance | — | docs/reports/2026-12-28-pipeline-failure-causes.md:286, config/workflows/task-pipeline.yaml:780, config/workflows/task-pipeline.yaml:790, config/workflows/task-pipeline.yaml:812 |
| P4 | dry-run-predicate-divergence | — | docs/reports/2026-12-28-pipeline-failure-causes.md:67, packages/domain/src/analytics/operational-workflow.ts:143 |
| P4 | timestamp-text-branch-shape | — | docs/reports/2026-12-28-pipeline-failure-causes.md:60, packages/domain/src/analytics/operational-workflow.ts:151 |
| P4 | rerun-command-not-self-contained | — | docs/reports/2026-12-28-pipeline-failure-causes.md:320, docs/reports/2026-12-28-pipeline-failure-causes.md:336 |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T07:42:32.918Z todo → wip (system)
- 2026-12-29T08:14:24.877Z wip → testing (system)
- 2026-12-29T08:14:25.846Z testing → done (system)

