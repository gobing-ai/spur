---
schema_version: 1
name: Delete the cycle-only evolution modules and keep data, canary and aggregator callers
status: todo
template: feature-impl
created_at: 2026-12-03T00:38:51.194Z
updated_at: "2026-12-03T00:39:03.636Z"
feature_id: I626
priority: P2
tags:
  - app
  - rsi
  - i626

dependencies: ["1523"]
---

## 1524. Delete the cycle-only evolution modules and keep data, canary and aggregator callers

### Background

Implements: R1 — The evolution caller audit is recorded before any deletion; R2 — Cycle-only evolution modules are deleted and the cycle degrades to not-configured; R3 — Evolution data, canary settlement and projects signals keep working

Blocked on consent EV. The audit in the satellite shows rsi-loop-service, ratchet-runner, gepa-skill-optimizer, autonomy-policy and tier-promotion (1,737 lines) have no production caller outside rsi-loop, except isSpurSourceRepo (packages/app/src/workflow/actions/evolution.ts:9,111). evolution.cycle already skips as not-configured when loopService is absent (actions/evolution.ts:127-133). Kept callers: apps/server/src/serve.ts:11,543 (canary), apps/cli/src/commands/projects.ts (projects signals), config/workflows/history-anatomy.yaml (proposal-ingest, memory).

Design: docs/design/rsi-cross-project-compounding-and-gepa.md § Freeze to live callers (I626, proposed); eval report .spur/run/fbfe2f9c-a783-424f-b535-38ec4aa1919a-idea-eval-report.md.

### Requirements

- [ ] R1. Re-run the satellite caller audit against the tree and correct it if drifted; record consent EV.
- [ ] R2. Move isSpurSourceRepo into packages/app/src/evolution/cross-project-aggregator.ts and repoint actions/evolution.ts.
- [ ] R3. Delete rsi-loop-service.ts, ratchet-runner.ts, gepa-skill-optimizer.ts, autonomy-policy.ts, tier-promotion.ts, their packages/app/tests/evolution tests and their packages/app/src/index.ts exports; drop loopService/caps wiring from production-deps.ts.
- [ ] R4. evolution.cycle returns { skipped: evolution-not-configured } (packages/app/tests/workflow/actions/evolution.test.ts).
- [ ] R5. workflow proposals/proposal-ingest/memory/trial-record, serve canary settlement and projects signals keep output and exit codes; no evolution rows are deleted.
- [ ] R6. plugins/sp/commands/dev-rsi.md no longer cites AUTONOMY_TIER_RULES; spur decision is untouched.

### Acceptance Criteria

- [ ] AC1 — The evolution caller audit is recorded before any deletion
- [ ] AC2 — Cycle-only evolution modules are deleted and the cycle degrades to not-configured
- [ ] AC3 — Evolution data, canary settlement and projects signals keep working

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: delete the cycle engine, keep the existing not-configured skip as the degraded path. Rejected: stubbing the modules (dead code kept under coverage) and extracting a plugin package (more work, no consumer). Invariant: no schema or migration change; evolution tables keep their data.

### Plan

1. Failure cases first: a remaining import of a deleted module, coverage threshold entries for deleted files in bunfig.toml, serve canary path importing via index, projects signals importing tier-promotion transitively.
2. Move isSpurSourceRepo.
3. Delete modules, tests and exports; trim production-deps.
4. rg -n "rsi-loop-service|ratchet-runner|gepa-skill-optimizer|autonomy-policy|tier-promotion" packages apps plugins returns only docs history.
5. (cd packages/app && bun test tests/evolution tests/workflow/actions/evolution.test.ts); (cd apps/cli && bun test tests/commands/projects-signals.test.ts); bun run spur-check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
