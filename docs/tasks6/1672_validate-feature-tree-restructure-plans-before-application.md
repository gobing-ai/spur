---
schema_version: 1
name: Validate feature-tree restructure plans before application
status: wip
template: standard
created_at: 2026-12-22T08:12:04.020Z
updated_at: "2026-12-22T08:12:26.989Z"
feature_id: I34

---

## 1672. Validate feature-tree restructure plans before application

### Background

Captured from the creation title: "Validate feature-tree restructure plans before application".

### Requirements

- [ ] R1. Feature-tree plans validate hierarchy cycles, child-slot collisions, descendant mappings, task edges, and source drift before writes.
- [ ] R2. Apply rejects a plan whose source tree changed after dry-run.
- [ ] R3. Existing feature move behavior remains compatible and no partial wave is silently accepted.

### Acceptance Criteria

- [ ] AC1 — A valid dry-run plan records the complete feature mapping and affected task edges.
- [ ] AC2 — A stale or colliding plan is rejected before any feature or task file is written.
- [ ] AC3 — An accepted plan applies through the existing CLI and refresh/check remain green.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing `FeatureService.move()` dry-run result as the plan payload and bind application to a digest of the current feature/task inputs. Validate the mapping and affected task edges before invoking the existing move operation. Keep the command as orchestration and keep CLI-gated corpus writes in the service.

### Plan

Trace dev-feature-change and FeatureService.move callers. Define the smallest plan validation and stale-input check using existing move output. Add focused service/command tests. Run feature parity and targeted application tests.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:12:18.048Z backlog → todo (system)
- 2026-12-22T08:12:26.989Z todo → wip (system)

