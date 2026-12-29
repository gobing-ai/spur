---
schema_version: 1
name: Rank eligible deployments with fresh capacity observations
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T22:09:40.888Z"
feature_id: G95
priority: P1
complexity: normal

dependencies: ["1748", "1750", "1752"]
estimate_hours: 8
---

## 1754. Rank eligible deployments with fresh capacity observations

### Background

SP-FLEET-007 · Feature G95 R11. The receiver already filters operation eligibility. Capacity ranking must only see permitted candidates. See apps/server/src/modules/a2a/index.ts:523 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- Receiver filtering does not rank logical groups → a2a/index.ts:521–539 stops at the first eligible role match → isolate managed selection and preserve legacy order.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Select eligible deployments deterministically. When a caller requests a logical target and then pins a busy member, the eligible choice and reason are stable on replay, unknown usage stays unknown and the pinned target is never silently replaced.

Scope boundary. Only managed logical sends use ranking. No new capacity tool, automatic failover or expansion of worker concurrency.

### Acceptance Criteria

- [ ] AC1 — Select eligible deployments deterministically (req: R1)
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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

