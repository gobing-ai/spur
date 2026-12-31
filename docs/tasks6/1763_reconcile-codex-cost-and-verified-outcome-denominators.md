---
schema_version: 1
name: Reconcile Codex cost and verified-outcome denominators
status: done
template: review
created_at: 2026-12-31T05:17:00.801Z
updated_at: "2026-12-31T05:55:24.233Z"
feature_id: E12

done_forced: "false"
done_reason: unforced close
---

## 1763. Reconcile Codex cost and verified-outcome denominators

### Background

Captured from the creation title: "Reconcile Codex cost and verified-outcome denominators".

#### Review Findings

The code-review findings this task must address — logged here as **input** (what was found
in the reviewed PR/commit/diff). Fix in priority order (P1 → P2 → …); re-review after.

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### Requirements

- [x] R1. Comparable closed-day Codex input, cache-read, output, cost, and session totals are reconciled
- [x] R2. The importer and service arithmetic are traced for cache double counting
- [x] R3. Verified-outcome availability and missing proof are reported before any optimization policy is proposed

### Acceptance Criteria

- [x] AC1 — Codex cost accounting is reconciled before optimization

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reconcile four closed-day analysis artifacts, separate the failed candidate, and compare raw positive-cache events against both token accounting conventions. Avoid runtime changes without verified outcomes.

### Plan

- [x] Record a four-day accounting reconciliation with reproducible artifact references
- [x] Trace raw importer fields through history-service aggregation
- [x] State safe experiment prerequisites and prohibit unsupported routing or cost claims

### Solution

| File | Change |
| --- | --- |
| `docs/reports/2026-12-30-history-cost.md:17` | Reconcile four closed-day analysis artifacts, separate the failed candidate, and compare raw positive-cache events against both token accounting conventions. Avoid runtime changes without verified outcomes. |
| `docs/reports/2026-12-30-history-cost.md:46` | All 2910 positive-cache events include cache in input. No verified result denominator supports a policy experiment. |

Implementation commit `24ff95993e`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/2026-12-30-history-cost.md:17 reconciles daily cost, token and ranked session counts. |
| R2 | MET | docs/reports/2026-12-30-history-cost.md:31 contrasts observed raw usage with the importer and fold. |
| R3 | MET | docs/reports/2026-12-30-history-cost.md:12 identifies four unfinished and two missing proofs. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | Ran the Python replay in docs/reports/2026-12-30-history-cost.md:46 — All 2910 positive-cache events include cache in input. No verified result denominator supports a policy experiment. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Post-implementation reflection — filled **after** the first fix round: what went wrong, what
remains to fix before closing, and any **back-issues** (new findings surfaced by the fix).

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### References

- Feature: E12
- [Daily review reconciliation](../reports/2026-12-30-improvement-reconciliation.md)

### History

- 2026-12-31T05:28:38.473Z todo → wip (system)
- 2026-12-31T05:28:50.540Z wip → testing (system)
- 2026-12-31T05:28:52.082Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id O → E12 (system)

