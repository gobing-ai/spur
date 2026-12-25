---
schema_version: 1
name: Pair two machines by invite code over a pinned TLS listener
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.742Z
updated_at: "2026-12-25T05:44:34.027Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 14

dependencies: ["1705"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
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

- [x] R1. `spur projects pair --invite` shows a code that works once, lasts 10 minutes and allows five attempts; every refusal is identical.
- [x] R2. `spur projects pair --host <h> [--port <n>] --code <c> [--scope <s>]... [--name <n>] [--json]` pairs both machines; the port defaults to the gateway schema default, 3000, and positional arguments are rejected.
- [x] R3. Each side issues the other its own scoped token, by default `a2a:send` and `mcp:read`, never more than the invite allows.
- [x] R4. Peer traffic uses only a pinned TLS connection; a different certificate is refused before any request is sent.
- [x] R5. The peer listener opens only while an invite or peer exists, and serves the exchange and peer-credentialed routes only.
- [x] R6. Peer credentials are private to the user and never appear in output, logs, events, errors or process arguments; the single-use invite code is the only secret allowed on a command line.
- [x] R7. `--dry-run` lists scopes, projects and members, consumes nothing and stores nothing on either side.
- [x] R8. A peer that cannot connect back is reported as one-way.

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

- [x] 1. Check 1704/1705 merged principal and gateway policy. Add reproducible local TLS interoperability tests for exact approved certificate, substitution, unencrypted requests and no handler call on verification failure; record installed Bun/OpenSSL versions.
- [x] 2. Add failing invite tests for expiration, replay, attempts, simultaneous exchange, scope caps, interrupted commit/retry and dry run with before/after snapshots; assert private credentials never appear in outputs or process arguments.
- [x] 3. Implement gateway-owned certificate/listener/invite/peer-store lifecycle and named CLI calls, keeping the same typed exchange for SSH, regular and dry-run paths.
- [x] 4. Exercise two isolated installs with actual HTTPS request boundaries and synthetic credentials; capture before/after state, one-way vs pending outcomes and route exposure. Verify inverse connection checks on both sides, then run focused tests and the task gate for handoff to 1708.

### Solution

Goal: pair two Spur installs by a single-use invite code over a pinned TLS peer listener owned by the gateway. Runtime proof: Bun 1.4.3 with `/usr/bin/openssl` LibreSSL 3.3.6 (`-pkeyopt ec_param_enc:named_curve`); the same runtime accepts the approved certificate and refuses a substituted certificate and plain HTTP before any handler call. Non-goals: SSH invite acquisition, rotation/unpair (1708), inventory merge/sync/routing (1709).

| Changed file | What changed and why |
| --- | --- |
| `packages/app/src/services/peer-certificate.ts:97` | Invite code grammar (`<fingerprint>-<secret>` Crockford base32), P-256 self-signed certificate generation/reuse via system OpenSSL (0600 files in `~/.config/spur/`), stateless node:tls certificate read, and `pinnedFetch` with `tls: { ca, serverName: 'spur-peer' }`. |
| `packages/app/src/services/peer-store.ts:196` | Sole-writer `~/.config/spur/peers.json` (0600 atomic write, private-read validation) holding active peers and staged pending exchanges with reconcile markers. |
| `packages/app/src/services/peer-pairing.ts:313` | Gateway pairing service: in-memory invite lifecycle (10 min, one success, five attempts, byte-identical 401 refusal), serialized exchange/confirm (pending credentials inactive until commit, retry reconciles, replay refused), dry-run plan with no store/cert/consume writes, scope capping, peer-only route auth with route scope checks, reverse reachability reporting one-way. |
| `packages/app/src/services/caller-registry.ts:420` | Internal peer issuance boundary (`upsertPeerCaller`/`revokePeerCaller` for `peer:<id>` records, uppercase fingerprint ids) and `resolveCallerToken({allowPeer})` so peer credentials resolve only on the peer listener; public `issueCaller` still refuses `peer:`. |
| `packages/app/src/services/project-gateway.ts:1826` | Local gateway routes `/api/peers` and `/api/peers/invite` dispatched after the shared `/api/*` auth gate. |
| `apps/server/src/peer-listener.ts:42` | TLS peer listener on non-loopback IPv4 addresses (fallback loopback; shareable port with a loopback gateway), actionable EADDRINUSE message naming `server.gateway.peerPort`, and the lifecycle manager that opens/closes it from invites/peers with an address-change tick. |
| `apps/server/src/gateway.ts:153` | `startGateway` composes the pairing service, peer listener manager, read-only inventory (local projects + declared fleet members) and `peerPort` from config; stop closes the listener. |
| `apps/cli/src/commands/projects.ts:889` | Named-only `spur projects pair` (`--invite`, `--host`, `--port`, `--code`, `--scope`, `--name`, `--dry-run`, `--json`), validation before network, positional rejection, local gateway submission with machine-local token, sanitized JSON/human output naming the start command when no gateway answers. |
| `packages/config/src/index.ts:1512` | Adds optional `server.gateway.peerPort` (schema + env merge) mirrored in `apps/cli/schemas/spur-config.schema.json` and passed by `apps/cli/src/commands/self/serve.ts:129`. |
| `packages/domain/src/local-files.ts:138` | Private temp-directory and recursive-remove primitives for OpenSSL key staging. |

Public-surface probe (real two-install gateways + real CLI on LAN address, `.spur/run/1707-public-surface-probe.txt`): `spur projects pair --invite --scope a2a:send --scope mcp:read --json` → invite code; `spur projects pair --host 192.168.87.38 --port <peerPort> --code <code> --dry-run --json` → `dryRun: true`, `consumed: false`, `stored: false`; `spur projects pair --host 192.168.87.38 --port <peerPort> --code <code> --name beta-peer --json` → `reverseReachable: true`, `status: "active"`; peers.json and peer-key.pem 0600; token leaks in CLI output = 0 of 2 checked.

Targeted checks: `bun run lint` PASS; `bun run typecheck` PASS; `bun apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` → 50 rules passed; new suites `apps/server/tests/peers.test.ts`, `apps/server/tests/peer-listener.test.ts`, `packages/app/tests/services/peer-{certificate,store,pairing}.test.ts`, `packages/domain/tests/local-files.test.ts` PASS; existing caller-registry, project-gateway, api-auth, unified-auth, CLI command-surface/help-doc/shared-option parity, config, and projects command suites PASS. Full `apps/server` suite: 1127/1128 PASS, the lone failure is `tests/modules/events/ledger-relay-loop.test.ts` refusing to spawn a nested workflow because this session runs under `SPUR_WORKFLOW_RUN_ACTIVE=1` (unrelated to this diff). Handoff to 1708: stable peer id = certificate fingerprint, peer store records (`readPeersFile`/`writePeersFile`), `upsertPeerCaller`/`revokePeerCaller`, pending/committed reconcile state; 1709: `activePeerSummaries`, `pinnedFetch`, `readPeerCertificate`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/peer-pairing.ts:63, packages/app/src/services/peer-pairing.ts:65, packages/app/src/services/peer-pairing.ts:420 |
| R2 | MET | apps/cli/src/commands/projects.ts:923, apps/server/tests/peers.test.ts:439, apps/server/tests/peers.test.ts:407 |
| R3 | MET | packages/app/src/services/peer-pairing.ts:79, apps/server/tests/peers.test.ts:656 |
| R4 | MET | packages/app/src/services/peer-certificate.ts:274, apps/server/tests/peers.test.ts:155 |
| R5 | MET | apps/server/src/peer-listener.ts:127, packages/app/src/services/peer-pairing.ts:1241 |
| R6 | MET | packages/app/src/services/peer-store.ts:316, apps/server/tests/peers.test.ts:155, scripts/commands/peer-auth-lane.ts:2237 |
| R7 | MET | packages/app/src/services/peer-pairing.ts:510, packages/app/src/services/peer-pairing.ts:743, apps/server/tests/peers.test.ts:155 |
| R8 | MET | packages/app/src/services/peer-pairing.ts:75, packages/app/src/services/peer-pairing.ts:699, apps/server/tests/peer-listener.heavy.test.ts:71 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G93

### History

- 2026-12-24T11:23:22.003Z todo → wip (system)
- 2026-12-24T11:25:33.536Z wip → testing (system)
- 2026-12-24T11:25:33.923Z testing → done (system)

