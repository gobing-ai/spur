---
kind: design
title: Integrations module retirement
status: proposed
created_at: 2026-12-22
updated_at: 2026-12-22
related: [A89, A8, A82, A86, J95, K4, docs/plans/2026-12-22-retire-integrations-module-brainstorm.md]
tags: [web, gateway, mcp, a2a]
---

# Integrations module retirement

## 1. Issue and scope

**Status:** proposed (feature A89); nothing here is implemented yet.

The Integrations module repeats facts that Settings and Observability already show: surface state is in
Settings › General, tool outcomes in Observability › MCP, request outcomes in Observability › A2A. A89
removes the module and gives each remaining fact one owner.

Out of scope: `integrations.*` server procedures, contracts, the CLI, MCP and A2A protocol behavior.

## 2. Context and constraints

- A module exists because its folder exists (`apps/web/src/modules/discover.ts`), so deleting the folder
  removes the navigation entry. Old routes need an entry in `RETIRED_ROUTES` (`apps/web/src/router.tsx`).
- The gateway page belongs to all projects. It cannot show one project's readiness, members or calls, so
  only client setup for the gateway endpoint moves there.
- The gateway page is self-contained HTML with no external assets and renders in `packages/app`, which
  cannot import web code.
- A Board can run without a gateway, so the project must still show its own connection command.
- `integrations.usage` accepts any ISO `since`, so the Observability time range needs no contract change.

## 3. Solution

### 3.1 Destinations

| Today | Destination |
| --- | --- |
| Surfaces table | Settings › General **Services**: gateway, gateway MCP, project MCP, A2A |
| Config diagnostic; gateway-on, project-MCP-off warning | Settings › General **Services** |
| Project command `spur mcp --url …` | Settings › General, project MCP card |
| Tools table (origin, read/write, schema) | Observability › MCP **Tool Detail**, joined by tool name |
| Exposure findings | Observability › MCP, visible |
| Unadvertised tools | Observability › MCP **Tool Detail**, marked rows |
| Resource templates and reads, repeated failures, recent calls, calls by actor | Observability › MCP **Diagnostics**, collapsed |
| Cooperation sequence, no-inbound warning | Observability › A2A **Cooperation sequence** |
| Intake, auth refusals, A2A tasks, recent events | Observability › A2A **Diagnostics**, collapsed |
| Members, credential state, card inspector, request examples, outbound receipts | Settings › Agents **A2A Members** |
| Agent readiness | Settings › Agents **MCP Readiness** |
| Client config, gateway command, discovery probe | Gateway page **MCP client setup** |
| Tool latency card, gateway counters, usage window control, server version chip | Removed: shown by Tool Detail, the gateway page, the shell range and Settings › General |

### 3.2 Web

- **Reads.** Each section loads only what it needs and owns its error state. A failed `integrations.*`
  read never hides the tab's own data. `useIntegrations` is deleted.
- **Tool Detail** is the union of advertised tools and tools in the operational summary. Advertised tools
  with no calls show zero counts and `—` latency. The table no longer depends on `totals.total > 0`; the
  tiles and volume chart still do. If the catalog read fails, the table shows called tools only, with no
  row marked unadvertised, and a diagnostic.
- **Time.** `A2aSequence` takes `since?: string` in place of the module's window type. An `a2a.since`
  filter still wins. `UsageWindow` is deleted.
- **Settings › Agents** gains two sections after Agent Fleet, with matching filter chips. Card JSON and
  request examples stay behind their existing controls.
- **Helpers.** Surface state, links and table sorting move to `apps/web/src/lib/`; the sequence and its
  model move to `modules/observability/`. Helpers with no remaining caller are deleted, not moved.

### 3.3 Redirects

`RETIRED_ROUTES` accepts a target that depends on the query string:

| From | To |
| --- | --- |
| `/board/integrations?tab=mcp` | `/board/observability?tab=mcp` |
| `/board/integrations?tab=a2a&a2a.*` | `/board/observability?tab=a2a&a2a.*` |
| any other `/board/integrations` URL | `/board/settings/general` |

Links the product itself writes point to the new locations directly.

### 3.4 Gateway page

- A plug icon button in `.nav-actions` opens a native `<dialog>` docked right with `showModal()`. The
  platform supplies focus containment, Escape and focus return.
- Two native `<select>` controls choose agent and transport (`stdio bridge`, `HTTP`). The server renders
  every combination and the page script shows one. Each snippet has a copy button.
- `renderClientConfig` moves to `packages/app/src/services/mcp-client-config.ts` with the input
  `{ url, auth: { envName, tokenPresent, allowUnauthenticated? } }`. The `project-stdio` transport is
  dropped. The web copy is deleted, so there is one renderer.
- `GatewayIndexMcp.auth` gains optional `allowUnauthenticated`, so a snippet carries no authorization
  header when the endpoint needs none.
- **URL.** The server renders `http://localhost:<port>/mcp`. The page script replaces that origin with
  `location.origin`, which is the address the operator actually reached, including through an edge host.
  Request headers are not used to build URLs.
- Agents that predate protocol 2026-07-28 show the existing note to use the stdio bridge.
- With the endpoint off, the dialog shows `server.mcp.enabled` and the restart step, and no snippet.

## 4. Contract and compatibility

- No change to REST, oRPC, MCP, A2A or CLI surfaces. The gateway input change is additive and internal.
- Only variable names and set/unset are shown. All dynamic gateway text goes through `escapeHtml`.
- Per-agent config for a Board with no gateway is reduced to the stdio command.

### Acceptance proof

On the integrated tree, with a scratch project and a temporary registry:

```bash
(cd apps/web && bun test tests/modules/protocol-surfaces-browser.heavy.test.ts)
```

The test replaces `integrations-browser.heavy.test.ts` and reuses `runIntegrationsE2e`, which starts a real
`spur self serve`. In a real browser it checks:

| AC | Observation |
| --- | --- |
| R1, R2 | No Integrations entry; each old URL lands on its target with `a2a.*` filters kept |
| R3, R4 | Services lists each surface once; the stdio command names the project URL and no token |
| R5, R6 | A called and an uncalled tool share one table; a schema opens; Diagnostics lists the run's calls |
| R7, R8 | The sequence renders and filters; Diagnostics lists intake and tasks |
| R9 | Inbound and outbound members and readiness rows render; no token value is in the DOM |
| R10, R13 | On a served gateway page the icon opens the dialog, selects switch snippets, Escape returns focus; the off state shows no snippet |
| R12 | With `integrations.*` answering 500, each of the four tabs keeps its own data |

Evidence is a JSON receipt and light and dark screenshots under `.spur/run/integrations-proof/`. R11 is
checked by search and by the documentation contract check.

## 5. Tradeoffs and open questions

- **Moving everything into Observability** was rejected: members and client setup are configuration, not
  activity.
- **Putting A2A configuration on the gateway page** was rejected: members belong to one project.
- **Surfaces in Projects › Fleet** was rejected: Settings › General already has a Services section.
- **Settings › Agents grows by two sections.** Its filter chips keep each one reachable alone.
- **No ADR.** Ownership between modules follows existing boundaries; no lasting cross-module rule changes.
