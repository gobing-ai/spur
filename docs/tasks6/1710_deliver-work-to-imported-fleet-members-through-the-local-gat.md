---
schema_version: 1
name: Deliver work to imported fleet members through the local gateway
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T02:57:42.588Z"
feature_id: G93
priority: P1
tags:
  - auth
  - fleet
estimate_hours: 5

dependencies: ["1709"]
ac_altitude: graduating
ac_numbering: task-local
---

## 1710. Deliver work to imported fleet members through the local gateway

### Background

The tracked `macmini-coder` declaration references `MACMINI_A2A_URL` and `SPUR_A2A_TOKEN`; the deployed token value is not a planning premise. After pairing, its members should be usable without either variable.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E5 D1 L2 C1 R1 = 10 → decompose; changes the fleet, not the gateway.

Verified premises (2026-12-23):

- The tracked Mac mini member references an outbound token variable: `.spur/config.yaml:308`
- Member addresses resolve in one place: `packages/app/src/services/a2a-member-address.ts:66`
- The transport has one injectable fetch: `packages/app/src/services/a2a-member-transport.ts:356`
- `authEnv` is a member field: `packages/config/src/index.ts:585`

**Refine corrections (2026-12-23)**

- The tracked declaration confirms credential variable names (`.spur/config.yaml:308`) only; runtime token equality is unverified and unnecessary. Replace the background claim and use synthetic two-install delivery evidence.
- Address resolution currently rejects remote project entries (`packages/app/src/services/a2a-member-address.ts:66`), and the transport owns not-started vs outcome-unknown (`packages/app/src/services/a2a-member-transport.ts:1649`). Use the new imported projection without changing declared routes. Await 1709 route identity and status contract.

### Requirements

- [ ] R1. Members in a peer's inventory appear in fleet listings with their origin and availability.
- [ ] R2. Work sent to an imported member goes through the local gateway route with the machine-local token and returns results like a declared remote member.
- [ ] R3. Declared members, including `a2aEnv` with `authEnv`, behave as before and win name conflicts.
- [ ] R4. An unavailable peer fails the send with a clear reason and never resends work whose outcome is unknown.
- [ ] R5. The docs show how to replace a `MACMINI_A2A_URL` style declaration; Spur does not edit the operator's config.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Peer projects and members appear and stay current (req: R1; R2; R3; R4; R5)
  Given two isolated installs with an imported member, a conflicting declared entry, and no migration environment variables
  When the operator lists members, sends/cancels actual work, then triggers an unavailable peer and a lost response
  Then declared precedence holds, routed delivery uses the gateway, ambiguous sends are not retried, and the documented migration requires no config rewrite
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Consume 1709's imported member projection with peer origin, authoritative owning project route identity, stable member instance ID and availability. Merge it at fleet resolution/listing reads; declared IDs win, ambiguity refuses dispatch. Never write fleet declarations or user environment. Resolve imported members in `packages/app/src/services/a2a-member-address.ts` only to the known local gateway route, using the existing card URL grammar `/<alias>/a2a/members/<encoded instance id>/.well-known/agent-card.json` as applicable to the landed card suffix. Preserve ordinary declared `a2a`/`a2aEnv`/`project` and member `authEnv` behavior.
- Use the 1705 loopback credential helper on the local gateway hop only. Never expose peer bearer/host to the member transport or rewrite declared auth; the gateway substitutes its pair credential under 1709's policy. Preserve transport task identity and outcome semantics (`packages/app/src/services/a2a-member-transport.ts`). Clearly unavailable before an actual send yields not-started; after acceptance or an ambiguous send, report outcome-unknown and do not resend. Results/cancel/status use the same resolved route. No alternate A2A transport, duplicate inbox claim or fleet state owner.
- `docs/design/fleet-config-declaration.md` and `a2a-member-transport.md` document the optional `MACMINI_A2A_URL` migration and retain manually declared members. Hand event and sanitized delivery receipt to 1711; never assert the user's current secret values.

### Plan

- [ ] 1. Confirm landed 1709 inventory/route contract. Add failing resolution, collision, unavailable and outcome-unknown checks in `packages/app/tests/services/a2a-member-address.test.ts` and `a2a-member-transport.test.ts`.
- [ ] 2. Merge projection into fleet resolution/status and wire imported local gateway card route with correct local client auth. Keep declared auth unchanged; verify no request bypasses the gateway or forwards a local bearer to the peer.
- [ ] 3. Run actual two-install A2A dispatch, status, cancel and lost-response cases with legacy URL/token variables absent; capture actual task IDs, outcome-unknown/no-resend and sanitized observations for 1711.
- [ ] 4. Update migration docs, run focused app/CLI tests and the task gate.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
