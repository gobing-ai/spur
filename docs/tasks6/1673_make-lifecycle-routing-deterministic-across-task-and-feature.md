---
schema_version: 1
name: Make lifecycle routing deterministic across task and feature frontiers
status: backlog
template: standard
created_at: 2026-12-22T08:12:04.540Z
updated_at: "2026-12-22T08:12:04.558Z"
feature_id: I34

---

## 1673. Make lifecycle routing deterministic across task and feature frontiers

### Background

Captured from the creation title: "Make lifecycle routing deterministic across task and feature frontiers".

### Requirements

Move deterministic candidate resolution, dependency admission, frozen-set identity, and route reasons onto existing Spur task preflight and batch-plan surfaces. Keep next-router as the semantic consumer and preserve command names. Acceptance criteria: task and feature route decisions name their evidence and reason, selectors freeze before execution, dependencies and status filters use live CLI contracts, and focused route tests pass.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Map next-router and next-feature call sites to live task preflight and batch-plan services. Remove duplicated or stale parsing where the backend already owns it. Add a focused route contract fixture. Run plugin parity tests and CLI checks.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
