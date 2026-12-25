---
schema_version: 1
name: Unify MCP and A2A credentials under server.auth with expiry and project limits
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.738Z
updated_at: "2026-12-24T08:19:58.736Z"
feature_id: G93
priority: P1
tags:
  - auth
estimate_hours: 8

ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1704. Unify MCP and A2A credentials under server.auth with expiry and project limits

### Background

MCP and A2A share one guard but use two operator tokens and two sets of settings. Callers never expire unless asked, and only `worker` tokens are tied to a project. This task lands the credential model the later tasks use, without touching `/api/*`.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E8 D1 L3 C1 R1 = 14 → decompose; this child owns the credential model.

Verified premises (2026-12-23):

- All three guard call sites use one factory: `apps/server/src/middleware/bearer-guard.ts:90`
- The gateway, MCP and A2A call it: `apps/server/src/gateway.ts:104`, `apps/server/src/modules/mcp/index.ts:631`, `apps/server/src/modules/a2a/index.ts:300`
- The registry refuses any other schema version: `packages/app/src/services/caller-registry.ts:143`
- Expiry is optional today: `packages/app/src/services/caller-registry.ts:43`
- `--project` currently requires `--member`; this task lifts that: `apps/cli/src/commands/agent/caller.ts:50`
- Legacy settings live in the server config: `packages/config/src/index.ts:1475`

**Refine corrections (2026-12-23)**

- Optional expiry and the worker-only binding are still current (`packages/app/src/services/caller-registry.ts:43`, `apps/cli/src/commands/agent/caller.ts:50`); gave the v1/v2 reader/writer, token precedence, project normalization and downstream handoff an explicit contract.
- Prior AC omitted the unified operator and machine-local token requirements; added mapped direct MCP, A2A and root gateway checks. Bun 1.4.3 matches `package.json:25`; installed ts-runtime 0.9.9 matches `bun.lock:439`.

### Requirements

- [x] R1. `server.auth.tokenEnv` names one operator token accepted by MCP, A2A and the gateway root endpoint.
- [x] R2. `server.mcp.authEnv`, `server.a2a.authEnv` and their `allowUnauthenticated` flags keep working for one release; a legacy token opens only its own surface, and one warning per process names the replacement without printing a token.
- [x] R3. New callers expire after 90 days unless `spur agent caller-issue --expires-in <days>` says otherwise; existing records keep their expiry.
- [x] R4. `spur agent caller-issue --project <id>` without `--member` limits a caller to that project for every scope, enforced on project servers and at the gateway.
- [x] R5. A record that uses the new fields is written under registry version 2, and an older parser refuses that file.
- [x] R6. A machine-local operator token is created once with mode 0600 and accepted for local calls only.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Old auth settings keep working for one release (req: R2)
  Given a legacy-only isolated configuration with different synthetic MCP and A2A values
  When each value is used on its supported and unsupported ingress
  Then only its original surface accepts it and the migration warning contains no credential

Scenario: AC2 — Callers expire by default and can be limited to projects (req: R3; R4; R5)
  Given v1 registry data, a newly issued default caller and a project-limited caller
  When the clocks advance past expiry and the limited caller requests its allowed and forbidden projects
  Then expiry and project mismatch deny the request, and the older parser rejects the v2 fixture

Scenario: AC3 — One credential model authorizes every surface (req: R1)
  Given one configured unified operator credential
  When a client calls real project MCP, A2A and gateway root MCP
  Then every supported ingress authenticates that same operator

