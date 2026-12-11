---
schema_version: 1
name: Pinned preferredPort in projects.json honored by every start path
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.526Z
updated_at: "2026-12-11T06:55:29.620Z"
feature_id: K47
priority: P2
estimate_hours: 3

dependencies: ["1569"]
---

## 1570. Pinned preferredPort in projects.json honored by every start path

### Background

Implements: R6 — A projects.json entry can carry a pinned preferredPort without a schema version bump; R7 — Start binds the pinned port and never silently moves to another port; R8 — Band allocation never hands out another entry's pinned port; R9 — projects add --port sets, validates and clears the pinned port; R10 — The projects.json ownership boundary is recorded in the ADR and design satellite; R15 — The spur-cli projects reference documents the new flags in the same change.

Today `port` mixes runtime state (0 = stopped) and the operator's wish for a stable port (packages/config/src/projects.ts:15). ADR-037 amendment and docs/design/project-gateway.md §11 were written at design time.

**Refine corrections (2026-12-10)**
- Latent defect found: `startRegisteredProject` with an explicit port (project-start.ts:474) never checks the port is free. If a foreign listener holds it, the readiness poll `isPortLive(allocatedPort)` (project-start.ts:510) sees the foreign listener as live, reports success and records the port. The strict pin must pre-check with `isPortAvailable` and fail naming the port; the same pre-check fixes `start --port`.
- `allocatePort(preferredPort, reserved)` (project-registry.ts:500) already has a *soft* preferred-port parameter that silently falls back to the band. It must NOT be used for the pin; the pin is resolved in `startRegisteredProject`. Pins join `claimedPorts` (project-registry.ts:~516).
- Precedence clarified: live registered port → alreadyRunning; owner-claim adoption (project-start.ts:461) still wins (a live serve is adopted, not killed); then explicit `--port`; then `preferredPort` (strict); then band allocation.
- Verified: `upsert` (project-registry.ts:392) merges onto the existing entry, so path-heal and re-`add` without `--port` preserve the pin once the schema carries the key; the gateway lazy start (apps/cli/src/commands/self/serve.ts:150) routes through `startRegisteredProject`, so one change covers CLI and gateway.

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

Chosen: separate optional config field `preferredPort` beside runtime `port`, because overloading `port` would make stop erase the pin. Rejected: schema_version 2 (older binaries would refuse the file). Strict bind: an explicit pin never falls back, so a bookmark never silently points at another project. Ceiling: an older binary rewriting the file drops the key.

Contract:
- Schema: `projectEntrySchema.preferredPort: z.number().int().min(1024).max(65535).optional()` under `schema_version: 1`.
- `ProjectRegistry.upsert` accepts `preferredPort?: number`; `0` deletes the key; validation next to prefix validation: range 1024–65535, not the configured gateway port, not another local entry's pin, refused for remote hosts. Errors name the conflicting value/entry; nothing is written on refusal.
- `startRegisteredProject`: after the alreadyRunning and owner-adoption checks, `port = options.port>0 ? options.port : entry.preferredPort ?? allocatePort(undefined, reserved)`. For any non-allocated port, `await isPortAvailable(port)` first; false → throw `Port <n> for project "<name>" is in use (pinned in projects.json; free it or run \`spur projects add <path> --port 0\`)`; runtime `port` stays 0.
- `allocatePort` claimed set = runtime ports ∪ all `preferredPort` values.
- CLI: `projects add <path> --port <n>` reuses `SHARED_OPTIONS.portProjects` with `parseInt`; `projects list --json` exposes `preferredPort` (consumed by 1571's pinned badge).

### Plan

- [ ] Write tests first: registry round-trip preserves `preferredPort` across setPort/upsert; allocation skips pins; strict-bind throws naming the port when a stub listener holds it and leaves port 0; `add --port` validation matrix (range, gateway port, duplicate pin, remote host, 0 clears) with no write on refusal
- [ ] Extend schema + upsert validation
- [ ] Add free-port pre-check and pin resolution in startRegisteredProject; add pins to allocatePort claimed set
- [ ] Add `--port` to projects add; expose preferredPort in list JSON
- [ ] Reconcile ADR-037 amendment / design §11 / spur-cli projects reference with the code; run parity tests

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
