---
schema_version: 1
name: Make Spur MCP replies conform to the 2026-07-28 spec so Codex can load tools
status: todo
template: issue
created_at: 2026-12-22T19:42:02.688Z
updated_at: "2026-12-22T20:29:24.961Z"

---

## 1682. Make Spur MCP replies conform to the 2026-07-28 spec so Codex can load tools

### Background

Captured from the creation title: "Make Spur MCP replies conform to the 2026-07-28 spec so Codex can load tools".

### Requirements

- [ ] R1. `server/discover` returns a 2026-07-28 `DiscoverResult`: `resultType`, `supportedVersions`, object-valued `capabilities` (`tools: {}`, `resources: {}`), `ttlMs`, `cacheScope`, and `_meta["io.modelcontextprotocol/serverInfo"]`. Descriptors are served only by `tools/list` / `resources/list`.
- [ ] R2. `tools/list`, `resources/list` and `resources/read` carry `resultType`, `ttlMs`, `cacheScope`; `resources/read` returns `contents[]`.
- [ ] R3. `tools/call` returns a `CallToolResult` (`content[]`, `structuredContent`), wrapped exactly once across project server, gateway and stdio bridge.
- [ ] R4. Calls without `X-Spur-Actor` are attributed to `_meta["io.modelcontextprotocol/clientInfo"].name` when it is a valid actor name.
- [ ] R5. Every in-repo reader of the old format is updated.
- [ ] R6. A real Codex client lists Spur's tools and completes one `tools/call`, recorded in the project ledger with its actor.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

1. Move protocol/e2e test expectations to the spec shapes and confirm they fail.
2. Fix `apps/server/src/modules/mcp/protocol.ts`, then the gateway and the stdio bridge.
3. Update raw-result readers and `docs/design/embedded-mcp-server.md`, `docs/design/project-gateway.md`.
4. Verify with `mcp-agent-interop --agents codex` and `bun run spur-check`.

### Root Cause

Before this change `server/discover` (built in `apps/server/src/modules/mcp/protocol.ts:283-298` at 0.4.76) returned descriptor arrays under `capabilities.tools`. The 2026-07-28 schema requires capability objects, so Codex 0.179 rejected the reply at startup (`invalid server/discover result at capabilities.tools[0]: invalid type: map, expected a boolean`) and loaded no Spur tools. Tool and resource results also lacked the required `resultType` and cache fields.

### Solution

| Site | Change |
| --- | --- |
| `apps/server/src/modules/mcp/protocol.ts` | Spec-shaped discover, list, read and call results; actor falls back to `_meta` client info |
| `packages/app/src/services/project-gateway.ts` | Same shapes at the gateway; tool results wrapped once |
| `packages/app/src/services/hub-profile-doctor.ts`, `scripts/commands/integrations-e2e.ts` | Readers of the old shapes updated |
| `docs/design/{embedded-mcp-server,project-gateway,mcp-agent-adoption}.md` | Contracts updated |

### Testing

- Real client: `docs/reports/mcp-agent-interop-receipt.json` has codex-cli 0.179.0 over stdio as `pass`, with 45 tools listed and one `tools/call` completed.
- Codex over direct HTTP is still `rejected-legacy-revision` (it sends the older handshake); stdio is the supported route.
- 2026-12-22: lint, typecheck, pre and post rules pass; full suite 15,485 pass, 0 fail, per-file coverage thresholds met.
- Not verified: a running installed gateway; it still runs 0.4.76 until rebuilt and restarted.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
