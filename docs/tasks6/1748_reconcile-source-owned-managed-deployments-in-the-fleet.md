---
schema_version: 1
name: Reconcile source-owned managed deployments in the fleet
status: todo
template: standard
created_at: 2026-12-29T20:18:16.257Z
updated_at: "2026-12-29T22:08:22.479Z"
feature_id: G95
priority: P0
complexity: complex

estimate_hours: 12
---

## 1748. Reconcile source-owned managed deployments in the fleet

### Background

SP-FLEET-001 · Feature G95 R1, R2. FleetService allocates project-qualified identities. Preserve that allocator so saved references survive a roster refresh. See packages/app/src/services/fleet-service.ts:626 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- The allocator alone cannot fence changes → packages/config/src/executor-update.ts:185 locks executor edits only → share the file transaction and check the full project revision.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Reconcile a mixed roster without taking ownership of other members. When the operator applies the same authorized roster twice, the second plan has no changes and the reviewer and project-qualified IDs are unchanged.
- [ ] R2. Reject a stale plan and drain a removed deployment. When a stale retirement plan is applied and then a fresh removal is requested, Spur rejects the stale write and drains the member while preserving history and the active attempt.

Scope boundary. Use the project declaration for managed membership. No new CLI, global config edits or provider settings.

### Acceptance Criteria

- [ ] AC1 — Reconcile a mixed roster without taking ownership of other members (req: R1)
  Given a project with a manually registered reviewer and a managed source proposing two chief deployments
  When the operator applies the same authorized roster twice
  Then the second plan has no changes and the reviewer and project-qualified IDs are unchanged
  Verify in packages/app/tests/services/fleet-service.test.ts and apps/server/tests/modules/a2a/worker-routes.test.ts.

- [ ] AC2 — Reject a stale plan and drain a removed deployment (req: R2)
  Given a managed member has an active claim and the registry revision has advanced
  When a stale retirement plan is applied and then a fresh removal is requested
  Then Spur rejects the stale write and drains the member while preserving history and the active attempt
  Verify in packages/app/tests/services/fleet-service.test.ts and apps/server/tests/modules/a2a/worker-routes.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:08:21.155Z

Closed for G95 under ADR-167. Use the project declaration for managed membership. No new CLI, global config edits or provider settings.

### Design

No prerequisite. Verify the project config writer and member lock against the checkout before editing.

In packages/config/src/index.ts extend FleetMemberSchema with optional managed metadata {sourceOwner, logicalBotId, capabilities, policyRef, draining}. Require explicit id for managed entries. In FleetService add planManagedFleet and applyManagedFleet for an authorized project/source, expectedRevision and desired members. Hash raw project config bytes for the revision. Under the shared config lock reload and replan, reject stale input, duplicate IDs, ownership conflicts, invalid transports or changes to unrelated allocated IDs. Diff by explicit ID, preserving order, comments and unmanaged entries. Return create/update/unchanged/conflict/drain per member. Skip writes for no changes. Reuse validation, backup, precommit byte check and atomic rename from executor-update.ts.

On omission mark draining. Serialize with WorkerPullService.claim under its member lock and recheck fresh eligibility before claim. Exclude draining members from new dispatch, retain heartbeat and completion. Only explicit retirement after settlement removes the declaration. Preserve history. Hand stable addresses to 1749, policy references to 1750 and logical groups to 1754.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1, R2 — No prerequisite. Verify the project config writer and member lock against the checkout before editing. Confirm locked dependencies and generated schemas are current.
- [ ] R1, R2 — Reproduce the missing behavior first in packages/app/tests/services/fleet-service.test.ts and apps/server/tests/modules/a2a/worker-routes.test.ts. Map config → memberAddresses → A2A admission → InboxDao and WorkerPullService. Race two applies and a pull claim, test conflicting ownership and reload both projects after drain and retirement.
- [ ] R1, R2 — Extend the fleet declaration and FleetService with an owner and revision checked plan. Preserve stable IDs and disable new claims before retirement. Follow the Design above.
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

