---
schema_version: 1
name: Pair over SSH, refresh pairs and unpair
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.743Z
updated_at: "2026-12-24T02:57:41.120Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 6

dependencies: ["1707"]
ac_altitude: graduating
ac_numbering: task-local
---

## 1708. Pair over SSH, refresh pairs and unpair

### Background

With SSH access the operator should not have to copy a code. Pairs also need to be refreshed and ended safely, including when the other machine is off.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E6 D2 L2 C1 R1 = 12 → decompose; depends on the exchange but is reviewable alone.

Verified premises (2026-12-23):

- Caller records carry expiry, which rotation uses: `packages/app/src/services/caller-registry.ts:43`
- `projects` has no `unpair` verb today: `apps/cli/src/commands/projects.ts:128`

**Refine corrections (2026-12-23)**

- Current `rotateCaller` replaces the digest immediately (`packages/app/src/services/caller-registry.ts:273`); it cannot implement the proposed overlapping peer-token rotation. Define a peer-only staged generation with bounded overlap and explicit first-use retirement.
- SSH invitation and unpair were covered but SSH diagnostics and interrupted rotation had no executable acceptance mapping. Add the stub and real peer route tests. Await 1707 stable identity, pinned exchange and pending-store contract.

### Requirements

- [ ] R1. `spur projects pair --host <h>` without `--code` gets an invite over SSH and completes the exchange with nothing to type beyond what SSH itself asks.
- [ ] R2. SSH failure, a missing or incompatible Spur, and a stopped peer gateway each give a distinct message with the next step, including how to use `--code`.
- [ ] R3. Pairing a paired host again replaces both tokens and keeps one pair.
- [ ] R4. Tokens within 30 days of expiry rotate automatically; the old one works until the new one is first used.
- [ ] R5. `spur projects unpair --host <h> [--json]` revokes locally first, removes the peer record, and tells the peer when reachable; otherwise it prints the command to run there.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Pairing by SSH connects two machines with one command (req: R1; R2; R3; R4)
  Given two isolated peers with a fixed-command SSH stub and controllable expiry
  When the operator pairs, repeats pairing, exercises distinct SSH failures and rotates near expiry
  Then one record survives, failures give the correct recovery, and the old token retires on first authorized new-token use or original expiry

Scenario: AC2 — Unpair revokes access even when the peer is offline (req: R5)
  Given a live local gateway paired to an unreachable peer
  When unpair runs locally and the old credential is presented on the next request
  Then local access is revoked, imported entries disappear and output names the remote cleanup step
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T02:57:17.941Z

Closed: staged overlap applies only to paired peer credentials, ending on first authorized use of the replacement or the original expiry. Ordinary caller rotation retains its current semantics.

### Design

- Keep SSH in the CLI process under the existing named `spur projects pair` command. Use existing argv executor to invoke the fixed remote `spur projects pair --invite --json` command. Validate host and local options before spawn; no option-shaped host, shell expansion or ambient secret arguments. Preserve OpenSSH host verification and interactive prompts; parse bounded structured output and distinguish SSH failure, missing/incompatible Spur and stopped gateway; provide the existing `--code` route as recovery. Use the same 1707 exchange and approved scopes.
- Re-pair matches the 1707 stable peer identity and updates it in place through the gateway, preserving one record. Rotate peer token generations only inside the authenticated pinned gateway exchange, using private staged storage and shared registry locking. Within 30 days of expiry, stage replacement; accept old token only until successful new-token use or original expiry, whichever comes first. Retire old generation as part of the first authorized new-token path, with retry/restart recovery and no extension past original expiry. Leave ordinary `caller-rotate` behavior out of scope. Reconnect/re-pair cannot keep a revoked generation alive.
- `spur projects unpair --host <h> [--json]` resolves one canonical peer identity; fail ambiguity. Revoke all local peer generations before removing local inventory/state or notifying remote. If notification fails, return local-revoked plus an actionable remote removal command without credentials; subsequent repeats are safe. 1709 sees revocation/removal immediately and never dials a removed record. Keep process stderr and outputs free of invite/bearer values except the explicit invite response already owned by 1707.

### Plan

- [ ] 1. Verify 1707 contracts for peer identity, invite response, partial exchange and gateway ownership; write failing positive/negative SSH stub cases and rotation/unpair replay tests.
- [ ] 2. Plug fixed SSH argv into the existing pair path, add bounded error handling and verify --code recovery without changing SSH config.
- [ ] 3. Implement and exercise overlapping generation rotation and re-pair with injectable clock, partial write, cold restart and old/new credential requests against the peer listener.
- [ ] 4. Wire unpair and verify local revocation while unreachable, stale generation refusal and repeated invocations; update the named command reference.
- [ ] 5. Run focused CLI/app/server tests and task gate; hand off active identity, expiry and removal handling to 1709.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
