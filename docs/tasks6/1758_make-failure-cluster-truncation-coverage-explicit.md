---
schema_version: 1
name: Make failure-cluster truncation coverage explicit
status: backlog
template: feature-impl
created_at: 2026-12-31T05:04:08.641Z
updated_at: "2026-12-31T05:04:20.063Z"
feature_id: N

dependencies: ["1757"]
---

## 1758. Make failure-cluster truncation coverage explicit

### Background

Captured from the creation title: "Make failure-cluster truncation coverage explicit".

### Requirements

- [ ] R1. A capped producer is marked as truncated in the analysis result
- [ ] R2. The warning exposes the configured cap and a safe scanned-count lower bound
- [ ] R3. Existing failure-cluster rows and performance remain bounded

### Acceptance Criteria

- [ ] AC1 — Failure-cluster coverage is explicit

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

- [ ] Extend the failure-cluster result and warning metadata with bounded coverage fields
- [ ] Preserve the current cap-plus-one query strategy
- [ ] Add focused domain and app regression tests

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: N

### History
