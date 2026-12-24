---
schema_version: 1
name: Unify MCP and A2A credentials under server.auth with expiry and project limits
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.738Z
updated_at: "2026-12-24T02:57:38.519Z"
feature_id: G93
priority: P1
tags:
  - auth
estimate_hours: 8

ac_altitude: graduating
ac_numbering: task-local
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

- [ ] R1. `server.auth.tokenEnv` names one operator token accepted by MCP, A2A and the gateway root endpoint.
- [ ] R2. `server.mcp.authEnv`, `server.a2a.authEnv` and their `allowUnauthenticated` flags keep working for one release; a legacy token opens only its own surface, and one warning per process names the replacement without printing a token.
- [ ] R3. New callers expire after 90 days unless `spur agent caller-issue --expires-in <days>` says otherwise; existing records keep their expiry.
- [ ] R4. `spur agent caller-issue --project <id>` without `--member` limits a caller to that project for every scope, enforced on project servers and at the gateway.
- [ ] R5. A record that uses the new fields is written under registry version 2, and an older parser refuses that file.
- [ ] R6. A machine-local operator token is created once with mode 0600 and accepted for local calls only.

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

- [ ] 1. Put failing cases in `packages/app/tests/services/caller-registry.test.ts`, `apps/cli/tests/commands/agent/caller.test.ts` and `apps/server/tests/gateway-mcp-routing.test.ts` plus the A2A module fixture. Cover v1/v2, upgrade/legacy isolation, expired/revoked/wrong project, untrusted actor and machine-local ingress distinction.
- [ ] 2. Add config/schema defaults and token-file bootstrap; implement registry and CLI validation through existing owners.
- [ ] 3. Wire the shared resolver at the existing ingress and route checks, preserve the one-release compatibility path and test concurrent token creation and registry mutations.
- [ ] 4. Exercise real HTTP MCP, A2A and gateway requests with isolated registry and synthetic credentials. Prove one warning per deprecated setting and mode 0600 without printing tokens. Verify the prior parser rejects the v2 fixture, and capture observations for 1711.
- [ ] 5. Run targeted workspace tests and the task gate; publish resolved principal/project/credential contract for 1705, 1707 and B94 1715.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
