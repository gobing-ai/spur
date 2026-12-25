---
schema_version: 1
name: Require credentials on the project API and gateway controls
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-25T06:45:06.348Z"
feature_id: G93
priority: P1
tags:
  - auth
  - api
estimate_hours: 8

dependencies: ["1704"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Every `/api/*` route, typed or raw, needs the `api` scope or operator; bare `/api/health` is public and shows no project detail without a credential. Task 1706 owns the separately authenticated sign-in exchange.
- [x] R2. A call is local only when listener, remote address and `Host` are loopback and no forwarding header is present; everything else, including tunnel traffic, is refused without a credential from this release.
- [x] R3. `server.auth.localApi: warn` lets uncredentialed local calls through and records one deprecation event per client and route per process; `require` refuses them.
- [x] R4. The gateway classifies the call itself, never forwards an uncredentialed external call, and applies the same check to its lifecycle routes.
- [x] R5. Spur's own commands, services and scripts send the machine-local token to loopback Spur listeners and to no other host.
- [x] R6. `server.allowUnauthenticatedApi` remains accepted for the warning release and reports the replacement. It never authorizes uncredentialed external API access.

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

- [x] 1. Confirm 1704's principal and bootstrap contract, enumerate all actual typed/raw mounts and direct/gateway internal API callers, including Integrations status and gateway-generated headers.
- [x] 2. Write failing route inventory and real ingress tests in server middleware/gateway suites and `packages/app/tests/services/project-gateway-lifecycle.test.ts`; cover bare vs detailed health, explicit invalid auth, external/tunnel, missing socket provenance, local direct/gateway warn/require and no-warm denial.
- [x] 3. Mount common policy and adapt proxy headers; prove target URL and browser origin behavior remain correct. Update server and gateway design contracts.
- [x] 4. Move existing project start/stop/status, gateway probe, remote dialog and MCP setup callers to the loopback client path when they use protected operations. Record synthetic credentials reaching loopback only and losing authorization on no external redirect.
- [x] 5. Exercise actual local commands via isolated gateway/project in require mode; run focused and task gates. Hand off session exception and stream principal seam to 1706, peer ingress contract to 1707.

### Solution

Goal: require an operator credential or an `api`-scoped caller on every mounted `/api/*` route (raw and typed) and on the gateway's lifecycle and prefixed API routes; classify every request's ingress before any header rewrite; keep bare health as public liveness; enforce `server.auth.localApi` warn/require with one deprecation record per client+route per process; keep the legacy `server.allowUnauthenticatedApi` flag accepted with a warning that never bypasses external refusal; and route Spur's own loopback API callers through one app-owned credential helper. Non-goals: Board sign-in/session exchange (1706), peer listener/pairing (1707), Cloudflare worker fallback.

| Changed file | What changed and why |
| --- | --- |
| `packages/app/src/services/local-token.ts:22`, `:45` | Moved the machine-local token path/read/create/bootstrap helpers into the app layer so the server guard and loopback client share one source. |
| `packages/app/src/services/local-ingress.ts:23`, `:56`, `:68` | Shared forwarding-header, Host, loopback listener/remote-address classification and Bun request-IP read; unknown provenance is external. |
| `packages/app/src/services/api-auth.ts:88`, `:143`, `:167` | One `/api/*` authorization policy (operator, local token, `api`-scoped caller, project limits, warn/require, external refusal) and the per-process deprecation ledger. |
| `packages/app/src/services/loopback-client.ts:20`, `:59` | App-owned loopback HTTP client: adds the machine-local bearer only to loopback http(s) targets, preserves explicit credentials, and forces redirect refusal when credentialed. |
| `apps/server/src/middleware/api-auth.ts:91`, `:127` | Hono middleware wrapping raw and typed `/api/*`: bare `GET/HEAD /api/health` public, `POST /api/session` reserved for 1706, 401/403 envelopes, principal on context, deprecation warning. |
| `apps/server/src/middleware/pipeline.ts:96`, `apps/server/src/bootstrap.ts:33` | Mount the shared API policy before module registration and oRPC in the one middleware order. |
| `apps/server/src/middleware/bearer-guard.ts:168` | Reuses the moved app helpers; adds `server.allowUnauthenticatedApi` to the one-release deprecation ledger with its replacement text. |
| `apps/server/src/gateway.ts:93`, `:107`, `:126` | Threads gateway env/localApi/tokenEnv and the captured socket peer address + bind host into the gateway runtime; warns once for `allowUnauthenticatedApi`. |
| `apps/server/src/serve.ts:1059`, `apps/cli/src/commands/self/serve.ts:128` | Emits the legacy API-flag migration warning at server boot; passes `server.auth.localApi` into the CLI gateway. |
| `packages/app/src/services/project-gateway.ts:1095`, `:1141`, `:1230`, `:1669`, `:1701`, `:1757`, `:1775`, `:1831`, `:1853` | Gateway ingress-first authorization for lifecycle and prefixed API routes, project-limited principal enforcement, no-warm refusals, `guard.deprecated` event, bare-liveness public health with filtered detail for limited callers, clean loopback hop for local API traffic and preserved external provenance. |
| `packages/app/src/services/project-gateway.ts:392`, `:398`, `:933`, `:951` | Optional synthetic-forwarding omission so local API requests reach the project as a clean loopback hop while response/URL rebasing is unchanged. |
| `packages/app/src/services/self-status.ts:238`, `:281`, `:285` | Probes project/gateway health through the loopback client (authenticated detail) and honors the `SPUR_GATEWAY_PORT` env mirror. |
| `packages/app/src/services/a2a-remote-dialog.ts:65`, `apps/server/src/modules/integrations/handlers.ts:130` | Remote dialog read and gateway status probe use the loopback client with the server env token. |
| `packages/app/src/services/agent-process-status.ts:31`, `project-start.ts:421`, `project-stop.ts:131`, `projects-summary.ts:106`, `gateway-daemon.ts:293`, `hub-profile-doctor.ts:191`, `packages/app/src/settings/noun-status.ts:60` | Remaining app-owned status/probe/lifecycle HTTP callers send the machine-local token only to loopback targets. |
| `apps/cli/src/status-runner.ts:113`, `apps/cli/src/commands/agent/shared.ts:243`, `apps/cli/src/commands/mcp.ts:140` | CLI status, agent lifecycle/process reads and MCP stdio bridge use the loopback client without changing external-host behavior. |
| `docs/design/server-contracts.md:31`, `docs/design/project-gateway.md:172` | Updated the server API and gateway design contracts with the shared authorization, liveness, deprecation and forwarding rules. |

Tests added/extended: `apps/server/tests/middleware/api-auth.test.ts` (mounted raw+typed route matrix, missing provenance, warn/require, legacy flag, real isolated gateway/project in require mode, CLI status child, self-status and remote-dialog entry points), `packages/app/tests/services/project-gateway-api-auth.test.ts` (gateway lifecycle/prefixed refusal before warming, health liveness/detail incl. project-limited filtering, warn dedup, clean/external hops), `packages/app/tests/services/api-auth.test.ts`, `packages/app/tests/services/loopback-client.test.ts`, plus existing gateway/CLI/remote-dialog suites updated to the new credential contract.

Targeted checks run: `bun run lint` (biome + workspace typechecks) PASS; `apps/server` api-auth/unified-auth/middleware/module/gateway/serve suites PASS; `packages/app` gateway/projects-summary/self-status/a2a-remote-dialog/loopback-client/api-auth suites PASS; `apps/cli` agent/mcp/self status suites PASS.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/tests/middleware/api-auth.test.ts:135, apps/server/src/middleware/api-auth.ts:150 |
| R2 | MET | apps/server/tests/middleware/api-auth.test.ts:267, packages/app/tests/services/api-auth.test.ts:169 |
| R3 | MET | apps/server/tests/middleware/api-auth.test.ts:275, packages/app/src/services/api-auth.ts:169 |
| R4 | MET | packages/app/src/services/project-gateway.ts:2139, apps/server/tests/middleware/api-auth.test.ts:275 |
| R5 | MET | packages/app/src/services/loopback-client.ts:59, apps/server/tests/middleware/api-auth.test.ts:331 |
| R6 | MET | packages/config/src/loader.ts:382, docs/design/unified-auth-and-pairing.md:223, apps/server/tests/middleware/api-auth.test.ts:236 |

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

- 2026-12-24T10:04:38.414Z todo → wip (system)
- 2026-12-24T10:06:33.735Z wip → testing (system)
- 2026-12-24T10:06:34.487Z testing → done (system)

