---
schema_version: 1
name: Import, sync and route a paired machine's projects through the gateway
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T12:44:20.943Z"
feature_id: G93
priority: P1
tags:
  - auth
  - gateway
estimate_hours: 10

dependencies: ["1706", "1708"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1709. Import, sync and route a paired machine's projects through the gateway

### Background

A paired machine's projects should show up and open like local ones, without hand-written registry entries. Today the gateway drops remote entries and only proxies to loopback.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E10 D2 L3 C1 R2 = 18 → decompose (force: R=high); listing and routing share the peer store and are reviewed together.

Verified premises (2026-12-23):

- Only local entries are routed today: `packages/app/src/services/project-gateway.ts:678`
- Remote entries are reported as not proxied: `packages/app/src/services/project-gateway.ts:1517`
- The proxy strips hop headers from one list: `packages/app/src/services/project-gateway.ts:182`
- Remote entries have no gateway prefix: `packages/config/src/projects.ts:70`
- The listing verb to extend: `apps/cli/src/commands/projects.ts:370`

**Refine corrections (2026-12-23)**

- Current local proxy, remote summary and header strip sites verified (`packages/app/src/services/project-gateway.ts:678,864,1517,178`). Separate imported read models from persisted registry and retain local-semantics routing; freeze authoritative inventory and stale-vs-absent behavior.
- Existing gateway forwards cookies by default; imported forwarding needs an explicit credential replacement boundary that also refuses scope mismatch before dialing. Await 1706 browser cookie and origin contract and 1708 verified peer state and pinned dialer.

### Requirements

- [x] R1. A paired caller can read one inventory with the peer's own projects and members, without paths, configuration or entries imported from elsewhere.
- [x] R2. The gateway refreshes each peer every 60 seconds with backoff to 10 minutes; failed or missing entries show as unavailable, and missing ones drop after 7 days.
- [x] R3. Project listings and the project switcher show imported projects as `<peer name>-<prefix>` with their origin; hand-written entries win conflicts and `projects.json` is never written by sync.
- [x] R4. The gateway authorizes the local caller before dialing, strips the local bearer, cookies and forwarding headers, then adds the peer token.
- [x] R5. Pages, actions and event streams of a peer project work through the local gateway when the pair has the `api` scope.
- [x] R6. An offline, expired or revoked peer gives an error that names the peer, never its raw 401.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Peer projects and members appear and stay current (req: R1; R2; R3)
  Given two isolated paired gateways and changing local inventories plus a declared local conflict
  When the sync clock advances through a successful omission, a network failure and an unpair
  Then only one-hop public entries are projected, local declarations win, and unavailable/removal state tracks authoritative snapshots

Scenario: AC2 — Gateway routes to a paired project within the caller's rights (req: R4; R5; R6)
  Given a real browser on the local gateway and an imported Board with allowed and forbidden local principals
  When the browser opens pages, writes and streams, then the peer expires or goes offline
  Then only authorized calls reach the peer with the pair credential, no local cookies or token reach it, and unavailable results name the peer
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Consume 1708's active, authorized peer metadata and pinned dialer. Gateway publishes one authenticated local-only inventory containing public project prefix/name/description/state and member id/agent/capabilities/state plus the owning project route identity needed by 1710. No paths, configuration, tokens or transitive imports. A successful snapshot marks missing records unavailable and starts the seven-day retention clock; transport failures mark the peer unavailable without treating missing data as authoritative removal. Refresh every 60 seconds with capped ten-minute backoff. Ignore stale refresh completions after unpair/rotation and remove imports immediately on successful local unpair.
- Merge typed imported projections at gateway/CLI list and Board project-switcher read seams; deterministic `<peer name>-<prefix>` aliases and stable identity; local configured entries win. Ambiguous imported aliases are unavailable until disambiguated rather than routed arbitrarily. Keep imported records out of `projects.json` and fleet configuration. Preserve local navigation and remote lifecycle prohibition, with 409 for imported lifecycle actions. 1710 consumes the imported project/member route identity, origin and availability without exposing peer addresses or credentials.
- Separate pinned peer proxy branch inside `packages/app/src/services/project-gateway.ts` from ordinary loopback warming/dial. Check local requester, target/project restriction and requested route's scope and pair grant before dial; retain the local gateway as browser origin. Strip inbound Authorization, Cookie, hop-by-hop and forwarding metadata; insert only the peer credential from private gateway storage. Never forward local session or trust peer Set-Cookie on local origin. Preserve normal safe response/link rebasing and event stream semantics. Map expired/revoked/offline peers to sanitized 502/503 with alias and recovery, not peer raw 401. No new trust in imported routes and no routing beyond one hop.

### Plan

- [x] 1. Confirm landed 1706 browser same-origin/cookie contract and 1708 active-peer, pinned transport and revocation. Write failing inventory stale/missing, conflict and unpair race tests with an injected clock.
- [x] 2. Implement gateway-owned sanitized inventory/sync and projections; extend `apps/cli/src/commands/projects.ts` list output and `apps/web/src/components` project switcher using the existing read model. Read root DESIGN.md before UI work.
- [x] 3. Implement pinned proxy/header replacement after local authorization, preserving response rebasing and stream handling. Exercise two actual listeners with synthetic credentials to assert pre-dial denial and inspect received headers, status and bytes.
- [x] 4. Use a real browser at the local gateway to open an allowed peer Board action and receive events, then deny an ungranted scope and simulate peer expiry/offline. Save sanitized screenshot and test receipt for 1711. Run focused gateway/CLI/web tests and task gate.

### Solution

Goal: publish a sanitized one-hop peer inventory, refresh it with capped backoff and 7-day retention, merge imported projects as `<peer name>-<prefix>` at listing and switcher seams, and route pages/actions/streams through the local gateway with local-caller authorization, header replacement and peer-named errors.
Non-goals: delivering fleet work to imported members, config retirement, and release-level end-to-end proof (tasks 1710, 1712/1713, 1711).
ACs addressed this pass: AC1 (R1; R2; R3) and AC2 (R4; R5; R6).

| Site | Change |
| --- | --- |
| `packages/app/src/services/peer-store.ts:37` | Added private `PeerSyncState`, optional `missingSince` markers and member `project` route identity with fail-closed parse for the sync block. |
| `packages/app/src/services/peer-store.ts:324` | Added peer inventory payload validation helper for sync responses. |
| `packages/app/src/services/peer-imports.ts:18` | New typed imported read model: deterministic `<peer name>-<prefix>` alias and route prefix, availability/retention/ambiguity rules, and local-conflict filtering for project and member rows. |
| `packages/app/src/services/peer-imports.ts:83` | `readImportedProjection` builds imported projects and members from the peer store only; peer paths, config and credentials never enter the projection. |
| `packages/app/src/services/peer-sync.ts:46` | Refresh engine: 60 s interval, doubling backoff capped at 10 minutes, authoritative omission `missingSince` clock, 7-day drop, transport failures marking the peer unavailable without removal clocks. |
| `packages/app/src/services/peer-sync.ts:233` | Store re-read before each write drops stale completions after unpair or outbound-token rotation. |
| `packages/app/src/services/peer-pairing.ts:175` | Peer listener deps expose one-hop project route ownership/proxy and unknown paths stay an unauthenticated 404; committed pair records seed inventory and availability. |
| `packages/app/src/services/peer-certificate.ts:274` | `pinnedFetch` accepts an explicit redirect mode while keeping certificate pinning enforced by default. |
| `packages/app/src/services/project-gateway.ts:656` | `adaptPeerResponse` rewrites peer project URLs from the peer prefix to the local alias, replaces the base meta, and strips peer `Set-Cookie`. |
| `packages/app/src/services/project-gateway.ts:1170` | Imported routes filter local declarations; lifecycle actions on imported projects return 409 naming the peer; unavailable/ambiguous/missing entries answer sanitized 503 naming the peer. |
| `packages/app/src/services/project-gateway.ts:1229` | Imported route handling keeps the Board session on the local origin (`/api/session`), authorizes local API callers before dialing, checks the pair's route scope before dialing, strips local bearer/cookies/forwarding metadata, inserts only the peer credential, maps peer 401 to sanitized 502 and streams/rebase responses. |
| `packages/app/src/services/project-gateway.ts:2260` | Peer-served project requests authenticate the peer credential at the peer listener, check route scope, refuse sign-in, and replace the credential with the local gateway credential before warming/forwarding upstream. |
| `packages/app/src/services/project-gateway.ts:988` | Gateway root index includes imported cards with origin and availability, without local lifecycle controls. |
| `packages/app/src/services/project-gateway-html.ts:264` | Imported card rendering shows `Imported from <peer>`, availability state and navigation only (no lifecycle/remove buttons). |
| `apps/server/src/gateway.ts:186` | Gateway wires the sync service timer and `refreshPeers` handle, and peer-listener project route ownership/proxy; peer inventory members carry the owning project prefix. |
| `apps/cli/src/commands/projects.ts:410` | `spur projects list` merges imported rows (`imported`, `origin`, `available`) with local declarations winning and prints the origin in text mode. |
| `apps/server/src/modules/health/index.ts:481` | Board `/api/projects` listing merges imported aliases/origin/availability; `/api/projects/start` refuses imported lifecycle actions with 409. |
| `apps/web/src/components/ProjectSwitcher.tsx:454` | Project switcher shows imported alias origin and unavailable state, and never navigates to an unavailable import. |
| `config/test-lanes.json:790` | Registered the new heavy browser lane entry. |
| `apps/server/tests/peer-import-sync.test.ts:1` | AC1 acceptance: one-hop inventory, local conflict, CLI/index listing, omission/7-day drop, transport failure/backoff cap, immediate unpair removal and stale completion suppression. |
| `apps/server/tests/peer-proxy.test.ts:1` | Two-listener proxy proof: pre-dial auth/scope denial, credential replacement, cookie/header stripping, HTML rebasing, streams and peer-named 503/502 errors. |
| `apps/server/tests/peer-import-health.test.ts:1` | `/api/projects` merge and 409 lifecycle refusal with no credential/path leakage. |
| `apps/web/tests/peer-import-browser.heavy.test.ts:1` | Real Chromium AC2 proof plus sanitized screenshots and `.spur/run/1709-import/receipt.json` for 1711. |
| `apps/web/tests/components/project-switcher-imported.test.ts:1` | Component proof of imported alias, origin and unavailable rendering. |
| `packages/app/tests/services/peer-imports.test.ts:1` | Unit coverage for aliases, ambiguity, retention and local conflicts. |
| `packages/app/tests/services/peer-sync.test.ts:1` | Unit coverage for backoff cap, omission retention, failure clocks and stale completions. |

Verification evidence: `.spur/run/1709-public-surface-probe.txt` (CLI listing probe over a throwaway home), `.spur/run/1709-import/receipt.json` (browser receipt), `.spur/run/1709-light-gate.log` + `.spur/run/1709-check-receipt.json` (`bun apps/cli/src/index.ts task gate 1709 light` PASS).
Handoff to 1710: imported projection rows expose `peerId`, `peerName`, owning `projectPrefix` on members, deterministic `alias`/`prefix`, availability/reason and source state; the local gateway route `/<alias>` forwards A2A/MCP routes under pair scope checks with the peer credential and local credential replacement upstream.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/peer-imports.ts:83, apps/server/src/gateway.ts:175 |
| R2 | MET | packages/app/src/services/peer-sync.ts:16, packages/app/src/services/peer-sync.ts:46, packages/app/src/services/peer-sync.ts:162 |
| R3 | MET | packages/app/src/services/peer-imports.ts:65, apps/cli/src/commands/projects.ts:410, apps/server/src/modules/health/index.ts:481, apps/web/src/components/ProjectSwitcher.tsx:454 |
| R4 | MET | packages/app/src/services/project-gateway.ts:1229, packages/app/src/services/project-gateway.ts:2260 |
| R5 | MET | packages/app/src/services/project-gateway.ts:656, packages/app/src/services/project-gateway.ts:1229, packages/app/src/services/project-gateway.ts:2260 |
| R6 | MET | packages/app/src/services/project-gateway.ts:1170, packages/app/src/services/project-gateway.ts:1316 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/project-switcher-imported.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts tests/peer-import-browser.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/project-switcher-imported.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts tests/peer-import-browser.heavy.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS) |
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

- 2026-12-24T12:34:35.294Z todo → wip (system)
- 2026-12-24T12:44:20.613Z wip → testing (system)
- 2026-12-24T12:44:20.938Z testing → done (system)

