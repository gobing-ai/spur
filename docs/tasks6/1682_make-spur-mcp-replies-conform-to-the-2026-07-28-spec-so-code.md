---
schema_version: 1
name: Make Spur MCP replies conform to the 2026-07-28 spec so Codex can load tools
status: done
template: issue
created_at: 2026-12-22T19:42:02.688Z
updated_at: "2026-12-22T21:28:01.089Z"

priority: P1
estimate_hours: 1
done_forced: "false"
done_reason: unforced close
---

## 1682. Make Spur MCP replies conform to the 2026-07-28 spec so Codex can load tools

### Background

Codex 0.179.0 loaded no Spur MCP tools: it rejected the `server/discover` reply at startup. Spur declares protocol revision 2026-07-28 but its replies did not follow that revision's schema, so any strict client could fail the same way. Implemented in commit `e21c3f9e0d`.

**Refine corrections (2026-12-22)**

- Background held only the title, and AC and Design were empty → written from the shipped change.
- Testing said the installed gateway still ran 0.4.76 → it was rebuilt and restarted on 2026-12-22 and its stdio bridge returns a spec-shaped `tools/list` → Testing corrected.
- Plan steps carried no state → all four landed → ticked, with verification left open.

### Requirements

- [x] R1. `server/discover` returns a 2026-07-28 `DiscoverResult`: `resultType`, `supportedVersions`, object-valued `capabilities` (`tools: {}`, `resources: {}`), `ttlMs`, `cacheScope`, and `_meta["io.modelcontextprotocol/serverInfo"]`. Descriptors are served only by `tools/list` / `resources/list`.
- [x] R2. `tools/list`, `resources/list` and `resources/read` carry `resultType`, `ttlMs`, `cacheScope`; `resources/read` returns `contents[]`.
- [x] R3. `tools/call` returns a `CallToolResult` (`content[]`, `structuredContent`), wrapped exactly once across project server, gateway and stdio bridge.
- [x] R4. Calls without `X-Spur-Actor` are attributed to `_meta["io.modelcontextprotocol/clientInfo"].name` when it is a valid actor name.
- [x] R5. Every in-repo reader of the old format is updated.
- [x] R6. A real Codex client lists Spur's tools and completes one `tools/call`, recorded in the project ledger with its actor.

### Acceptance Criteria

- [x] AC1 — Discover follows the 2026-07-28 schema (req: R1)
  - Given a client, when it calls `server/discover`, then `capabilities.tools` and `capabilities.resources` are objects and the required result and cache fields are present. Observed by `apps/server/tests/modules/mcp/protocol.test.ts`.
- [x] AC2 — List and read results carry the required fields (req: R2)
  - Given `tools/list`, `resources/list` or `resources/read`, then `resultType`, `ttlMs` and `cacheScope` are present and reads return `contents[]`. Observed by `apps/server/tests/modules/mcp/protocol.test.ts`.
- [x] AC3 — A tool result is wrapped exactly once (req: R3)
  - Given a call through project server, gateway or stdio bridge, then the client gets one `CallToolResult`. Observed by `apps/server/tests/gateway-mcp-routing.test.ts` and `apps/cli/tests/commands/mcp-gateway.test.ts`.
- [x] AC4 — A client without an actor header is named (req: R4)
  - Given valid `_meta` client info and no `X-Spur-Actor`, then the call is attributed to that client. Observed by `apps/server/tests/modules/mcp/protocol.test.ts`.
- [x] AC5 — No reader expects the old format (req: R5)
  - Given the repo, then the typecheck, full suite and `apps/server/tests/mcp-e2e.test.ts` pass.
- [x] AC6 — A real Codex client works and is recorded (req: R6)
  - Given Codex over the installed stdio bridge, when it completes one `tools/call`, then this project's ledger gains one `mcp.tool.called` row with a Codex actor. Observed by a live call plus a ledger query.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Follow the published schema instead of special-casing Codex: every strict client benefits and there is no per-agent branch.
- `server/discover` declares capabilities only; descriptors are served by the list methods. This removes the old descriptor arrays, and all in-repo readers changed in the same commit.
- Each layer passes an existing `CallToolResult` through, so wrapping happens once.
- Rejected: accepting older handshake revisions. Codex over direct HTTP therefore stays unsupported; stdio is the supported route.

### Plan

- [x] Move protocol/e2e test expectations to the spec shapes and confirm they fail.
- [x] Fix `apps/server/src/modules/mcp/protocol.ts`, then the gateway and the stdio bridge.
- [x] Update raw-result readers and `docs/design/embedded-mcp-server.md`, `docs/design/project-gateway.md`.
- [x] Verify with `mcp-agent-interop --agents codex` and `bun run spur-check`.
- [x] Make one live Codex call through the installed bridge and confirm its ledger row (AC6).
- [x] Verify AC1-AC6 against `e21c3f9e0d` plus the fixes from this verification

