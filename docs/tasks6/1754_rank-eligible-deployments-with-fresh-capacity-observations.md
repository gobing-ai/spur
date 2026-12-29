---
schema_version: 1
name: Rank eligible deployments with fresh capacity observations
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T21:55:05.383Z"
feature_id: G95
priority: P1
complexity: normal

dependencies: ["1748", "1750", "1752"]
---

## 1754. Rank eligible deployments with fresh capacity observations

### Background

SP-FLEET-007 · Feature G95 R11. The receiver already filters operation eligibility. Capacity ranking must only see permitted candidates. See apps/server/src/modules/a2a/index.ts:523 and docs/design/universal-agent-fleet.md:44.

### Requirements

- [ ] R1. Select eligible deployments deterministically. When a caller requests a logical target and then pins a busy member, the eligible choice and reason are stable on replay, unknown usage stays unknown and the pinned target is never silently replaced.

### Acceptance Criteria

- [ ] AC1 — Select eligible deployments deterministically

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Resolve a logical target after policy filtering. Record the chosen member and observation age. Keep pinned targets fixed and preserve the selection across duplicate sends. The main review risk is routing under stale telemetry.

Integrated proof for R11 on the assembled tree before certification. Feed two equal candidates plus a busy pinned member, missing usage and stale telemetry through dispatch. Compare routing decisions before and after replay and confirm unknown capacity is never reported as zero.

### Plan

- [ ] Start from apps/server/src/modules/a2a/index.ts:523. Add a failing fixture for routing under stale telemetry and capture the baseline.
- [ ] Resolve a logical target after policy filtering. Record the chosen member and observation age. Keep pinned targets fixed and preserve the selection across duplicate sends.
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

