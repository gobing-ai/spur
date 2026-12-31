---
schema_version: 1
name: Reconcile Codex cost and verified-outcome denominators
status: todo
template: review
created_at: 2026-12-31T05:17:00.801Z
updated_at: "2026-12-31T05:23:55.180Z"
feature_id: O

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

- [ ] R1. Comparable closed-day Codex input, cache-read, output, cost, and session totals are reconciled
- [ ] R2. The importer and service arithmetic are traced for cache double counting
- [ ] R3. Verified-outcome availability and missing proof are reported before any optimization policy is proposed

### Acceptance Criteria

- [ ] AC1 — Codex cost accounting is reconciled before optimization

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reconcile four closed-day analysis artifacts, separate the failed candidate, and compare raw positive-cache events against both token accounting conventions. Avoid runtime changes without verified outcomes.

### Plan

- [ ] Record a four-day accounting reconciliation with reproducible artifact references
- [ ] Trace raw importer fields through history-service aggregation
- [ ] State safe experiment prerequisites and prohibit unsupported routing or cost claims

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

Post-implementation reflection — filled **after** the first fix round: what went wrong, what
remains to fix before closing, and any **back-issues** (new findings surfaced by the fix).

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