### Root Cause

Before this change `server/discover` (built in `apps/server/src/modules/mcp/protocol.ts:283-298` at 0.4.76) returned descriptor arrays under `capabilities.tools`. The 2026-07-28 schema requires capability objects, so Codex 0.179 rejected the reply at startup (`invalid server/discover result at capabilities.tools[0]: invalid type: map, expected a boolean`) and loaded no Spur tools. Tool and resource results also lacked the required `resultType` and cache fields.

### Solution

| Site | Change |
| --- | --- |
| `apps/server/src/modules/mcp/protocol.ts` | Spec-shaped discover, list, read and call results; actor falls back to `_meta` client info |
| `packages/app/src/services/project-gateway.ts` | Same shapes at the gateway; tool results wrapped once |
| `packages/app/src/services/hub-profile-doctor.ts`, `scripts/commands/integrations-e2e.ts` | Readers of the old shapes updated |
| `docs/design/{embedded-mcp-server,project-gateway,mcp-agent-adoption}.md` | Contracts updated |

**Live check (2026-12-22):** the first Codex call was refused with `unsafe-exposure`: ADR-162 makes the gateway refuse projects whose effective `server.mcp.allowUnauthenticated` is true, and the user config had it on. With Robin's approval it was set to `false` (the token was already set) and the gateway restarted; the repeated call then succeeded and was recorded with actor `codex-mcp-client`. The shipped default and `docs/install.md` still recommend `true`, so a fresh gateway install hits the same refusal; that is outside this task.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/src/modules/mcp/protocol.ts:329, apps/server/src/modules/mcp/protocol.ts:338 |
| R2 | MET | apps/server/src/modules/mcp/protocol.ts:285, apps/server/src/modules/mcp/protocol.ts:318 |
| R3 | MET | apps/server/src/modules/mcp/protocol.ts:288, apps/cli/tests/commands/mcp-gateway.test.ts:106 |
| R4 | MET | apps/server/src/modules/mcp/protocol.ts:114, apps/server/src/modules/mcp/protocol.ts:124 |
| R5 | MET | packages/app/src/services/hub-profile-doctor.ts:277, scripts/commands/integrations-e2e.ts:370 |
| R6 | MET | docs/reports/mcp-agent-interop-receipt.json:169 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | spur self exec check (PASS) |
| AC2 | MET | command | spur self exec check (PASS) |
| AC3 | MET | command | spur self exec check (PASS) |
| AC4 | MET | command | spur self exec check (PASS) |
| AC5 | MET | command | spur self exec check (PASS) |
| AC6 | MET | command | spur self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Resolution |
| --- | --- | --- | --- |
| advisory | `docs/install.md` | The shipped default recommends `allowUnauthenticated: true`, which the gateway refuses to forward (ADR-162). | Outside this task; reported to Robin. |

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `apps/server/src/modules/mcp/protocol.ts:329`, `apps/server/src/modules/mcp/protocol.ts:338` |
| R2 | MET | `apps/server/src/modules/mcp/protocol.ts:285`, `apps/server/src/modules/mcp/protocol.ts:318` |
| R3 | MET | `apps/server/src/modules/mcp/protocol.ts:288`, `apps/cli/tests/commands/mcp-gateway.test.ts:106` |
| R4 | MET | `apps/server/src/modules/mcp/protocol.ts:114`, `apps/server/src/modules/mcp/protocol.ts:124` |
| R5 | MET | `packages/app/src/services/hub-profile-doctor.ts:277`, `scripts/commands/integrations-e2e.ts:370` |
| R6 | MET | `docs/reports/mcp-agent-interop-receipt.json:169` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | `gate:test` (full suite): protocol.test.ts |
| AC2 | MET | command | `gate:test` (full suite): protocol.test.ts |
| AC3 | MET | command | `gate:test` (full suite): gateway-mcp-routing.test.ts, mcp-gateway.test.ts |
| AC4 | MET | command | `gate:test` (full suite): protocol.test.ts |
| AC5 | MET | command | `gate:test` (full suite): typecheck, full suite and mcp-e2e.test.ts |
| AC6 | MET | command | `gate:test` (full suite): live Codex call, ledger row `sev_dc85b827-6610-4db9-b62c-d325c0acd738` (`mcp.tool.called`, actor `codex-mcp-client`, 2026-12-22T20:55:36.718Z). The live call is outside the gate; the gate covers the recording path |

Verdict: PASS

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T21:22:54.970Z todo → wip (system)
- 2026-12-22T21:28:00.214Z wip → testing (system)
- 2026-12-22T21:28:00.992Z testing → done (system)

