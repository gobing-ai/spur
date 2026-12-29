---
schema_version: 1
name: Authorize bounded artifact publication and retrieval
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T21:55:04.451Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1751", "1752"]
---

## 1753. Authorize bounded artifact publication and retrieval

### Background

SP-FLEET-006 · Feature G95 R10. The existing projection bounds artifact counts. Refer to stored content by scoped handle rather than embedding unbounded payloads. See packages/app/src/services/a2a-task-service.ts:204 and docs/design/universal-agent-fleet.md:68.

### Requirements

- [ ] R1. Validate task-bound artifact exchange. When they call bot_artifact_put and bot_artifact_get and then test a wrong digest, expired reference and revoked access, only the authorized intact transfer succeeds and the task records its opaque reference.

### Acceptance Criteria

- [ ] AC1 — Validate task-bound artifact exchange

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Expose bot_artifact_put and bot_artifact_get with opaque references. Verify owner, size and digest before publishing. Reauthorize retrieval and invalidate expired handles. The main review risk is artifact confidentiality.

Integrated proof for R10 on the assembled tree before certification. Run all ten tools against the project gateway with a temporary storage backend and two members. Capture tool discovery and transfer digests, then prove corrupt, oversized, expired and cross-member reads fail.

### Plan

- [ ] Start from packages/app/src/services/a2a-task-service.ts:204. Add a failing fixture for artifact confidentiality and capture the baseline.
- [ ] Expose bot_artifact_put and bot_artifact_get with opaque references. Verify owner, size and digest before publishing. Reauthorize retrieval and invalidate expired handles.
- [ ] After integration, verify G95 R10. Run all ten tools against the project gateway with a temporary storage backend and two members.
- [ ] Capture tool discovery and transfer digests, then prove corrupt, oversized, expired and cross-member reads fail. Attach a sanitized transcript and actual observations to 1753.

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

