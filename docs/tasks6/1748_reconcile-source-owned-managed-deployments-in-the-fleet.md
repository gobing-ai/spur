---
schema_version: 1
name: Reconcile source-owned managed deployments in the fleet
status: todo
template: standard
created_at: 2026-12-29T20:18:16.257Z
updated_at: "2026-12-29T21:54:59.816Z"
feature_id: G95
priority: P0
complexity: complex

---

## 1748. Reconcile source-owned managed deployments in the fleet

### Background

SP-FLEET-001 · Feature G95 R1, R2. FleetService allocates project-qualified identities. Preserve that allocator so saved references survive a roster refresh. See packages/app/src/services/fleet-service.ts:626 and docs/design/universal-agent-fleet.md:44.

### Requirements

- [ ] R1. Reconcile a mixed roster without taking ownership of other members. When the operator applies the same authorized roster twice, the second plan has no changes and the reviewer and project-qualified IDs are unchanged.
- [ ] R2. Reject a stale plan and drain a removed deployment. When a stale retirement plan is applied and then a fresh removal is requested, Spur rejects the stale write and drains the member while preserving history and the active attempt.

### Acceptance Criteria

- [ ] AC1 — Reconcile a mixed roster without taking ownership of other members
- [ ] AC2 — Reject a stale plan and drain a removed deployment

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the fleet declaration and FleetService with an owner and revision checked plan. Preserve stable IDs and disable new claims before retirement. The main review risk is registry revision races.

Integrated proof for R1, R2 on the assembled tree before certification. Seed two project configs and inject an unrelated edit between preview and apply. Compare both roster revisions, a second empty plan and active-claim history.

### Plan

- [ ] Start from packages/app/src/services/fleet-service.ts:626. Add a failing fixture for registry revision races and capture the baseline.
- [ ] Extend the fleet declaration and FleetService with an owner and revision checked plan. Preserve stable IDs and disable new claims before retirement.
- [ ] After integration, verify G95 R1, R2. Seed two project configs and inject an unrelated edit between preview and apply.
- [ ] Compare both roster revisions, a second empty plan and active-claim history. Attach a sanitized transcript and actual observations to 1748.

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

