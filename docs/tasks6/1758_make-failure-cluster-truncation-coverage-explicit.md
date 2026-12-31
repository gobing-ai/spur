---
schema_version: 1
name: Make failure-cluster truncation coverage explicit
status: done
template: feature-impl
created_at: 2026-12-31T05:04:08.641Z
updated_at: "2026-12-31T05:55:21.996Z"
feature_id: I82

dependencies: ["1757"]
done_forced: "false"
done_reason: unforced close
---

## 1758. Make failure-cluster truncation coverage explicit

### Background

Captured from the creation title: "Make failure-cluster truncation coverage explicit".

### Requirements

- [x] R1. A capped producer is marked as truncated in the analysis result
- [x] R2. The warning exposes the configured cap and a safe scanned-count lower bound
- [x] R3. Existing failure-cluster rows and performance remain bounded

### Acceptance Criteria

- [x] AC1 — Failure-cluster coverage is explicit

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Retain the truncation warning and report the bounded query's matched lower bound. Counting every omitted row would require an additional scan.

### Plan

- [x] Extend the failure-cluster result and warning metadata with bounded coverage fields
- [x] Preserve the current cap-plus-one query strategy
- [x] Add focused domain and app regression tests

### Solution

| File | Change |
| --- | --- |
| `packages/domain/src/analytics/failure-clusters.ts:205` | Retain the truncation warning and report the bounded query's matched lower bound. Counting every omitted row would require an additional scan. |
| `packages/domain/tests/analytics/failure-clusters.test.ts:340` | Capped and exactly-full SQLite queries distinguish truncation without inferring a dropped total. |

Implementation commit `420cd9cfd6`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/domain/src/analytics/failure-clusters.ts:205 retains the existing warning and truncation flag. |
| R2 | MET | packages/domain/tests/analytics/failure-clusters.test.ts:341 checks cap 2 and at least 3 matches. |
| R3 | MET | packages/domain/src/analytics/failure-clusters.ts:246 preserves the bounded query. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | Ran Bun tests in packages/domain/tests/analytics/failure-clusters.test.ts:340 — Capped and exactly-full SQLite queries distinguish truncation without inferring a dropped total. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: I82
- [Daily review reconciliation](../reports/2026-12-30-improvement-reconciliation.md)

### History

- 2026-12-31T05:23:50.530Z backlog → todo (system)
- 2026-12-31T05:25:40.642Z todo → wip (system)
- 2026-12-31T05:26:37.648Z wip → testing (system)
- 2026-12-31T05:26:38.662Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id N → I82 (system)

