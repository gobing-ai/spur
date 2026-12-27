---
schema_version: 1
name: Delegate tunneled Board sign-in to a trusted reverse proxy
status: done
template: issue
created_at: 2026-12-26T19:58:47.275Z
updated_at: "2026-12-27T02:11:51.055Z"

done_forced: "false"
done_reason: unforced close
---

## 1728. Delegate tunneled Board sign-in to a trusted reverse proxy

### Background

Robin uses a protected HTTPS tunnel and wants a single Board sign-in. The machine-local credential is intentionally restricted to direct loopback.

### Requirements

- [x] R1. Allow one explicitly configured proxy-authenticated hostname to open the Board through a loopback-only gateway without asking for a Spur token.
- [x] R2. Keep credential checks for direct, LAN, other hostname, and non-Board protocol requests.
- [x] R3. Verify through real HTTP listeners.

### Acceptance Criteria

- [x] AC1 — A browser behind the configured HTTPS proxy opens the prefixed Board without a Spur cookie (req: R1).
- [x] AC2 — Direct and alternate hosts, cross-origin writes and unauthenticated MCP requests remain denied (req: R2).
- [x] AC3 — Real gateway and project HTTP fixtures exercise the configuration (req: R3).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use one explicit hostname with an allowlisted loopback gateway. The operator controls the authenticating proxy and all local processes. Keep explicit bearer credentials authoritative.

### Plan

1. Add the gateway integration test.
2. Wire the gateway setting and existing operator authorization.
3. Verify and document the gateway contract.

### Root Cause

packages/app/src/services/board-session.ts:227 accepts the machine token only for local requests. The gateway previously had no way to delegate authentication to an upstream proxy.

### Solution

packages/config/src/index.ts:1581 and apps/cli/schemas/spur-config.schema.json:1005 declare boardAuthHost. apps/cli/src/commands/self/serve.ts:144 passes it into packages/app/src/services/project-gateway.ts:2136. apps/web/src/components/BoardApp.tsx:68 reads the proxy marker through RegistryProvider and LeftSidebar hides sign-out. config/config.global.yaml:226 and docs/design/unified-auth-and-pairing.md:192 document the trust boundary. apps/server/tests/gateway-edge.test.ts:65 and apps/web/tests/board-session-browser.heavy.test.ts:582 exercise the gateway and browser.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | bun apps/cli/src/index.ts self exec check (PASS) |
| R2 | MET | bun apps/cli/src/index.ts self exec check (PASS) |
| R3 | MET | bun apps/cli/src/index.ts self exec check (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bun apps/cli/src/index.ts self exec check (PASS) |
| AC2 | MET | command | bun apps/cli/src/index.ts self exec check (PASS) |
| AC3 | MET | command | bun apps/cli/src/index.ts self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-26T20:04:01.123Z todo → wip (system)
- 2026-12-27T02:11:49.175Z wip → testing (system)
- 2026-12-27T02:11:50.639Z testing → done (system)

