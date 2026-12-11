---
schema_version: 1
name: Pinned preferredPort in projects.json honored by every start path
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.526Z
updated_at: "2026-12-11T06:45:50.094Z"
feature_id: K47
priority: P2
estimate_hours: 3

dependencies: ["1569"]
---

## 1570. Pinned preferredPort in projects.json honored by every start path

### Background

Implements: R6 — A projects.json entry can carry a pinned preferredPort without a schema version bump; R7 — Start binds the pinned port and never silently moves to another port; R8 — Band allocation never hands out another entry's pinned port; R9 — projects add --port sets, validates and clears the pinned port; R10 — The projects.json ownership boundary is recorded in the ADR and design satellite; R15 — The spur-cli projects reference documents the new flags in the same change.

Today `port` mixes runtime state (0 = stopped) and the operator's wish for a stable port (packages/config/src/projects.ts:15). ADR-037 amendment and docs/design/project-gateway.md §11 were written at design time.

### Requirements

- [ ] R1. `projectEntrySchema` accepts optional `preferredPort` under schema_version 1; registry rewrites preserve it.
- [ ] R2. `startRegisteredProject` (CLI and gateway lazy start) binds `preferredPort` when set and fails naming the port when it is held; runtime port stays 0 on failure.
- [ ] R3. `allocatePort` treats every entry's `preferredPort` as claimed.
- [ ] R4. `spur projects add <path> --port <n>` sets the pin, `--port 0` clears it; out-of-range, gateway-port, duplicate-pin and remote-host values are refused without writing.
- [ ] R5. ADR-037 amendment and design §11 match the shipped behavior; the spur-cli reference documents `add --port`.

### Acceptance Criteria

- [ ] AC1 — A projects.json entry can carry a pinned preferredPort without a schema version bump
- [ ] AC2 — Start binds the pinned port and never silently moves to another port
- [ ] AC3 — Band allocation never hands out another entry's pinned port
- [ ] AC4 — projects add --port sets, validates and clears the pinned port
- [ ] AC5 — The projects.json ownership boundary is recorded in the ADR and design satellite
- [ ] AC6 — The spur-cli projects reference documents the new flags in the same change

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: separate optional config field `preferredPort` beside runtime `port`, because overloading `port` would make stop erase the pin. Rejected: schema_version 2 (older binaries would refuse the file). Strict bind: an explicit pin never falls back, so a bookmark never silently points at another project. Validation lives in ProjectRegistry.upsert next to prefix validation. Ceiling: an older binary rewriting the file drops the key.

### Plan

- [ ] Extend schema + registry upsert validation
- [ ] Thread preferredPort into startRegisteredProject and allocatePort claimed set
- [ ] Add `--port` to projects add
- [ ] Reconcile ADR-037 amendment / design §11 / spur-cli reference with the code
- [ ] Tests: registry round-trip, allocation exclusion, strict-bind failure, CLI validation

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
