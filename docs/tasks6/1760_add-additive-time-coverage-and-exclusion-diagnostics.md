---
schema_version: 1
name: Add additive time coverage and exclusion diagnostics
status: done
template: feature-impl
created_at: 2026-12-31T05:04:09.801Z
updated_at: "2026-12-31T05:55:22.854Z"
feature_id: I82

dependencies: ["1757"]
done_forced: "false"
done_reason: unforced close
---

## 1760. Add additive time coverage and exclusion diagnostics

### Background

Captured from the creation title: "Add additive time coverage and exclusion diagnostics".

### Requirements

- [x] R1. Per-source duration coverage is emitted beside derived time decomposition
- [x] R2. Excluded sessions carry source or reason counts without changing span math
- [x] R3. Existing decomposition totals reconcile exactly

### Acceptance Criteria

- [x] AC1 — Time residuals remain mathematically stable

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Accumulate source counters in the existing session loop before exclusion. Allocate only actual valid-span residuals to their source, preserving global arithmetic.

### Plan

- [x] Extend derived diagnostics from existing stepSupport and exclusion data
- [x] Keep duration, idle, unattributed, and span calculations unchanged
- [x] Add focused tests for measured, unmeasured, and excluded sessions

### Solution

| File | Change |
| --- | --- |
| `packages/domain/src/analytics/derived.ts:367` | Accumulate source counters in the existing session loop before exclusion. Allocate only actual valid-span residuals to their source, preserving global arithmetic. |
| `packages/domain/tests/analytics/derived.test.ts:398` | SQL-backed missing-duration and invalid-span fixtures reconcile to the global residual and exclusion counts. |

Implementation commit `1359d31f3d`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/domain/src/analytics/derived.ts:367 counts assistant and tool gaps by source. |
| R2 | MET | packages/domain/src/analytics/derived.ts:390 increments the source exclusion in the same branch as the global count. |
| R3 | MET | packages/domain/tests/analytics/derived.test.ts:398 verifies the residual and existing session math. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | Ran Bun tests in packages/domain/tests/analytics/derived.test.ts:398 — SQL-backed missing-duration and invalid-span fixtures reconcile to the global residual and exclusion counts. |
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

- 2026-12-31T05:23:52.278Z backlog → todo (system)
- 2026-12-31T05:27:22.616Z todo → wip (system)
- 2026-12-31T05:27:35.229Z wip → testing (system)
- 2026-12-31T05:27:36.553Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id N → I82 (system)

