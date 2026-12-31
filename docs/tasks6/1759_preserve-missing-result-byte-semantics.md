---
schema_version: 1
name: Preserve missing result-byte semantics
status: todo
template: feature-impl
created_at: 2026-12-31T05:04:09.106Z
updated_at: "2026-12-31T05:23:51.389Z"
feature_id: N

dependencies: ["1757"]
---

## 1759. Preserve missing result-byte semantics

### Background

Captured from the creation title: "Preserve missing result-byte semantics".

### Requirements

- [ ] R1. Missing result bytes remain null through query, service, artifact, and contract layers
- [ ] R2. A measured zero remains distinguishable from an unavailable measurement
- [ ] R3. Existing consumers and valid measured values remain compatible

### Acceptance Criteria

- [ ] AC1 — Missing result bytes stay missing

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Preserve nullable SQL sums. Count measured calls alongside each sum so partial coverage remains visible in both renderers. Legacy artifacts retain their numeric values.

### Plan

- [ ] Trace every resultBytes caller and update the narrowest shared representation
- [ ] Add regression coverage for null, zero, and positive values
- [ ] Run app, domain, and contract tests

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: N

### History

- 2026-12-31T05:23:51.389Z backlog → todo (system)

