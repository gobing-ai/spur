---
schema_version: 1
name: Deliver work to imported fleet members through the local gateway
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T01:26:34.778Z"
feature_id: G93
priority: P1
tags:
  - auth
  - fleet
estimate_hours: 5

dependencies: ["1709"]
---

## 1710. Deliver work to imported fleet members through the local gateway

### Background

`macmini-coder` is declared with `MACMINI_A2A_URL` and the shared `SPUR_A2A_TOKEN`, so the Mac mini receives this machine's operator token. After pairing, its members should be usable without either variable.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E5 D1 L2 C1 R1 = 10 → decompose; changes the fleet, not the gateway.

Verified premises (2026-12-23):

- The Mac mini member uses this machine's shared token: `.spur/config.yaml:308`
- Member addresses resolve in one place: `packages/app/src/services/a2a-member-address.ts:66`
- The transport has one injectable fetch: `packages/app/src/services/a2a-member-transport.ts:356`
- `authEnv` is a member field: `packages/config/src/index.ts:585`

### Requirements

- [ ] R1. Members in a peer's inventory appear in fleet listings with their origin and availability.
- [ ] R2. Work sent to an imported member goes through the local gateway route with the machine-local token and returns results like a declared remote member.
- [ ] R3. Declared members, including `a2aEnv` with `authEnv`, behave as before and win name conflicts.
- [ ] R4. An unavailable peer fails the send with a clear reason and never resends work whose outcome is unknown.
- [ ] R5. The docs show how to replace a `MACMINI_A2A_URL` style declaration; Spur does not edit the operator's config.

### Acceptance Criteria

- [ ] AC1 — Peer projects and members appear and stay current (req: R1; R2; R3; R4)

Task checks: delivery works with `MACMINI_A2A_URL` and `SPUR_A2A_TOKEN` unset in both installs.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Resolve an imported member to the local gateway address in `packages/app/src/services/a2a-member-address.ts`. The transport needs no TLS or peer-token code. Rejected: dialing peers from every project server.
- Keep the existing delivery and outcome-unknown rules of `docs/design/a2a-member-transport.md`.
- Update `docs/design/fleet-config-declaration.md` and `a2a-member-transport.md`.

### Plan

- [ ] 1. Write failing tests for resolution, conflicts and an unavailable peer.
- [ ] 2. Merge imported members into fleet resolution and status.
- [ ] 3. Deliver a real task to an imported member between two isolated installs, including cancel and a lost connection.
- [ ] 4. Update the design satellites and the migration note.
- [ ] 5. Run focused tests, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
