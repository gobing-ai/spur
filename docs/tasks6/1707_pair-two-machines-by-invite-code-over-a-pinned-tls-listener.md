---
schema_version: 1
name: Pair two machines by invite code over a pinned TLS listener
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.742Z
updated_at: "2026-12-24T01:26:31.421Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 14

dependencies: ["1705"]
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

- [ ] AC1 — Pairing by invite code works once and expires quickly (req: R1; R8)
- [ ] AC2 — Peer traffic is encrypted and pinned (req: R4; R5)
- [ ] AC3 — Dry run shows the plan and changes nothing (req: R7)

Task checks: both sides end with working tokens or neither does after an interrupted exchange. Success here covers R2, R3 and R6 as well; the SSH task closes the matching feature scenario.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- The local gateway owns invites, `peers.json`, the listener and all dialing; the CLI calls its local gateway. Reason: one writer and one place for TLS rules.
- Pin with `fetch(url, { tls: { ca, serverName: 'spur-peer' } })`. Do not use `checkServerIdentity` or `rejectUnauthorized: false` with `fetch`: tested on Bun 1.3.14, the first still sent the token and the second did not refuse.
- Read the certificate for the fingerprint check with `node:tls`, which sends no HTTP request.
- Create the certificate with system `openssl` and `-pkeyopt ec_param_enc:named_curve`; without it, macOS LibreSSL writes a key Bun cannot load. Rejected: a certificate library, a new dependency.
- The listener binds non-loopback addresses on the gateway port; `server.gateway.peerPort` is required when the plain gateway already binds externally.
- Inbound tokens are ordinary caller records named `peer:<peer id>`, so expiry, revocation and scope checks are reused.

### Plan

- [ ] 1. Commit the pinning proof as a test first: right certificate, wrong certificate, no request sent on refusal, and a key made by `/usr/bin/openssl` on macOS.
- [ ] 2. List the exchange failure modes, then write failing tests: reuse, expiry, guessing, concurrent use, scope escalation, interrupted exchange.
- [ ] 3. Add the certificate, peer store and listener lifecycle to the gateway.
- [ ] 4. Add invite and exchange routes, a minimal inventory for the dry run, and the reverse connection check.
- [ ] 5. Add `pair` under `spur projects` with help, JSON output and the CLI reference entry.
- [ ] 6. Pair two isolated installs, then search both installs' logs and events for every issued token.
- [ ] 7. Run focused tests, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
