---
schema_version: 1
name: Explain unknown-model records without fabricated attribution
status: backlog
template: feature-impl
created_at: 2026-12-31T05:04:10.274Z
updated_at: "2026-12-31T05:04:21.701Z"
feature_id: N

dependencies: ["1757"]
---

## 1761. Explain unknown-model records without fabricated attribution

### Background

Captured from the creation title: "Explain unknown-model records without fabricated attribution".

### Requirements

- [ ] R1. Unknown-model records expose a reason-tagged per-source breakdown
- [ ] R2. Reason counts reconcile to existing unknown-model totals
- [ ] R3. No model identity is inferred when evidence is absent

### Acceptance Criteria

- [ ] AC1 — Unknown models are explained without invention

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

- [ ] Add reason metadata at the existing forensic-query and service aggregation boundary
- [ ] Preserve byModel totals and current unknownModelRecordsBySource output
- [ ] Add regression tests for expected absence and missing-join cases

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: N

### History
