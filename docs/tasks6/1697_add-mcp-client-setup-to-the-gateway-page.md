---
schema_version: 1
name: Add MCP client setup to the gateway page
status: todo
template: feature-impl
created_at: 2026-12-23T06:42:54.772Z
updated_at: "2026-12-23T06:42:54.868Z"
feature_id: A89
priority: P2
tags:
  - gateway
  - mcp
estimate_hours: 4

---

## 1697. Add MCP client setup to the gateway page

### Background

The MCP client configs live in the Board's Integrations module, which A89 removes. They describe one shared endpoint, so they belong on the gateway page.

Implements: R10, R13. Design: `docs/design/integrations-module-retirement.md` §3.4. Independent of the other A89 tasks; the web copy of the renderer is deleted by the removal task.

Rubric: E4 D1 L1 C0 R1 = 7 → separate task: different package, own review.

### Requirements

- [ ] R1. Add `packages/app/src/services/mcp-client-config.ts` rendering a config for each of the ten supported agents over the stdio bridge and HTTP, from `{ url, auth }` only.
- [ ] R2. Add a plug icon button to the gateway header that opens a right-docked native `<dialog>` with agent and transport selects, the config, its path and notes, the `spur mcp --gateway` command and a discovery probe, each with a copy button.
- [ ] R3. Snippets use the browser's own origin at view time; without script the page shows the loopback URL.
- [ ] R4. Show only the credential variable name and set or unset. Omit the authorization header when `allowUnauthenticated` applies and no token is set.
- [ ] R5. With the endpoint off, show how to enable it and no snippet.
- [ ] R6. Escape and the close button close the dialog and return focus to the icon.
- [ ] R7. Update `docs/design/project-gateway.md`.

### Acceptance Criteria

- [ ] AC1 — The gateway page offers MCP client setup behind a new icon (req: R1; R2; R3; R4; R6; R7)
- [ ] AC2 — The gateway MCP dialog explains a disabled endpoint (req: R5)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A89

### History
