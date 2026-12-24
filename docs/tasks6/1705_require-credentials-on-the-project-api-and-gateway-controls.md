---
schema_version: 1
name: Require credentials on the project API and gateway controls
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-24T01:26:29.796Z"
feature_id: G93
priority: P1
tags:
  - auth
  - api
estimate_hours: 8

dependencies: ["1704"]
---

## 1705. Require credentials on the project API and gateway controls

### Background

Any local process can start agents through `/api/*`, and gateway start, stop, restart and remove routes are open too. This closes the path around the MCP and A2A scopes. External refusal must land before any external listener for peers exists.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E8 D1 L3 C2 R2 = 16 → decompose (force: R=high).

Verified premises (2026-12-23):

- Typed `/api/*` mounts without a credential check: `apps/server/src/bootstrap.ts:60`
- Middleware is mounted in one ordered place: `apps/server/src/middleware/pipeline.ts:62`
- Gateway lifecycle routes are matched before proxying: `packages/app/src/services/project-gateway.ts:1600`
- Status checks call `/api/health`: `packages/app/src/services/self-status.ts:239`
- The gateway probe is shared: `packages/app/src/services/project-gateway.ts:224`
- The flag kept for one release: `packages/config/src/index.ts:1471`

### Requirements

- [ ] R1. Every `/api/*` route, typed or raw, needs the `api` scope or operator; only liveness on `/api/health` is public and shows no project detail without a credential.
- [ ] R2. A call is local only when listener, remote address and `Host` are loopback and no forwarding header is present; everything else, including tunnel traffic, is refused without a credential from this release.
- [ ] R3. `server.auth.localApi: warn` lets uncredentialed local calls through and records one deprecation event per client and route per process; `require` refuses them.
- [ ] R4. The gateway classifies the call itself, never forwards an uncredentialed external call, and applies the same check to its lifecycle routes.
- [ ] R5. Spur's own commands, services and scripts send the machine-local token to loopback Spur listeners and to no other host.
- [ ] R6. `server.allowUnauthenticatedApi` keeps its meaning for one release with a warning.

### Acceptance Criteria

- [ ] AC1 — One credential model authorizes every surface (req: R1; R4)
- [ ] AC2 — Uncredentialed API calls warn locally and are refused from elsewhere (req: R2; R3; R6)
- [ ] AC3 — Spur's own commands and gateway controls authenticate (req: R4; R5)

Task checks: the route walk must read the real mounted table, so a route added later without a credential check fails it.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- One middleware on the `/api/*` prefix ahead of both the bootstrap and raw mounts, so a new route is covered by default. Rejected: checks per handler.
- Middleware order in `apps/server/src/middleware/pipeline.ts` is contractual; update `docs/design/server-contracts.md` with the new position before changing it.
- Forwarded headers can only make a call more external, never more trusted.
- One loopback client helper in `packages/app` for the callers listed in the plan; it checks the target host before adding a token.
- The Cloudflare worker already answers 503 for `/api/*` and is out of scope.

### Plan

- [ ] 1. Write failing tests that walk the mounted route table and assert each `/api/*` route refuses an external uncredentialed call.
- [ ] 2. Add the classifier and middleware; cover direct, gateway and tunnel-shaped requests (public Host, `Cf-Connecting-Ip`, `X-Forwarded-For`).
- [ ] 3. Guard the gateway lifecycle routes in `packages/app/src/services/project-gateway.ts` and send credentials from its page script.
- [ ] 4. Move Spur's callers to the helper: `project-start.ts`, `project-stop.ts`, `self-status.ts`, `settings/noun-status.ts`, `probeGatewayHealth`, `a2a-remote-dialog.ts`, `hub-profile-doctor.ts`, `apps/cli/src/commands/mcp.ts`, the e2e harness and scripts. Search again for others.
- [ ] 5. Run project start, stop, restart, status and dialog against a server with `localApi: require`.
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
