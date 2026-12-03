---
schema_version: 1
name: A2aTaskService in packages/app with one task-state vocabulary
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.787Z
updated_at: "2026-12-03T00:03:49.476Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

---

## 1510. A2aTaskService in packages/app with one task-state vocabulary

### Background

Implements: R1 — One app-layer A2A task service owns send, get, cancel and card; R2 — Every dispatch result uses one A2A task-state vocabulary; R10 — Same-message and crash cases keep the inbox guarantees; R12 — An unreachable remote card is reported as not started

Behaviour-preserving extraction. The A2A receiver projection and route logic live in apps/server/src/modules/a2a/{index.ts,projection.ts}; member-dispatch.ts, a2a-member-transport.ts and fleet-service.ts each carry their own result type. This task creates the contract every later task routes through.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. Add `A2aTaskService` (send/get/cancel/card) in packages/app/src/services over InboxService and CoordinationRunDao, absorbing projection.ts and the send/cancel logic from the server module.
- [ ] R2. apps/server/src/modules/a2a keeps only Hono route binding, auth and the A2A error envelope; no inbox or run-row access.
- [ ] R3. One mapping module yields A2A TaskState + metadata {runId, outcome: outcome-unknown|not-started, remoteBranch}; delete MemberDispatchResult, FleetReceiptStatus, A2aTurnResult and ReceiptExecutor elsewhere.
- [ ] R4. Local callers (StrategyRuntime, agent.run executor, spur agent run, sp_message tools) call the service directly; no loopback HTTP.
- [ ] R5. Duplicate messageId replays one task; write-shaped work to a card without urn:spur:write-fencing:v1 is refused before enqueue; unreachable remote card → not-started with nothing persisted.

### Acceptance Criteria

- [ ] AC1 — One app-layer A2A task service owns send, get, cancel and card
- [ ] AC2 — Every dispatch result uses one A2A task-state vocabulary
- [ ] AC3 — Same-message and crash cases keep the inbox guarantees
- [ ] AC4 — An unreachable remote card is reported as not started

Task-local checks: a2a-serve-e2e and a2a-two-install-e2e receipts unchanged in shape; `rg "MemberDispatchResult|FleetReceiptStatus|A2aTurnResult|ReceiptExecutor"` hits only the mapping module.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: move, not wrap — the projection becomes the service and the server imports it (ADR-021 thin transports). Rejected: keep the server module and call it over loopback HTTP (extra hop, auth for local calls). Invariants: one inbox writer (ADR-143); request key a2a:<member>:<messageId> unchanged; ADR-126 A4 meanings unchanged; public card / bearer-only routes unchanged. Signatures: send(member, message) → Task; get(member, taskId) → Task; cancel(member, taskId) → Task; card(member, origin) → AgentCard.

### Plan

1. Write the failure list (dup send, crash after enqueue, unfenced write, unreachable card) as E2E/integration cases first.
2. Create A2aTaskService by moving projection.ts and route bodies.
3. Introduce the mapping module; migrate member-dispatch, a2a-member-transport and fleet-service result types.
4. Repoint local callers.
5. `bun run a2a-serve-e2e` and `bun run a2a-two-install-e2e` stay green (9/9).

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