Scenario: AC4 — Spur's own commands and gateway controls authenticate (req: R6)
  Given two processes starting against an isolated token directory
  When both initialize the machine-local credential and it is used locally and externally
  Then only one 0600 token is created, the local ingress accepts it, and external ingress refuses it
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- One resolver in `apps/server/src/middleware/bearer-guard.ts` backed by `packages/app/src/services/caller-registry.ts`. Thread explicit surface, effective target project and trusted listener classification into existing gateway, project MCP and A2A call sites (`apps/server/src/gateway.ts`, `modules/mcp/index.ts`, `modules/a2a/index.ts`). Resolve the unified configured operator and existing surface-specific legacy tokens independently during the transition, then verified caller credentials. Explicit invalid credentials fail 401; absent credentials follow existing surface policy only. Scope or project mismatch fails 403. No actor or forwarding header can grant identity. Legacy credentials retain existing surface bindings and exposure checks; a single startup warning names each replacement without values. Reuse `packages/app/src/services/exposure-guard.ts`.
- `server.auth.tokenEnv` and `server.auth.localApi` (`warn|require`, default `warn`) in `packages/config/src/index.ts`, env/schema mirror and templates. 1705 owns API enforcement. Internal scopes include `api` for 1705; it grants no implicit MCP or A2A authority. `caller-issue <callerId> --expires-in <days>` accepts a positive integer; default 90 days on issue only, preserve existing expiries on reads and rotation. `--project` alone creates `projects`; with `--member` preserve the exact worker binding. Resolve the project selector to the existing canonical registered project identity at issuance; use the same identity resolver at both call boundaries and fail closed for unknown/ambiguous targets. Root MCP list/routing applies the binding to resolved target metadata before starting a project. Public liveness/card exceptions follow surface contracts.
- Lock and atomically replace the registry through its owner. Read validated v1 and v2, emit v2 when a record uses v2 fields, preserve all recognized restrictions across issue/rotate/revoke, refuse unknown versions and v2-only fields in v1. Existing worker `boundMember` stays distinct. Handoff to 1707: peer principals use explicitly marked internal records admitted only on the peer listener. Peer identity or the `peer:` namespace cannot be issued by the regular CLI; do not pass it through the current public caller-id validator.
- Create `~/.config/spur/local-token` once, with user-only mode and exclusive creation; existing readable token is reused, invalid or insecure file fails closed. Accept on genuinely loopback ingress only. 1705 owns attaching it to internal clients. 1706 consumes shared identity and credential-generation checks for sessions. B94 task 1715 builds on the verified principal and project restriction, not on new manifest logic here.

### Plan

- [x] 1. Put failing cases in `packages/app/tests/services/caller-registry.test.ts`, `apps/cli/tests/commands/agent/caller.test.ts` and `apps/server/tests/gateway-mcp-routing.test.ts` plus the A2A module fixture. Cover v1/v2, upgrade/legacy isolation, expired/revoked/wrong project, untrusted actor and machine-local ingress distinction.
- [x] 2. Add config/schema defaults and token-file bootstrap; implement registry and CLI validation through existing owners.
- [x] 3. Wire the shared resolver at the existing ingress and route checks, preserve the one-release compatibility path and test concurrent token creation and registry mutations.
- [x] 4. Exercise real HTTP MCP, A2A and gateway requests with isolated registry and synthetic credentials. Prove one warning per deprecated setting and mode 0600 without printing tokens. Verify the prior parser rejects the v2 fixture, and capture observations for 1711.
- [x] 5. Run targeted workspace tests and the task gate; publish resolved principal/project/credential contract for 1705, 1707 and B94 1715.

### Solution

Goal: land the G93 credential model — one unified operator credential accepted by project MCP, A2A and gateway root MCP, one-release legacy MCP/A2A compatibility with per-process warnings, default-expiring and project-limited callers under registry v2, and a machine-local 0600 operator token accepted only on genuinely loopback ingress. Non-goals: `/api/*` enforcement (1705), Board sessions (1706), peer records/pairing (1707), manifest MCP tools for scoped callers (1715) and shipped YAML template migration (1712 per supervisor scope decision). ACs addressed: AC1, AC2, AC3, AC4 (R1–R6).

