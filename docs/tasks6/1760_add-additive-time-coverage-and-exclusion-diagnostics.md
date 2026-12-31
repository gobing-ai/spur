---
schema_version: 1
name: Add additive time coverage and exclusion diagnostics
status: todo
template: feature-impl
created_at: 2026-12-31T05:04:09.801Z
updated_at: "2026-12-31T05:23:52.278Z"
feature_id: N

dependencies: ["1757"]
---

## 1760. Add additive time coverage and exclusion diagnostics

### Background

Captured from the creation title: "Add additive time coverage and exclusion diagnostics".

### Requirements

- [ ] R1. Per-source duration coverage is emitted beside derived time decomposition
- [ ] R2. Excluded sessions carry source or reason counts without changing span math
- [ ] R3. Existing decomposition totals reconcile exactly

### Acceptance Criteria

- [ ] AC1 — Time residuals remain mathematically stable

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Accumulate source counters in the existing session loop before exclusion. Allocate only actual valid-span residuals to their source, preserving global arithmetic.

### Plan

- [ ] Extend derived diagnostics from existing stepSupport and exclusion data
- [ ] Keep duration, idle, unattributed, and span calculations unchanged
- [ ] Add focused tests for measured, unmeasured, and excluded sessions

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: N

### History

- 2026-12-31T05:23:52.278Z backlog → todo (system)

