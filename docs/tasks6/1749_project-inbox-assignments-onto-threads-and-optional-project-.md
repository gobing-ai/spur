---
schema_version: 1
name: Project inbox assignments onto threads and optional project work
status: todo
template: standard
created_at: 2026-12-29T20:18:16.259Z
updated_at: "2026-12-29T21:55:00.774Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748"]
---

## 1749. Project inbox assignments onto threads and optional project work

### Background

SP-FLEET-002 · Feature G95 R3. A completed agent turn does not establish corpus completion. Keep verification evidence independent. See packages/app/src/services/a2a-task-service.ts:1189 and docs/design/universal-agent-fleet.md:52.

### Requirements

- [ ] R1. Keep operational work distinct from project completion. When all three turns return evidence and the operator opens their context, one thread shows the notification without a fourth assignment and the WBS still requires its original verification.

### Acceptance Criteria

- [ ] AC1 — Keep operational work distinct from project completion

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse the accepted A2A message ID and coordination run. Store optional parent and project references separately from WBS completion. The main review risk is operational and corpus identity boundaries.

Integrated proof for R3 on the assembled tree before certification. Send three requests and a notification through the project A2A endpoint, then reload the thread. Compare assignment counts, context IDs and the unchanged parent verdict before and after reload.

### Plan

- [ ] Start from packages/app/src/services/a2a-task-service.ts:1189. Add a failing fixture for operational and corpus identity boundaries and capture the baseline.
- [ ] Reuse the accepted A2A message ID and coordination run. Store optional parent and project references separately from WBS completion.
- [ ] After integration, verify G95 R3. Send three requests and a notification through the project A2A endpoint, then reload the thread.
- [ ] Compare assignment counts, context IDs and the unchanged parent verdict before and after reload. Attach a sanitized transcript and actual observations to 1749.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

