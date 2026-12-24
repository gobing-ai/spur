---
schema_version: 1
name: Import, sync and route a paired machine's projects through the gateway
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T02:57:41.867Z"
feature_id: G93
priority: P1
tags:
  - auth
  - gateway
estimate_hours: 10

dependencies: ["1706", "1708"]
ac_altitude: graduating
ac_numbering: task-local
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

- [ ] R1. A paired caller can read one inventory with the peer's own projects and members, without paths, configuration or entries imported from elsewhere.
- [ ] R2. The gateway refreshes each peer every 60 seconds with backoff to 10 minutes; failed or missing entries show as unavailable, and missing ones drop after 7 days.
- [ ] R3. Project listings and the project switcher show imported projects as `<peer name>-<prefix>` with their origin; hand-written entries win conflicts and `projects.json` is never written by sync.
- [ ] R4. The gateway authorizes the local caller before dialing, strips the local bearer, cookies and forwarding headers, then adds the peer token.
- [ ] R5. Pages, actions and event streams of a peer project work through the local gateway when the pair has the `api` scope.
- [ ] R6. An offline, expired or revoked peer gives an error that names the peer, never its raw 401.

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

- [ ] 1. Confirm landed 1706 browser same-origin/cookie contract and 1708 active-peer, pinned transport and revocation. Write failing inventory stale/missing, conflict and unpair race tests with an injected clock.
- [ ] 2. Implement gateway-owned sanitized inventory/sync and projections; extend `apps/cli/src/commands/projects.ts` list output and `apps/web/src/components` project switcher using the existing read model. Read root DESIGN.md before UI work.
- [ ] 3. Implement pinned proxy/header replacement after local authorization, preserving response rebasing and stream handling. Exercise two actual listeners with synthetic credentials to assert pre-dial denial and inspect received headers, status and bytes.
- [ ] 4. Use a real browser at the local gateway to open an allowed peer Board action and receive events, then deny an ungranted scope and simulate peer expiry/offline. Save sanitized screenshot and test receipt for 1711. Run focused gateway/CLI/web tests and task gate.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
