---
schema_version: 1
name: Card-based member routing with an ephemeral one-task member loop
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.790Z
updated_at: "2026-12-03T00:03:49.476Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1510"]
---

## 1511. Card-based member routing with an ephemeral one-task member loop

### Background

Implements: R3 — A member name resolves to a card and the card decides the route; R4 — A local task with no live member runs on an ephemeral member loop; R5 — The ephemeral member costs at most ten percent over the cold subprocess

Entry gate: operator consent C2 (cold subprocess → ephemeral member) and A2A-1 recorded on the ADR-148 amendment before merge. Today agent-run-executor.ts and member-dispatch.ts branch warm / a2a / cold.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. `spur agent run --agent <name>` resolves the name to a card: local → A2aTaskService; remote card URL → existing `a2a` client; unknown → today's non-member --agent meaning.
- [ ] R2. When no live loop holds the member, agent-loop-service runs in one-task mode: claim, run the member executor, settle the receipt, exit.
- [ ] R3. Exit ≠0 → FAILED with exit code; timeout → FAILED reason timeout; partial work kept at its path; crash mid-turn → outcome-unknown after lease expiry, never re-sent.
- [ ] R4. Remove the warm/a2a/cold branching; the result records only which route served it.
- [ ] R5. Run scripts/commands/fleet-e2e-turn-perf.ts for cold and ephemeral; ephemeral p50 ≤ 1.10× cold, receipt under docs/reports; above the bound, run the subprocess executor as an adapter behind the same contract.

### Acceptance Criteria

- [ ] AC1 — A member name resolves to a card and the card decides the route
- [ ] AC2 — A local task with no live member runs on an ephemeral member loop
- [ ] AC3 — The ephemeral member costs at most ten percent over the cold subprocess

Task-local checks: perf receipt committed under docs/reports with both p50s and machine/agent.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: reuse agent-loop-service in one-task mode so local work always flows through the inbox and one receipt path. Rejected: keep the cold subprocess rung (a fourth contract) or auto-start spur self serve (hidden daemon). Invariants: outcome-unknown never re-dispatches; not-started is the only state that may step members; ADR-145 warm turns unchanged when a loop is live.

### Plan

1. Failure list first: exit≠0, timeout, kill mid-turn, unknown name, remote card.
2. Card resolution in FleetService.
3. One-task mode in agent-loop-service.
4. Delete delivery branching in agent-run-executor/member-dispatch.
5. Perf lane receipt; adapter fallback only if the gate fails.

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

