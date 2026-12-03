---
schema_version: 1
name: Retire guests, attached occupants and the hidden agent join/leave/wait/report verbs
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.791Z
updated_at: "2026-12-03T00:35:14.750Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1511"]
---

## 1512. Retire guests, attached occupants and the hidden agent join/leave/wait/report verbs

### Background

Implements: R6 — Guests, attached occupants and the hidden guest verbs are removed

Entry gate: operator consent A2A-2. Discovery found no .spur/run/guests directory (0 guest records).
- packages/app/src/services/fleet-guest-service.ts (737 lines) plus guest-lease-renewer.ts.
- occupant-wait.ts (276 lines), consumed only by apps/cli/src/commands/agent/wait.ts.
- The hidden verbs apps/cli/src/commands/agent/{join,leave,wait,report}.ts.
- The plugin skill sp:fleet-join.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. Delete fleet-guest-service.ts and guest-lease-renewer.ts, and their packages/app index exports. Keep process-identity.ts and its exports: K46 task 1519 makes SupervisorService its consumer (docs/design/project-switcher.md §15).
- [ ] R2. Remove `spur agent join|leave|wait|report` (apps/cli/src/commands/agent/{join,leave,wait,report}.ts) and their tests; delete occupant-wait.ts, whose only consumer is the `wait` verb, once no other caller remains.
- [ ] R3. Retire or rewrite sp:fleet-join so an interactive session takes inbox work via sp_message_inbox / sp_message_reply; update the spur-cli references.
- [ ] R4. No code reads .spur/run/guests.

### Acceptance Criteria

- [ ] AC1 — Guests, attached occupants and the hidden guest verbs are removed

Task-local checks: `spur agent --help` lists no join/leave/wait/report; `rg "fleet-guest|guests/" packages apps plugins` empty.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: delete outright — zero recorded usage and the verbs are already hidden (ADR-148). Rejected: keep as deprecated aliases (carries 1k+ lines for no caller). Invariants: spur message verbs and sp_message tools unchanged.

### Plan

1. rg every caller of fleet-guest-service / occupant guest paths.
2. Delete services, verbs, tests.
3. Update plugin skill and spur-cli reference.
4. `bun run plugin-smoke`; focused CLI tests.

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

