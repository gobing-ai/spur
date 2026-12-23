---
kind: plan
title: Retire the Integrations Board module — brainstorm
status: proposed
created_at: 2026-12-22
updated_at: 2026-12-22
related:
  - docs/design/integrations-module.md
  - docs/design/project-gateway.md
  - docs/design/board-settings-tabview.md
  - docs/design/observability-contracts.md
tags: [plan, brainstorm, web, gateway, integrations, observability, settings]
needs_design: true
run_id: bb726c38-eb0f-434d-b3ef-680813e9a337
---

# Retire the Integrations Board module — brainstorm

## Overview

The Integrations module (A82) was added when no other place showed the MCP and A2A surfaces. Since
then Observability gained its own MCP and A2A tabs and Settings › General gained a Services section,
so most of the module now repeats one of them. The operator asks to retire it and names a destination
for each part.

## What overlaps today

| Integrations content | Already shown at | Left over |
|---|---|---|
| Summary › Surfaces | Settings › General › Services (`apps/web/src/modules/settings/GeneralView.tsx:177`): gateway, MCP and A2A state, URL, auth variable name | gateway MCP state, config diagnostic, gateway-without-project-MCP warning, stdio command |
| MCP › Tools | Observability › MCP › Tool Detail (`apps/web/src/modules/observability/McpTab.tsx`): per-tool outcomes and latency | origin, read/write, input schema, and tools with zero calls |
| Summary details › latency, failures, refusals, gateway counters | Observability › MCP and A2A totals; gateway page System Info popover (`packages/app/src/services/project-gateway-html.ts:89,131`) | actor attribution, resource reads, repeated failures |
| A2A tab sequence | nothing | all of it (`apps/web/src/modules/integrations/A2aSequence.tsx:754`) |

## Constraints found

- The gateway page is one static HTML response with an embedded script and no external assets
  (`packages/app/src/services/project-gateway-html.ts:79`). It cannot host the React drawer. A new icon
  there means re-rendering the content on the server.
- The gateway serves every project on the machine. Usage, recent calls, members and card inspection
  belong to one project, so on that page they would need a project picker and proxied reads.
- The client config renderer lives in the web module
  (`apps/web/src/modules/integrations/helpers.ts:171`) and takes a project's `IntegrationsStatus`.
- A Board run with plain `spur serve` has no gateway page at all.
- Two other modules import from the retired folder:
  `apps/web/src/modules/settings/GeneralView.tsx:6` and
  `apps/web/src/modules/observability/OperationTree.tsx:2`.
- `integrations.usage` accepts any ISO `since` (`packages/contracts/src/integrations.ts:269`), so the
  Observability time range can drive it without a contract change.

## Approaches

### A. Move everything exactly as written

Copy Surfaces into Settings, add a second tools table to Observability › MCP, and put both drawers
behind gateway icons.

- Pros: literal match to the ask; no judgment about content.
- Cons: Services and Surfaces would sit side by side with the same facts; two tool tables with
  different columns; project data on a machine-wide page needs new gateway reads; nothing for a Board
  without a gateway.

### B. Retire the module and split content by who needs it (recommended)

Merge into the existing sections instead of adding parallel ones. Telemetry goes to Observability,
project configuration goes to Settings, and connecting a client goes to the gateway page.

- Pros: one place per fact; no new endpoint or contract; the gateway gets only machine-wide content;
  net code reduction.
- Cons: more per-item decisions; the client config renderer moves across packages; three surfaces
  change in one feature.

### C. Keep the module but slim it to the A2A sequence

- Pros: smallest diff.
- Cons: keeps the navigation entry the operator wants gone, for a single view that fits Observability.

## Recommendation

Approach B. It keeps every destination the operator named and differs from the literal text in three
places: Surfaces merges into Services, Tools merges into Tool Detail, and the drawers are split so only
client setup goes to the gateway. A2A configuration uses the operator's Settings › Agents option.

## Design Summary

| Content | Destination |
|---|---|
| Surfaces, config diagnostic, gateway-without-project warning, project stdio command | Settings › General › Services |
| Tools catalog (origin, read/write, schema), exposure findings | Observability › MCP, merged into Tool Detail; listed even with zero calls |
| Unadvertised usage, resource reads and templates, repeated failures, recent calls, actor attribution | Observability › MCP, collapsed diagnostics section |
| Client config, gateway command, discovery probe | Gateway page: new MCP icon opening a right-docked dialog |
| Agent readiness | Settings › Agents |
| A2A sequence, no-inbound warning | Observability › A2A, new section |
| A2A intake, auth refusals, A2A tasks, recent events | Observability › A2A, collapsed diagnostics section |
| A2A members, card inspection, credential state, request examples | Settings › Agents |
| Tool latency, usage window control, gateway counters, server version chip | Removed; already shown elsewhere or replaced by the shell time range |

- Old `/integrations` links redirect: `mcp` and `a2a` to the matching Observability tab, everything
  else to Settings › General.
- Shared helpers and the drawer move out of the retired folder; the folder and its tests are deleted.
- The gateway dialog covers the gateway endpoint only (stdio bridge and HTTP) for the ten supported
  agents. It shows the auth variable name, never a token value.
- Server routes, contracts and the `integrations` service stay as they are.

## Risks

- Settings › Agents is already long; the two additions must be compact or collapsed.
- Observability tabs would now make more reads; the added sections load independently so a failure in
  one does not blank the tab.

## Next Steps

System design fixes the section contracts, the renderer's new home and the redirect. Decomposition
then yields Settings, Observability MCP, Observability A2A, gateway, and removal work.