| Changed file | What changed and why |
| --- | --- |
| `packages/config/src/index.ts:22-24` | Adds `SPUR_AUTH_TOKEN_ENV`/`SPUR_AUTH_LOCAL_API` env names; `server.auth.tokenEnv` and `server.auth.localApi` (default `warn` when the block or env is present) in both schemas; unified token satisfies MCP/A2A enablement. |
| `packages/config/src/index.ts:1478-1546` | File-config `serverProtocolConfigSchema.auth` and relaxed enabled-surface refinements (unified token or legacy authEnv); mirrored in runtime `configSchema` at `:1787-1875`. |
| `packages/config/src/index.ts:1908-1945` | `parseLocalApiPolicy` rejects malformed policy and `buildConfigFromEnv` resolves auth from env + file; absent auth stays absent on default output so existing exact-default config tests stay valid while consumers default `localApi` to `warn`. |
| `packages/config/src/env-registry.ts:125-141` | Registers `SPUR_AUTH_TOKEN_ENV` and `SPUR_AUTH_LOCAL_API` in the env catalog. |
| `apps/cli/schemas/spur-config.schema.json:934-949` | Mirrors `server.auth.tokenEnv`/`server.auth.localApi` in the published JSON schema. |
| `packages/app/src/services/caller-registry.ts:21-40` | Adds internal `api` scope (no implicit MCP/A2A authority), v1/v2 version constants and 90-day default TTL. |
| `packages/app/src/services/caller-registry.ts:149-225` | Validates v2 `projects`, resolves `--project` selectors to canonical registered project identities via `ProjectRegistry` (unknown/ambiguous fail closed), computes write version (v2 only when a record uses `projects`). |
| `packages/app/src/services/caller-registry.ts:225-320` | Reads validated v1/v2 registries, refuses v2-only `projects` in v1 and unknown versions, preserves recognized restrictions on rotate/revoke, rejects `peer:` ids from the public issuer. |
| `packages/app/src/services/caller-registry.ts:343-415` | `issueCaller` defaults `expiresAt` to 90 days (`now`-injectable), validates explicit expiry, stores `projects`; rotation preserves expiry/projects; resolution returns `projects`. |
| `packages/domain/src/local-files.ts:81-132` | Adds the sanctioned private-file primitives (0600/user-owner lstat validation and temp+hard-link exclusive creation) so server code needs no direct `node:fs`. |
| `packages/domain/src/index.ts:49-56` | Re-exports the two new domain private-file primitives for `bearer-guard.ts`. |
| `packages/app/src/services/exposure-guard.ts:64-175` | Exposure checks accept a configured unified `server.auth.tokenEnv` token on external listeners and forwarding while keeping legacy authEnv/allowUnauthenticated refusals. |
| `packages/app/src/services/project-gateway.ts:103-118` | Extends gateway MCP metadata principal with canonical `projects`. |
| `packages/app/src/services/project-gateway.ts:1299-1310` | Applies the caller's project binding to the resolved target route before exposure checks, warming or upstream start; returns a 403-marked `project-forbidden` refusal. |
| `packages/app/src/services/project-gateway.ts:1443-1450` | `tools/list` filters project tools to the caller's allowed projects. |
| `packages/app/src/services/project-gateway.ts:1501-1507` | Project-forbidden refusals never write to the forbidden project's failure ledger. |
| `apps/server/src/middleware/bearer-guard.ts:146-195` | Machine-local token helpers: exclusive 0600 create/reuse via domain primitives, file/content validation, fail-closed bootstrap with a value-free warning. |
| `apps/server/src/middleware/bearer-guard.ts:257-430` | One resolver for unified operator, surface-bound legacy token, machine-local token (genuinely local ingress only: listener + remote IP + Host loopback, no forwarding header) then caller credentials; project mismatch 403; per-process deprecation warnings; listener auth settings classify loopback from bound `ctx.listenerHost` (configured `server.host` fallback, 1704 P3 fix). |
| `apps/server/src/server-config.ts:18-27,89` | Carries the unified token variable NAME (`server.auth.tokenEnv`) on `ServerBootConfig.auth.tokenEnv` so the project listener exposure check sees unified-only auth (1704 P2 fix). |
| `apps/server/src/context.ts:176-181,439-440,543` | Adds optional `listenerHost` to `ServerContext`/`CreateServerContextOptions` and exposes the bound host on the context (1704 P3 fix). |
| `apps/server/src/serve.ts:1022-1047,1112-1121` | Passes `authTokenEnv` from `ServerBootConfig` into the project-server `assertSafeListenerExposure` call (unified-only external binds are accepted; 1704 P2 fix) and threads `listenerHost: options.host` into the server context (1704 P3 fix). |
| `apps/server/src/gateway.ts:69-299` | Gateway root MCP uses unified token (explicit option or env mirror), legacy `server.mcp.authEnv`, local token, deprecation warnings and local-token bootstrap; forwards unified token upstream; wraps registry to convert project-forbidden to MCP 403 FORBIDDEN and filter discovery metadata; captures Bun `requestIP`. |
| `apps/server/src/modules/mcp/index.ts:27-35` | Imports guard helpers for unified auth, local token and warnings. |
| `apps/server/src/modules/mcp/index.ts:635-699` | Project MCP mounts with unified + legacy surface token, target-project restriction (`ctx.cwd`), local token bootstrap/classification, deprecation warnings and 403 project envelope. |
| `apps/server/src/modules/a2a/index.ts:36-46` | Imports guard helpers for unified auth, local token and warnings. |
| `apps/server/src/modules/a2a/index.ts:301-368` | A2A listener mounts with unified + legacy surface token, target-project restriction (`ctx.cwd`), local token bootstrap/classification, deprecation warnings and A2A 403 PERMISSION_DENIED envelope. |
| `apps/cli/src/commands/agent/caller.ts:37-201` | Adds `--expires-in` (positive integer, usage error otherwise); allows `--project` alone to create `projects`, keeps exact `--project --member` worker binding; reports projects/expiry on issue/rotate. |
| `apps/cli/src/commands/self/serve.ts:130` | Propagates configured `gatewayConfig.server.auth.tokenEnv` into `startGateway({ mcp: { tokenEnv } })` so config-file unified auth reaches the gateway root endpoint (supervisor-approved one-line wiring). |
| `apps/cli/src/commands/mcp.ts:225-235,242-260,280-292,326-334` | `spur mcp` resolves its operator bearer from unified `server.auth.tokenEnv` first, then legacy `server.mcp.authEnv`, for `--gateway` launch checks and `--url` bearer selection; refusals name the effective setting (1704 P3 fix). |
| `config/test-lanes.json:249-252` | Adds the new `apps/server/tests/unified-auth.test.ts` entry so maintained `test-lanes --check` passes (approved minimal update). |
| `packages/app/tests/services/caller-registry.test.ts:1-342` | Covers default 90-day expiry, rotation preservation, v1/v2 emission, v1 refusing v2 fields, unknown versions fail-closed, prior v1 parser rejecting the v2 fixture, canonical/ambiguous/unknown project selectors, `api` scope and `peer:` refusal. |
| `apps/cli/tests/commands/agent/caller.test.ts:1-203` | Covers `--project` alone, `--expires-in` (valid/invalid), default expiry, rotation preservation, unknown selector and updated half-binding rules. |
| `apps/server/tests/gateway-mcp-routing.test.ts:90-119` | Adds `onEnsure` hook to the gateway fixture to assert forbidden targets never start upstreams. |
| `apps/server/tests/gateway-mcp-routing.test.ts:292-381` | AC2 gateway evidence: project-limited tools/list and discovery filtering, allowed project call, 403 before start for forbidden built-in and workflow tools, expired caller 401. |
| `apps/server/tests/unified-auth.test.ts:1-719` | New real-HTTP acceptance suite: AC1 legacy MCP/A2A surface isolation plus one warning per setting with no token value; AC2 expired/project-mismatch denial on project MCP/A2A; AC3 one unified operator across project MCP, A2A and gateway root; AC4 two processes create one 0600 local token, loopback acceptance and external/forwarded refusal; helper/config/exposure branch coverage; bound-host `listenerAuthSettings` locality coverage (1704 P3). |
| `apps/server/tests/serve.test.ts:686-757` | Adds `startServer` external-bind acceptance for a unified-token-only config and bound-host context threading assertions (1704 P2/P3). |
| `apps/cli/tests/commands/mcp-gateway.test.ts:55-73` | Adds unified-only `server.auth.tokenEnv` gateway resolution and unset-unified refusal coverage (1704 P3). |
| `apps/cli/tests/commands/mcp.test.ts:344-374,425-460` | Adds unified-token unset launch refusal and real-CLI `--url` unified bearer forwarding coverage (1704 P3). |

