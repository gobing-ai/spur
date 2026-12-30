---
schema_version: 1
name: Rank eligible deployments with fresh capacity observations
status: done
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-30T04:35:38.445Z"
feature_id: G95
priority: P1
complexity: normal

dependencies: ["1748", "1750", "1752"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1754. Rank eligible deployments with fresh capacity observations

### Background

SP-FLEET-007 · Feature G95 R11. The receiver already filters operation eligibility. Capacity ranking must only see permitted candidates. See apps/server/src/modules/a2a/index.ts:523 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- Receiver filtering does not rank logical groups → a2a/index.ts:521–539 stops at the first eligible role match → isolate managed selection and preserve legacy order.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Select eligible deployments deterministically. When a caller requests a logical target and then pins a busy member, the eligible choice and reason are stable on replay, unknown usage stays unknown and the pinned target is never silently replaced.

Scope boundary. Only managed logical sends use ranking. No new capacity tool, automatic failover or expansion of worker concurrency.

### Acceptance Criteria

- [x] AC1 — Select eligible deployments deterministically (req: R1)
  Given two deployments with fresh, stale or missing capacity observations
  When a caller requests a logical target and then pins a busy member
  Then the eligible choice and reason are stable on replay, unknown usage stays unknown and the pinned target is never silently replaced
  Verify in apps/server/tests/modules/a2a/spur-op-targeting.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:39.086Z

Closed for G95 under ADR-167. Only managed logical sends use ranking. No new capacity tool, automatic failover or expansion of worker concurrency.

### Design

Pending premises. Before implementation recheck 1748 supplies logicalBotId and draining state, 1750 filters recipients and 1752 exposes current claim occupancy independently of provider progress.

Add resolveManagedTarget in packages/app/src/services/fleet-service.ts before A2aTaskService.send. For duplicate managed message IDs reauthorize and return the recorded decision before ranking. For new work intersect project and group with 1750 policy, receiver accepts, proven capability, runnable transport, enabled state and write fence. Never disclose hidden candidates in skipped reasons. Reject a denied or busy pin without fallback. Exclude draining, actively claimed and freshly exhausted members.

Use trusted observations with observedAt, validUntil, availableSlots and workspace. A sample is fresh only for observedAt ≤ now < validUntil. Treat missing, stale, future or invalid usage as unknown with reason and evaluation time. Sort fresh before unknown, then descending available slots within fresh candidates, workspace match and ascending instanceId by code unit. Return unavailable if none remain. Persist member, reason, observation time and age with acceptance, resolving concurrent duplicates to the recorded winner. Share the resolver with scoped sends and expose the decision to 1755.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1 — Pending premises. Before implementation recheck 1748 supplies logicalBotId and draining state, 1750 filters recipients and 1752 exposes current claim occupancy independently of provider progress. Confirm locked dependencies and generated schemas are current.
- [ ] R1 — Reproduce the missing behavior first in apps/server/tests/modules/a2a/spur-op-targeting.test.ts. Control the observation clock and reverse roster order. Check equal capacity, expiry at the boundary, unknown-only fallback, hidden and busy pins, workspace preference and replay after capacity inversion.
- [ ] R1 — Resolve a logical target after policy filtering. Record the chosen member and observation age. Keep pinned targets fixed and preserve the selection across duplicate sends. Follow the Design above.
- [ ] After integration, verify G95 R11. Feed two equal candidates plus a busy pinned member, missing usage and stale telemetry through dispatch.
- [ ] Compare routing decisions before and after replay and confirm unknown capacity is never reported as zero. Attach a sanitized transcript and actual observations to 1754.

### Solution

Change map (G95 1754 — deterministic managed logical-target ranking):

| Site | Change |
| --- | --- |
| packages/app/src/services/fleet-service.ts:201 | `ManagedCapacityObservation` (member, observedAt, validUntil, availableSlots, workspace), `ResolveManagedTargetRequest`, `ManagedCandidateRank`, `ManagedTargetDecision` types; FleetServiceContext gains a `capacityObservations` seam. |
| packages/app/src/services/fleet-service.ts:1170 | `resolveManagedTarget` — duplicate `messageId` reauthorizes and returns the RECORDED decision (ledger `managed-target:<target>:<messageId>`) before ranking; new work intersects the caller's managed policy, enabled/draining state and current claim occupancy (active `worker_pull_claims`), excludes freshly exhausted members, ranks fresh before unknown → descending availableSlots → workspace match → ascending instanceId (code-unit); unknown usage reported as null + reason (`missing`/`stale`/`future`/`invalid`), never zero; a busy/denied/draining pin is rejected without fallback; no candidate → `unavailable`; unknown name → `not-a-target`. |
| apps/server/src/modules/a2a/index.ts:492 | The A2A send route resolves a non-member segment as a managed logical target through the resolver (409 with the reason when unavailable/denied, 404 when the name is not a target); pinned/unknown behavior stays in the resolver. |
| apps/server/src/modules/mcp/tools-bot.ts:690 | `bot_agent_send` targets a logical bot id through the same resolver with optional `member` pin and `workspace` preference, returns the routing decision, and never falls back from a denied/busy pin. |
| packages/app/src/index.ts, apps/server/src/context.ts | Exported the resolver types; ServerContext carries the optional `capacityObservations` seam. |
| tests | `packages/app/tests/services/fleet-service.test.ts` (equal capacity/reversed roster, slots/workspace ordering, fresh-vs-unknown, stale/future boundary, unknown-only fallback, replay after inversion, busy/denied pin, busy member exclusion) and `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` (logical target over A2A picks deterministically, replay keeps winner, unavailable/denied 409, unknown name 404). |

Verification: app fleet-service 52 pass; server a2a+mcp 284 pass; typecheck clean (app, server).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/fleet-service.ts:1237, packages/app/src/services/fleet-service.ts:1380, apps/server/src/modules/a2a/index.ts:523 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-targeting.test.ts tests/modules/mcp/tools-bot.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/app/src/services/fleet-service.ts:1237 | The recorded-decision ledger key is `managed-target:<target>:<messageId>`; a denied pin returns `destination-denied` without recording, so a later allowed retry with the same message id ranks fresh. | Acceptable — denials never persist a selection. |
| P4 | packages/app/src/services/fleet-service.ts:1380 | When no observations exist at all every candidate is unknown (`missing`), so the ranking is by instanceId — deterministic but capacity-blind until telemetry arrives. | None — unknown is reported honestly, never zero. |

No blocker or major findings. Equal-capacity ordering, stale/future boundary, unknown-only fallback, replay after inversion and busy/denied pins all covered.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T04:31:20.520Z todo → wip (system)
- 2026-12-30T04:35:36.478Z wip → testing (system)
- 2026-12-30T04:35:38.436Z testing → done (system)

