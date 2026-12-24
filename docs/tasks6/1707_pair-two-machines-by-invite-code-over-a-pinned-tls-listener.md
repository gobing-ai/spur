---
schema_version: 1
name: Pair two machines by invite code over a pinned TLS listener
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.742Z
updated_at: "2026-12-24T02:57:40.484Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 14

dependencies: ["1705"]
ac_altitude: graduating
ac_numbering: task-local
---

## 1707. Pair two machines by invite code over a pinned TLS listener

### Background

Connecting two machines means exporting URLs and copying an operator token. This task adds the trust exchange itself, using an invite code. Approval over SSH reuses it in the next task.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E14 D1 L4 C1 R2 = 22 → decompose (force: R=high); certificate, listener and exchange cannot be reviewed apart.

Verified premises (2026-12-23):

- The schema default gateway port is 3000: `packages/config/src/index.ts:1809`
- The gateway dials local projects through one function: `packages/app/src/services/project-gateway.ts:864`
- The gateway forwards bearer calls with an exposure check: `packages/app/src/services/exposure-guard.ts:136`
- `projects` has no `pair` verb today: `apps/cli/src/commands/projects.ts:128`
- Inbound peer tokens can reuse caller scopes: `packages/app/src/services/caller-registry.ts:18`

**Refine corrections (2026-12-23)**

- Historical Bun 1.3.14 pinning proof did not cover the configured runtime; repeated on Bun 1.4.3 with `/usr/bin/openssl` LibreSSL 3.3.6. Matching test certificate received one request; alternate test certificate was refused with zero handler calls. Retain an automated fixture and explicit runtime check.
- The prior all-or-neither assertion was ambiguous under loss after one side persists. Freeze fail-closed pending exchange and idempotent recovery; distinguish incomplete exchange from an established pair whose reverse reachability check fails.
- Await 1705 gateway ingress authorization and 1704 internal peer principal contract. The public caller-id grammar currently rejects `peer:` (`packages/app/src/services/caller-registry.ts:119`); use the internal peer issuance boundary rather than weakening public validation.

### Requirements

- [ ] R1. `spur projects pair --invite` shows a code that works once, lasts 10 minutes and allows five attempts; every refusal is identical.
- [ ] R2. `spur projects pair --host <h> [--port <n>] --code <c> [--scope <s>]... [--name <n>] [--json]` pairs both machines; the port defaults to the gateway schema default, 3000, and positional arguments are rejected.
- [ ] R3. Each side issues the other its own scoped token, by default `a2a:send` and `mcp:read`, never more than the invite allows.
- [ ] R4. Peer traffic uses only a pinned TLS connection; a different certificate is refused before any request is sent.
- [ ] R5. The peer listener opens only while an invite or peer exists, and serves the exchange and peer-credentialed routes only.
- [ ] R6. Peer credentials are private to the user and never appear in output, logs, events, errors or process arguments; the single-use invite code is the only secret allowed on a command line.
- [ ] R7. `--dry-run` lists scopes, projects and members, consumes nothing and stores nothing on either side.
- [ ] R8. A peer that cannot connect back is reported as one-way.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Pairing by invite code works once and expires quickly (req: R1; R2; R3; R6; R8)
  Given two isolated Spur installs with a scoped invite and a deterministic clock
  When the named pair verb completes once, then replay, expiry, interruption and a failed reverse probe are exercised
  Then only a committed exchange activates scoped private tokens, incomplete attempts keep access closed, and a completed pair with failed reverse reachability reports one-way

Scenario: AC2 — Peer traffic is encrypted and pinned (req: R4; R5)
  Given a real peer listener with the approved test certificate and a second certificate
  When clients exercise pinned TLS, certificate mismatch and plain HTTP
  Then only the approved TLS connection reaches authenticated peer handlers and only exchange is public

Scenario: AC3 — Dry run shows the plan and changes nothing (req: R7)
  Given an unused invite and snapshots of both isolated peers
  When the operator requests dry-run JSON
  Then the sanitized plan lists granted scopes and inventory while both stores and invite consumption remain unchanged
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T02:57:14.791Z

Closed: an incomplete pairing exchange keeps any staged credentials inaccessible and reconciles safely on retry. A successfully committed pair with a failed reverse reachability check is reported as one-way. No atomic distributed commit is assumed.

### Design

- Implement named options only on `spur projects pair` under `apps/cli/src/commands/projects.ts` (ADR-164, existing explicit consent): `--invite`, `--host`, `--port`, `--code`, `--scope`, `--name`, `--dry-run`, `--json`. Refuse conflicting/missing modes, unexpected positional input, invalid port/scope before network. Use config schema default port 3000 and `server.gateway.peerPort` when an external plain gateway needs a distinct listener port. CLI submits work to its local gateway; 1708 adds SSH as an alternative way to obtain the invite, not a second exchange.
- The app-owned gateway pairing service is sole writer of `~/.config/spur/peers.json` with atomic, mode-0600 writes, and owns invite lifecycle and peer dialer. Use existing caller registry via 1704's internal peer principal boundary; listener requires a peer principal and matching allowed scope on all non-exchange routes. No plain/TLS protocol fallback, Board UI, cookies or raw operator bearer on peer listener. Start only while an invite or established peer needs it, stop when neither remain, and use configured non-loopback bindings without opening or replacing the operator's running services during tests.
- Use existing documented certificate fingerprint and pinned fetch contract in `docs/design/unified-auth-and-pairing.md` §3.2. Verify certificate identity before sending secrets and retain TLS verification on the actual HTTP request. Generate development proof using synthetic certificates and `/usr/bin/openssl -pkeyopt ec_param_enc:named_curve` on macOS; do not accept permissive verification knobs. Keep invite lifetime, single-success and attempt budget in one serialized gateway owner; a valid dry run reads sanitized inventory, changes neither persisted store nor successful-invite state, and failed requests still obey the refusal budget.
- Stage peer exchange under a stable peer identity with a private pending state while commitments or acknowledgments are uncertain. Pending credentials must never authorize ordinary peer routes or import inventory. A retry reconciles or expires the same pending exchange, and a repeated request cannot authorize a second peer. Release active pairs only after confirmed persistence on both sides; treat reverse reachability failure after a completed exchange as one-way, distinctly from an uncommitted pair. Reuse existing atomic registry/file-store patterns; no distributed atomicity claim. 1708 consumes stable peer identity and the refresh/revoke seam; 1709 consumes only active peer metadata and the pinned gateway dialer.

### Plan

- [ ] 1. Check 1704/1705 merged principal and gateway policy. Add reproducible local TLS interoperability tests for exact approved certificate, substitution, unencrypted requests and no handler call on verification failure; record installed Bun/OpenSSL versions.
- [ ] 2. Add failing invite tests for expiration, replay, attempts, simultaneous exchange, scope caps, interrupted commit/retry and dry run with before/after snapshots; assert private credentials never appear in outputs or process arguments.
- [ ] 3. Implement gateway-owned certificate/listener/invite/peer-store lifecycle and named CLI calls, keeping the same typed exchange for SSH, regular and dry-run paths.
- [ ] 4. Exercise two isolated installs with actual HTTPS request boundaries and synthetic credentials; capture before/after state, one-way vs pending outcomes and route exposure. Verify inverse connection checks on both sides, then run focused tests and the task gate for handoff to 1708.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
