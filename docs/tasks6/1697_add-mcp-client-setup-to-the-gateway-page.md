---
schema_version: 1
name: Add MCP client setup to the gateway page
status: done
template: feature-impl
created_at: 2026-12-23T06:42:54.772Z
updated_at: "2026-12-23T07:04:30.699Z"
feature_id: A89
priority: P2
tags:
  - gateway
  - mcp
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1697. Add MCP client setup to the gateway page

### Background

The MCP client configs live in the Board's Integrations module, which A89 removes. They describe one shared endpoint, so they belong on the gateway page.

Implements: R10, R13. Design: `docs/design/integrations-module-retirement.md` §3.4. Independent of the other A89 tasks; the web copy of the renderer is deleted by the removal task.

Rubric: E4 D1 L1 C0 R1 = 7 → separate task: different package, own review.

### Requirements

- [x] R1. Add `packages/app/src/services/mcp-client-config.ts` rendering a config for each of the ten supported agents over the stdio bridge and HTTP, from `{ url, auth }` only.
- [x] R2. Add a plug icon button to the gateway header that opens a right-docked native `<dialog>` with agent and transport selects, the config, its path and notes, the `spur mcp --gateway` command and a discovery probe, each with a copy button.
- [x] R3. Snippets use the browser's own origin at view time; without script the page shows the loopback URL.
- [x] R4. Show only the credential variable name and set or unset. Omit the authorization header when `allowUnauthenticated` applies and no token is set.
- [x] R5. With the endpoint off, show how to enable it and no snippet.
- [x] R6. Escape and the close button close the dialog and return focus to the icon.
- [x] R7. Update `docs/design/project-gateway.md`.

### Acceptance Criteria

- [x] AC1 — The gateway page offers MCP client setup behind a new icon (req: R1; R2; R3; R4; R6; R7)
- [x] AC2 — The gateway MCP dialog explains a disabled endpoint (req: R5)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** the server renders every agent and transport combination; the page script only switches visibility and replaces the loopback origin with `location.origin`. This keeps one tested renderer and no client templating.

**Rejected**

- Building URLs from request headers: adds host-trust decisions to a page that does not need them.
- Rendering snippets in the browser: a second renderer in an untyped script.

**Signature**

```ts
renderMcpClientConfig(target: { url: string; auth: { envName: string; tokenPresent: boolean; allowUnauthenticated?: boolean } }, agent: McpClientAgent, transport: 'gateway-stdio' | 'http'): McpClientConfigView
```

**Invariants:** all dynamic text goes through `escapeHtml`; no token value reaches the page input; no external assets; `GatewayIndexMcp.auth.allowUnauthenticated` is optional.

### Plan

1. Write failing tests in `packages/app/tests/services/project-gateway-html.test.ts` for the button, the on and off dialogs, escaping and the absence of token values.
2. Move the renderer cases from `apps/web/tests/modules/integrations/helpers.test.ts` to a new test in `packages/app`, then port the renderer with the narrower input. Leave the web copy in place.
3. Pass `allowUnauthenticated` through `GatewayIndexMcp`.
4. Add the button, dialog, styles and script beside the existing system-info control.
5. Update `docs/design/project-gateway.md`.
6. Exercise the page in a real browser: open, switch both selects, copy, Escape, off state, narrow width. The repeatable proof is owned by the removal task.
7. Run `bun run spur-check`.

### Solution

| Site | Change |
| --- | --- |
| `packages/app/src/services/mcp-client-config.ts:154` | One renderer for ten agents over the stdio bridge and HTTP, from `{ url, auth }` |
| `packages/app/src/services/mcp-client-config.ts:178` | `server/discover` probe |
| `packages/app/src/services/project-gateway-html.ts:147` | On and off dialog markup, every combination rendered on the server |
| `packages/app/src/services/project-gateway-html.ts:1032` | Plug icon in the header, present when an MCP snapshot exists |
| `packages/app/src/services/project-gateway-html.ts:1150` | Page script: origin swap, open and close, selects, copy |
| `docs/design/project-gateway.md` | §4.1a client setup contract |

**Differences from the web copy, both fixes:** its HTTP JSON ended an object with a trailing comma, so no JSON
client could parse it; the port builds objects and uses `JSON.stringify`. Its probe lacked the
`Mcp-Protocol-Version` header the endpoint requires.

The gateway already passes `allowUnauthenticated` (`apps/server/src/gateway.ts:122`), so only the page input type changed.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
| R2 | MET | packages/app/src/services/project-gateway-html.ts:523 |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
| R6 | MET | packages/app/src/services/project-gateway-html.ts:1164 |
| R7 | MET | docs/design/project-gateway.md:112 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/mcp-client-config.test.ts tests/services/project-gateway-html.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: A89

### History

- 2026-12-23T06:50:41.708Z todo → wip (system)
- 2026-12-23T07:04:29.443Z wip → testing (system)
- 2026-12-23T07:04:30.692Z testing → done (system)

