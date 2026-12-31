---
schema_version: 1
name: Explain unknown-model records without fabricated attribution
status: done
template: feature-impl
created_at: 2026-12-31T05:04:10.274Z
updated_at: "2026-12-31T05:55:23.276Z"
feature_id: I82

dependencies: ["1757"]
done_forced: "false"
done_reason: unforced close
---

## 1761. Explain unknown-model records without fabricated attribution

### Background

Captured from the creation title: "Explain unknown-model records without fabricated attribution".

### Requirements

- [x] R1. Unknown-model records expose a reason-tagged per-source breakdown
- [x] R2. Reason counts reconcile to existing unknown-model totals
- [x] R3. No model identity is inferred when evidence is absent

### Acceptance Criteria

- [x] AC1 — Unknown models are explained without invention

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Partition unresolved model records by observed usage presence after the existing deduplication and session resolution. Never infer a model from a source name.

### Plan

- [x] Add reason metadata at the existing forensic-query and service aggregation boundary
- [x] Preserve byModel totals and current unknownModelRecordsBySource output
- [x] Add regression tests for expected absence and missing-join cases

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/history-service.ts:1035` | Partition unresolved model records by observed usage presence after the existing deduplication and session resolution. Never infer a model from a source name. |
| `packages/app/tests/services/history-service.test.ts:822` | The SQL-backed test distinguishes measured zero tokens from absent usage and reconciles both categories with the unknown bucket. |

Implementation commit `e6f288c921`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/history-service.ts:1035 groups missing identity by token evidence. |
| R2 | MET | packages/app/tests/services/history-service.test.ts:822 verifies both categories sum to two unknown records. |
| R3 | MET | packages/domain/src/analytics/forensic-query.ts:164 retains existing session resolution. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | Ran Bun tests in packages/app/tests/services/history-service.test.ts:822 — The SQL-backed test distinguishes measured zero tokens from absent usage and reconciles both categories with the unknown bucket. |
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

- 2026-12-31T05:23:53.927Z backlog → todo (system)
- 2026-12-31T05:27:49.185Z todo → wip (system)
- 2026-12-31T05:28:01.825Z wip → testing (system)
- 2026-12-31T05:28:03.315Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id N → I82 (system)

