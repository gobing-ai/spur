---
schema_version: 1
name: Require credentials on the project API and gateway controls
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-24T02:57:39.158Z"
feature_id: G93
priority: P1
tags:
  - auth
  - api
estimate_hours: 8

dependencies: ["1704"]
ac_altitude: graduating
ac_numbering: task-local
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

**Refine corrections (2026-12-23)**

- Raw modules mount before the typed API handler (`apps/server/src/bootstrap.ts:42,60`); place shared policy before both. Gateway health currently supplies diagnostics and lifecycle routing precedes prefix proxy (`project-gateway.ts:1595`); keep bare public health distinct.
- Gateway-generated forwarded metadata (`packages/app/src/services/project-gateway.ts:358`) would classify the local upstream hop as external. Specify ingress-first classification and clean local forwarding; narrowly interpret the old exposure flag so it cannot override external refusal.
- 1704 is todo; recheck its resolver and machine-local token interface before execution. Board session exceptions and browser integration are owned by 1706.

### Requirements

- [ ] R1. Every `/api/*` route, typed or raw, needs the `api` scope or operator; bare `/api/health` is public and shows no project detail without a credential. Task 1706 owns the separately authenticated sign-in exchange.
- [ ] R2. A call is local only when listener, remote address and `Host` are loopback and no forwarding header is present; everything else, including tunnel traffic, is refused without a credential from this release.
- [ ] R3. `server.auth.localApi: warn` lets uncredentialed local calls through and records one deprecation event per client and route per process; `require` refuses them.
- [ ] R4. The gateway classifies the call itself, never forwards an uncredentialed external call, and applies the same check to its lifecycle routes.
- [ ] R5. Spur's own commands, services and scripts send the machine-local token to loopback Spur listeners and to no other host.
- [ ] R6. `server.allowUnauthenticatedApi` remains accepted for the warning release and reports the replacement. It never authorizes uncredentialed external API access.

### Acceptance Criteria

```gherkin
Scenario: AC1 — One credential model authorizes every surface (req: R1; R4)
  Given mounted typed and raw routes plus the gateway lifecycle endpoints
  When external callers without api access try each protected route
  Then requests are refused before handlers or warming, and uncredentialed health returns only liveness

Scenario: AC2 — Uncredentialed API calls warn locally and are refused from elsewhere (req: R2; R3; R6)
  Given a strictly local direct and gateway request plus tunnel-shaped ingress under warn and require
  When each sends no credential
  Then only genuinely local warn traffic succeeds and emits its deprecation warning, even with the legacy flag present

Scenario: AC3 — Spur's own commands and gateway controls authenticate (req: R4; R5)
  Given an isolated gateway and project requiring credentials
  When start, stop, restart, status and remote dialog exercise normal entry points
  Then protected calls use the machine-local credential only for loopback listeners; the uncredentialed lifecycle calls are refused
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T02:57:08.012Z

Closed: the legacy API exposure setting is accepted with a migration warning for one release. It does not bypass the approved external/tunnel API credential requirement. Runtime scope remains ADR-164.

### Design

- Consume 1704's verified principal, auth config and local token, and leave a shared API/browser authorization entry for 1706. In `apps/server/src/bootstrap.ts` / `middleware/pipeline.ts` mount protected API middleware before raw module registration and typed oRPC; classify every request from Bun listener/socket address, parsed Host and ingress forwarding markers. Unknown address, external listener/Host or any client ingress forwarding provenance is external. Scope or project mismatch never falls back to warn. Reserve exactly the bare liveness view on public health; authenticated callers may receive operational detail. 1706 owns the credential exchange exception, with its own auth/rate/CSRF control.
- At `apps/server/src/gateway.ts` / `packages/app/src/services/project-gateway.ts`, enforce API auth on root lifecycle routes and prefixed API requests before resolving/starting upstream work. Classify original ingress before rewriting headers. For strictly local authorized API traffic use the clean loopback upstream hop without synthetic forwarding headers on paths relying on local credential or warn; preserve gateway URL/prefix behavior through the registered gateway route and existing response rebasing. For external authenticated traffic keep external provenance and revalidate bearer at the project; do not mint or forward a machine-local token for an external caller. Use existing gateway origin checks before rewriting, and verify Integrations URL generation under both paths.
- `server.allowUnauthenticatedApi` remains parseable with a migration warning for one release. It cannot allow an uncredentialed external API request; retain legacy startup compatibility where consistent with the new ingress policy. Under explicit/default warn, deprecate once per client/route/process, without secret/request payload leakage. Restrict the app-owned loopback client helper to trusted loopback targets with redirect refusal or same-authority revalidation; keep health probes working when unauthenticated. Existing Cloudflare fallback outside scope. No per-handler duplicated auth or forwarded-header trust.

### Plan

- [ ] 1. Confirm 1704's principal and bootstrap contract, enumerate all actual typed/raw mounts and direct/gateway internal API callers, including Integrations status and gateway-generated headers.
- [ ] 2. Write failing route inventory and real ingress tests in server middleware/gateway suites and `packages/app/tests/services/project-gateway-lifecycle.test.ts`; cover bare vs detailed health, explicit invalid auth, external/tunnel, missing socket provenance, local direct/gateway warn/require and no-warm denial.
- [ ] 3. Mount common policy and adapt proxy headers; prove target URL and browser origin behavior remain correct. Update server and gateway design contracts.
- [ ] 4. Move existing project start/stop/status, gateway probe, remote dialog and MCP setup callers to the loopback client path when they use protected operations. Record synthetic credentials reaching loopback only and losing authorization on no external redirect.
- [ ] 5. Exercise actual local commands via isolated gateway/project in require mode; run focused and task gates. Hand off session exception and stream principal seam to 1706, peer ingress contract to 1707.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
