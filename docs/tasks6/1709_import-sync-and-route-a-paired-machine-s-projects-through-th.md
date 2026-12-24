---
schema_version: 1
name: Import, sync and route a paired machine's projects through the gateway
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T01:26:33.625Z"
feature_id: G93
priority: P1
tags:
  - auth
  - gateway
estimate_hours: 10

dependencies: ["1706", "1708"]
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

### Requirements

- [ ] R1. A paired caller can read one inventory with the peer's own projects and members, without paths, configuration or entries imported from elsewhere.
- [ ] R2. The gateway refreshes each peer every 60 seconds with backoff to 10 minutes; failed or missing entries show as unavailable, and missing ones drop after 7 days.
- [ ] R3. Project listings and the project switcher show imported projects as `<peer name>-<prefix>` with their origin; hand-written entries win conflicts and `projects.json` is never written by sync.
- [ ] R4. The gateway authorizes the local caller before dialing, strips the local bearer, cookies and forwarding headers, then adds the peer token.
- [ ] R5. Pages, actions and event streams of a peer project work through the local gateway when the pair has the `api` scope.
- [ ] R6. An offline, expired or revoked peer gives an error that names the peer, never its raw 401.

### Acceptance Criteria

- [ ] AC1 — Peer projects and members appear and stay current (req: R1; R2; R3)
- [ ] AC2 — Gateway routes to a paired project within the caller's rights (req: R4; R5; R6)

Task checks: capture the request the peer receives and confirm that it contains no local token, cookie or forwarding header. Fleet members in the first scenario are completed by the fleet task.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Merge inventory at read time from the peer store. Rejected: writing imported rows to `projects.json`, which older processes parse and which `unpair` would have to clean up.
- Reuse the gateway's response rebasing; add one pinned upstream dialer beside the loopback one in `packages/app/src/services/project-gateway.ts`.
- Trust stops at one hop: inventory lists local projects only.
- Remote lifecycle actions stay refused with 409, as today.
- Update `docs/design/project-gateway.md` and `project-switcher.md` where they say remote entries are never proxied.

### Plan

- [ ] 1. Write failing tests for scope refusal before dialing, header stripping, one-hop inventory and name conflicts.
- [ ] 2. Complete the inventory route and add the sync tick with availability states.
- [ ] 3. Merge imported projects into the CLI list, gateway API and switcher.
- [ ] 4. Add the pinned upstream dialer and error mapping, including streaming responses.
- [ ] 5. Open a peer Board through the local gateway in a real browser; save screenshots under `.spur/run/`.
- [ ] 6. Run focused tests, `bun run test:heavy`, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
