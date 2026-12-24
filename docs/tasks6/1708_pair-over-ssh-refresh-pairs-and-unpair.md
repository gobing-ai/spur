---
schema_version: 1
name: Pair over SSH, refresh pairs and unpair
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.743Z
updated_at: "2026-12-24T01:26:32.293Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 6

dependencies: ["1707"]
---

## 1708. Pair over SSH, refresh pairs and unpair

### Background

With SSH access the operator should not have to copy a code. Pairs also need to be refreshed and ended safely, including when the other machine is off.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E6 D2 L2 C1 R1 = 12 → decompose; depends on the exchange but is reviewable alone.

Verified premises (2026-12-23):

- Caller records carry expiry, which rotation uses: `packages/app/src/services/caller-registry.ts:43`
- `projects` has no `unpair` verb today: `apps/cli/src/commands/projects.ts:128`

### Requirements

- [ ] R1. `spur projects pair --host <h>` without `--code` gets an invite over SSH and completes the exchange with nothing to type beyond what SSH itself asks.
- [ ] R2. SSH failure, a missing or incompatible Spur, and a stopped peer gateway each give a distinct message with the next step, including how to use `--code`.
- [ ] R3. Pairing a paired host again replaces both tokens and keeps one pair.
- [ ] R4. Tokens within 30 days of expiry rotate automatically; the old one works until the new one is first used.
- [ ] R5. `spur projects unpair --host <h> [--json]` revokes locally first, removes the peer record, and tells the peer when reachable; otherwise it prints the command to run there.

### Acceptance Criteria

- [ ] AC1 — Pairing by SSH connects two machines with one command (req: R1; R3)
- [ ] AC2 — Unpair revokes access even when the peer is offline (req: R5)

Task checks: after unpair with the peer stopped, the peer's old token is refused here on its next request.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- SSH only runs `spur projects pair --invite --json` on the peer; the exchange is the same as with a code. Rejected: sending tokens through SSH, a second trust path.
- SSH runs in the CLI process, because the LaunchAgent gateway may have no SSH agent.
- Start `ssh` with an argument array and reject a host beginning with `-`; keep the user's own SSH config and host key checks.
- Order in unpair: revoke, delete, notify. An unreachable peer never keeps its access here.

### Plan

- [ ] 1. Write failing tests with an `ssh` stub for success, refusal, missing Spur and option-shaped hosts.
- [ ] 2. Add the SSH invite step to `pair`.
- [ ] 3. Add re-pair and rotation to the gateway sync tick, with an interrupted rotation test.
- [ ] 4. Add `unpair` with help, JSON output and the CLI reference entry.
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