Handoff contract for 1705/1707/1715: verified principals carry `callerId`, `scopes` (including `api`), optional `boundMember`, optional canonical `projects`, `legacyOperator`/`anonymous`; `bearerGuard` options accept `surface`, `tokenEnv`, `targetProject`, `listenerLoopback` and `forbidden`; `ensureLocalToken`/`readLocalToken`/`bootstrapMachineLocalToken` and `listenerAuthSettings` live in `apps/server/src/middleware/bearer-guard.ts`; registry v2 writes `projects` and refuses unknown versions/v2-only fields in v1. Peer identity must use explicitly marked internal records admitted only on the peer listener; the public issuer refuses `peer:` ids via `validateCallerId`. 1711 observation: the pre-1704 parser accepted only `schemaVersion === 1`, so the v2 fixture written for a project-limited caller is refused by it. Shipped YAML templates were not edited (left to 1712; shipped-config parity tests remain green).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/mcp-agent-interop.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/env-registry.test.ts (PASS), cd packages/config && bun test --timeout 20000 tests/config.test.ts (pass) |
| R2 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway.test.ts (PASS), cd apps/server && bun test --timeout 20000 tests/exposure-policy.test.ts tests/modules/mcp-module.test.ts tests/modules/a2a/routes.test.ts (pass) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/mcp-agent-interop.test.ts (PASS) |
| R4 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/mcp-agent-interop.test.ts (PASS) |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway.test.ts (PASS) |
| R6 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/local-files.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS), cd apps/server && bun test --timeout 20000 tests/exposure-policy.test.ts tests/modules/mcp-module.test.ts tests/modules/a2a/routes.test.ts (pass) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS) |
| AC4 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/serve.test.ts tests/server-config.test.ts tests/unified-auth.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/config/src/index.ts:1480`, `:1789`, `:1933`; `apps/server/src/middleware/bearer-guard.ts:360`; `apps/server/src/modules/mcp/index.ts:654`; `apps/server/src/modules/a2a/index.ts:322`; `apps/server/src/gateway.ts:217`; `apps/cli/src/commands/self/serve.ts:130`; `apps/server/tests/unified-auth.test.ts:329`; light gate `gate:test:apps/server`, `gate:test:apps/cli`, `gate:test:packages/config` PASS; supplementary `command:test:packages/config` PASS |
| R2 | MET | `apps/server/src/middleware/bearer-guard.ts:288`, `:343`, `:363`; `apps/server/src/modules/mcp/index.ts:642`; `apps/server/src/modules/a2a/index.ts:308`; `apps/server/src/gateway.ts:95`; `packages/app/src/services/exposure-guard.ts:73`, `:81`; `apps/server/tests/unified-auth.test.ts:178`, `:536`; light gate `gate:test:apps/server`, `gate:test:packages/app` PASS; supplementary `command:test:apps/server:exposure-modules` PASS |
| R3 | MET | `packages/app/src/services/caller-registry.ts:34`, `:359`, `:400`, `:444`; `apps/cli/src/commands/agent/caller.ts:135`, `:67`; `packages/app/tests/services/caller-registry.test.ts:143`; `apps/cli/tests/commands/agent/caller.test.ts:120`; light gate `gate:test:packages/app`, `gate:test:apps/cli` PASS |
| R4 | MET | `apps/cli/src/commands/agent/caller.ts:157`; `packages/app/src/services/caller-registry.ts:172`, `:357`; `apps/server/src/middleware/bearer-guard.ts:377`; `apps/server/src/modules/mcp/index.ts:657`; `apps/server/src/modules/a2a/index.ts:325`; `packages/app/src/services/project-gateway.ts:1176`, `:1301`, `:1444`, `:1504`; `apps/server/tests/gateway-mcp-routing.test.ts:292`; `apps/server/tests/unified-auth.test.ts:264`; `packages/app/tests/services/caller-registry.test.ts:269`; light gate `gate:test:apps/server`, `gate:test:packages/app`, `gate:test:apps/cli` PASS |
| R5 | MET | `packages/app/src/services/caller-registry.ts:31`, `:219`, `:237`, `:260`; `packages/app/tests/services/caller-registry.test.ts:172`, `:204`; light gate `gate:test:packages/app` PASS |
| R6 | MET | `apps/server/src/middleware/bearer-guard.ts:156`, `:177`, `:187`, `:257`, `:367`; `packages/domain/src/local-files.ts:91`, `:114`; `apps/server/tests/unified-auth.test.ts:391`, `:584`; light gate `gate:test:apps/server`, `gate:test:packages/domain` PASS |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | `apps/server/tests/unified-auth.test.ts:178` (legacy MCP/A2A surface isolation, one warning per setting, no credential in warnings); light gate `gate:test:apps/server` PASS; supplementary `command:test:apps/server:exposure-modules` PASS |
| AC2 | MET | command | `packages/app/tests/services/caller-registry.test.ts:143`, `:172`, `:269`; `apps/server/tests/unified-auth.test.ts:264` (expired/wrong-project deny on project MCP and A2A); `apps/server/tests/gateway-mcp-routing.test.ts:292` (gateway filtering, 403 before start, expired 401); light gate `gate:test:packages/app`, `gate:test:apps/server` PASS |
| AC3 | MET | command | `apps/server/tests/unified-auth.test.ts:329` (one unified operator across project MCP, A2A and gateway root MCP); light gate `gate:test:apps/server` PASS |
| AC4 | MET | command | `apps/server/tests/unified-auth.test.ts:391` (two processes create one 0600 token; local ingress accepts, forwarded/external refuses) and `:584` (fail-closed bootstrap, bound-host listener classification); light gate `gate:test:apps/server` PASS |

Verdict: PASS

### References

- Feature: G93

### History

- 2026-12-24T07:29:49.580Z todo → wip (system)
- 2026-12-24T08:19:57.746Z wip → testing (system)
- 2026-12-24T08:19:58.731Z testing → done (system)

