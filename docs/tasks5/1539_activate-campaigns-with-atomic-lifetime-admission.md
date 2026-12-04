---
schema_version: 1
name: Activate campaigns with atomic lifetime admission
status: todo
template: feature-impl
created_at: 2026-12-04T20:53:28.227Z
updated_at: "2026-12-04T20:53:57.580Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-admission
estimate_hours: 8

dependencies: ["1534", "1538"]
---

## 1539. Activate campaigns with atomic lifetime admission

### Background

I67 requires explicit bounded activation before recurring experiment spending. Implements: R1 — Keep campaigns inert until explicitly activated; R2 — Enforce aggregate admission across repeated ticks; R6 — Pause stop and expire without losing active child ownership. Existing scheduler.custom admission at packages/app/src/services/scheduler-custom-job-service.ts:18 protects queue job names, not aggregate credits. Released ResourceLeaseDao leases expire; campaign reservations must outlive them.

Execution depends on I64 task 1534 and I66 task 1538, both todo by direct task lookup. A separate I64 worktree is active; preserve its files and consume delivered preparation/lineage contracts. ADR-158 records the planned durable admission boundary, not an implemented capability.

Rubric: parent E22 D3 L3 C1 R1 = 30, force split above 16h into three observable capabilities. This child E8 D1 L3 C1 R1 = 14; explicit activation/control and atomic credit admission are one reviewable invariant. Keep schema, migration, service, workflow operations and real DB proof together.

### Requirements

- [ ] R1. Add strict JSON/YAML campaign definition and preview/activate/pause/resume/stop operations through the bundled campaign workflow, with definitions inert and no implicit scheduler or model/evaluator start.
- [ ] R2. Freeze activation policy/assets, finite lifetime and explicit scope; persist one active campaign lifetime and nonrefundable aggregate experiment, candidate-attempt and wall reservations in the existing project DB.
- [ ] R3. Enforce revision/snapshot guards and unique proposal/child claims atomically under concurrent ticks, duplicate activation and lease loss, without resetting credits or extending expiry.
- [ ] R4. Preserve active child ownership on pause/expiry/stop and expose cleanup-pending states; provide the admission API/schema to dispatch and monitoring tasks without source adoption.

### Acceptance Criteria

- [ ] AC1 — Keep campaigns inert until explicitly activated (req: R1;R2)
- [ ] AC2 — Enforce aggregate admission across repeated ticks (req: R2;R3)
- [ ] AC3 — Pause stop and expire without losing active child ownership (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-campaigns.md §§3–4 and ADR-158. Config owns improvement-campaign.ts schemas; application improvement-campaign/service.ts owns explicit controls, validation and reservations; domain ImprovementCampaignDao owns the additive campaign/admission tables, indexes and atomic guarded batches. Use the next available migration and embedded SQL parity. Counter update requires the newly bound admission revision; replay never consumes credits again. Resource leases optimize controller ownership only. Add preview/activate/control branches to improvement-campaign.yaml and the builtin, not public spur nouns/verbs.

Decisions: required finite limits and original expiry, no refunds, no monetary-cap promise, no file-only/metadata-merge admission. I64/I66 own request resolution and lineage; this task consumes those completed APIs. Initially stop records stopping/cleanup-pending for active children; later dispatch/monitor tasks fulfill native cancellation/reconciliation without weakening this ownership state.

### Plan

1. Wait for 1534/1538, inspect their delivered APIs and active worktree overlap, recheck the next migration number and existing domain/facade exports.
2. Before production code, write real SQLite failure cases in packages/app/tests/improvement-campaign/admission-e2e.test.ts plus domain migration tests: absent activation, duplicate activation, concurrent reservations, zero-row insert, stale revision, exhausted/expired lifetime, lease loss and unknown-cost cap refusal.
3. Add strict campaign schemas, additive migration/embedded parity, DAO atomic methods and immutable activation/artifact publication. Preserve unbound improvement behavior.
4. Implement preview/activate/control workflow operations and finite credit summaries; prove activation launches no experiment and ordinary tasks do not invoke the campaign.
5. Exercise installed preview/activation with a temporary project DB; save definition/hash, actual reservation rows, commands and negative outcomes. Hand the explicit admission/control API to dispatch and monitoring tasks.
6. Run owning-workspace and task gates; do not activate a real scheduler. Feature verification waits until the complete campaign flow and prerequisites are delivered.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
