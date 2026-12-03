---
schema_version: 1
name: Fold AgentCoordinationService into InboxService and FleetService
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.791Z
updated_at: "2026-12-03T00:03:49.476Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1512"]
---

## 1513. Fold AgentCoordinationService into InboxService and FleetService

### Background

Implements: R7 — AgentCoordinationService is folded into the inbox and fleet services

agent-coordination-service.ts (570) is imported by app index, self-status, task-locator, fleet-dispatcher, workflow-engine-factory, server context and CLI agent/{report,shared,wait,list,status,trace}, message/send and task/update.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. Messaging calls move to InboxService; spec listing and assignment move to FleetService.
- [ ] R2. Delete agent-coordination-service.ts; repoint its importers (packages/app index, self-status, task-locator, fleet-dispatcher, workflow-engine-factory, apps/server context, CLI agent/{shared,list,status,trace}, message/send, task/update).
- [ ] R3. InboxDao is imported only by inbox-service.ts: also route the direct InboxDao uses in integrations-service.ts and agent-loop-service.ts through InboxService, and enforce it with a spur rule.
- [ ] R4. spur message verbs and sp_message tools keep inputs and JSON outputs byte-identical.

### Acceptance Criteria

- [ ] AC1 — AgentCoordinationService is folded into the inbox and fleet services

Task-local checks: golden JSON fixtures identical; `spur rule run` boundary rule passes.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: fold into existing owners rather than rename — removes a pass-through layer. Rejected: keep as facade (two ways to send). Invariant: one inbox writer.

### Plan

1. Snapshot JSON outputs of spur message send/inbox/reply and agent list/status as golden fixtures.
2. Repoint importers.
3. Delete the service; add/extend a spur rule for InboxDao import boundary.
4. Goldens unchanged.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)

