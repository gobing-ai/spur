---
schema_version: 1
name: Unify MCP and A2A credentials under server.auth with expiry and project limits
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.738Z
updated_at: "2026-12-24T01:26:07.784Z"
feature_id: G93
priority: P1
tags:
  - auth
estimate_hours: 8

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

### Requirements

- [ ] R1. `server.auth.tokenEnv` names one operator token accepted by MCP, A2A and the gateway root endpoint.
- [ ] R2. `server.mcp.authEnv`, `server.a2a.authEnv` and their `allowUnauthenticated` flags keep working for one release; a legacy token opens only its own surface, and one warning per process names the replacement without printing a token.
- [ ] R3. New callers expire after 90 days unless `spur agent caller-issue --expires-in <days>` says otherwise; existing records keep their expiry.
- [ ] R4. `spur agent caller-issue --project <id>` without `--member` limits a caller to that project for every scope, enforced on project servers and at the gateway.
- [ ] R5. A record that uses the new fields is written under registry version 2, and an older parser refuses that file.
- [ ] R6. A machine-local operator token is created once with mode 0600 and accepted for local calls only.

### Acceptance Criteria

- [ ] AC1 — Old auth settings keep working for one release (req: R2)
- [ ] AC2 — Callers expire by default and can be limited to projects (req: R3; R4; R5)

Task checks: run a real MCP call and a real A2A call with the operator token, each legacy token and a limited caller. Load a version 2 file with the current released parser and confirm it refuses.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Extend `apps/server/src/middleware/bearer-guard.ts` and `packages/app/src/services/caller-registry.ts`; all surfaces keep calling one principal resolver. Reason: a second guard would drift.
- Write version 2 only when a record needs it, so installs that do not use project limits stay readable by older processes. Rejected: always writing version 2, which would lock out every running older server on the first change.
- Resolve legacy settings to surface-bound principals in one config function; do not branch in each surface.
- Invariants: digests only on disk, registry errors fail closed, tokens never logged. ADR-162 exposure checks in `packages/app/src/services/exposure-guard.ts` read the resolved settings.
- No new config beyond `server.auth.tokenEnv` and `server.auth.localApi`; the latter is defined here and used by the next task.

### Plan

- [ ] 1. List the failure modes of the resolver, then write failing tests for legacy isolation, expiry, project limits and version refusal.
- [ ] 2. Add the config keys to `packages/config/src/index.ts`, `env-registry.ts` and the generated JSON schema; update both example configs.
- [ ] 3. Extend the registry (projects, default expiry, version 2) and the machine-local token helper.
- [ ] 4. Resolve operator, legacy and caller principals in the guard; update MCP, A2A and gateway root call sites.
- [ ] 5. Add `--expires-in` and the wider `--project` meaning to `caller-issue`; update the CLI reference and design satellites.
- [ ] 6. Run focused tests, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
