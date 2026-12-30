---
schema_version: 1
name: Reconcile source-owned managed deployments in the fleet
status: done
template: standard
created_at: 2026-12-29T20:18:16.257Z
updated_at: "2026-12-30T01:03:25.461Z"
feature_id: G95
priority: P0
complexity: complex

estimate_hours: 12
done_forced: "false"
done_reason: unforced close
---

## 1748. Reconcile source-owned managed deployments in the fleet

### Background

SP-FLEET-001 · Feature G95 R1, R2. FleetService allocates project-qualified identities. Preserve that allocator so saved references survive a roster refresh. See packages/app/src/services/fleet-service.ts:626 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- The allocator alone cannot fence changes → packages/config/src/executor-update.ts:185 locks executor edits only → share the file transaction and check the full project revision.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Reconcile a mixed roster without taking ownership of other members. When the operator applies the same authorized roster twice, the second plan has no changes and the reviewer and project-qualified IDs are unchanged.
- [x] R2. Reject a stale plan and drain a removed deployment. When a stale retirement plan is applied and then a fresh removal is requested, Spur rejects the stale write and drains the member while preserving history and the active attempt.

Scope boundary. Use the project declaration for managed membership. No new CLI, global config edits or provider settings.

### Acceptance Criteria

- [x] AC1 — Reconcile a mixed roster without taking ownership of other members (req: R1)
  Given a project with a manually registered reviewer and a managed source proposing two chief deployments
  When the operator applies the same authorized roster twice
  Then the second plan has no changes and the reviewer and project-qualified IDs are unchanged
  Verify in packages/app/tests/services/fleet-service.test.ts and apps/server/tests/modules/a2a/worker-routes.test.ts.

- [x] AC2 — Reject a stale plan and drain a removed deployment (req: R2)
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

Change map (G95 1748 — source-owned managed fleet roster reconciliation):

| Site | Change |
| --- | --- |
| packages/config/src/index.ts:705 | `ManagedFleetMetadataSchema` (sourceOwner, logicalBotId, capabilities, policyRef, draining) and optional `managed` on `FleetMemberSchema` (:725). |
| packages/config/src/index.ts:816 | Entry refine: a managed member requires an explicit stable `id`. |
| packages/config/src/executor-update.ts:173 | `transactConfigDocument` — shared config transaction (per-path lock, external-edit conflict check, `.bak` backup, atomic rename, cache invalidation); `updateConfigDocument` now wraps it (:248). |
| packages/config/src/managed-fleet.ts:22 | `managedFleetConfigPath` + sha256 `configRevision` over the raw project config bytes. |
| packages/config/src/managed-fleet.ts:293 | `planManagedFleet` — per-member create/update/unchanged/conflict/drain; rejects duplicate ids, ownership conflicts, invalid transports and any change moving an unrelated allocated id. |
| packages/config/src/managed-fleet.ts:369 | `applyManagedFleetTransaction` — re-reads, re-plans and edits under the shared lock; rejects `STALE_REVISION`; edits owned entries in place (comments, order and unmanaged entries survive); skips the write when nothing changed; omission sets `managed.draining` instead of deleting. |
| packages/config/src/managed-fleet.ts:414 | `retireManagedFleetMember` — explicit retirement of a drained declaration only. |
| packages/app/src/services/fleet-service.ts:1121 | `planManagedFleet` / `applyManagedFleet` (:1130) delegate to the config transaction; `retireManagedMember` (:1143) refuses while an active pull claim exists (`MEMBER_ACTIVE`); `memberClaimEligible` (:1161) exposes fresh drain eligibility. |
| packages/app/src/services/fleet-service.ts:820 | `resolve` and `memberAddresses` (:616) carry `draining: true` from the declaration. |
| packages/app/src/services/worker-pull-service.ts:61,139 | `claimEligible` seam — `claim` rechecks eligibility under its member lock and returns `null` while draining; heartbeat and completion keep working. |
| apps/server/src/modules/a2a/index.ts:96,767 | Worker routes wire `memberClaimEligible` into the pull service. |
| packages/app/tests/services/fleet-service.test.ts | R1/R2 tests: idempotent mixed-roster reconcile, stale revision rejection, drain + preserved claim/history, retirement gating, duplicate/conflict/invalid-transport refusals. |
| apps/server/tests/modules/a2a/worker-routes.test.ts | Draining member refuses a new claim while heartbeat and completion stay open. |

Verification: `packages/config` executor-update.test.ts 31 pass; `packages/app` fleet-service.test.ts 49 pass; `apps/server` worker-routes.test.ts 8 pass; typecheck clean in packages/config, packages/app and apps/server.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/managed-fleet.ts:295, packages/app/src/services/fleet-service.ts:1123 |
| R2 | MET | packages/config/src/managed-fleet.ts:376, packages/config/src/managed-fleet.ts:421, packages/app/src/services/fleet-service.ts:1145, packages/app/src/services/worker-pull-service.ts:139 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-service.test.ts tests/services/worker-pull-service.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/worker-routes.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-service.test.ts tests/services/worker-pull-service.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/worker-routes.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/config/src/managed-fleet.ts:22 | `managed-fleet.ts` composes the shared atomic transaction plus a raw-byte read; the rule exemption was added beside `executor-update.ts` because the FileSystem seam has no fsync/O_EXCL/lstat. | Keep the exemption scoped to this file. |
| P4 | packages/app/src/services/fleet-service.ts:1145 | `retireManagedMember` checks active pull claims only when a Db seam is provided; a caller without one skips the claim gate. | Wire `openDb`/`getDb` wherever retirement is offered. |

No blocker or major findings. R1 and R2 traceability is evidenced by the typed cert (`review-cert.json`); gate and targeted suites passed (packages/config 424, fleet-service.test.ts 49, worker-routes.test.ts 8).

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T00:48:22.046Z todo → wip (system)
- 2026-12-30T01:03:24.175Z wip → testing (system)
- 2026-12-30T01:03:25.457Z testing → done (system)

