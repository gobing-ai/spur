---
schema_version: 1
name: Show protocol surfaces, A2A members and MCP readiness in Settings
status: todo
template: feature-impl
created_at: 2026-12-23T06:42:54.780Z
updated_at: "2026-12-23T06:43:35.749Z"
feature_id: A89
priority: P2
tags:
  - web
  - settings
estimate_hours: 5

dependencies: ["1698"]
---

## 1699. Show protocol surfaces, A2A members and MCP readiness in Settings

### Background

Settings › General already has a Services section with gateway, MCP and A2A cards, so the Integrations Surfaces table is a second copy. A2A members and agent readiness are project configuration and belong in Settings › Agents.

Implements: R3, R4, R9, R12 (Settings tabs). Design: `docs/design/integrations-module-retirement.md` §3.1, §3.2. Starts after "Move the MCP tool catalog and A2A sequence into Observability", which moves the shared helpers.

Rubric: E5 D1 L1 C1 R0 = 8 → separate task: different module and design satellite.

### Requirements

- [ ] R1. Services shows the gateway, gateway MCP, project MCP and A2A listener once each, with state, URL and auth variable name.
- [ ] R2. Services shows the config diagnostic and the gateway-on, project-MCP-off warning, each with its remedy.
- [ ] R3. The project MCP card shows a copyable `spur mcp --url …` command whenever the surface is on, with or without a gateway, and no token value.
- [ ] R4. Settings › Agents gains A2A Members: inbound role, write fence, card URL, on-demand card JSON and request examples; outbound target, credential variable name with set or unset, and receipts.
- [ ] R5. Settings › Agents gains MCP Readiness: one row per supported agent with state, detail and remedy, or a not-reported note when the server cannot answer.
- [ ] R6. Both sections have filter chips, and each loads and fails on its own.
- [ ] R7. Update `docs/design/board-settings-tabview.md`.

### Acceptance Criteria

- [ ] AC1 — Settings General shows every protocol surface once in Services (req: R1; R2; R7)
- [ ] AC2 — A Board without a gateway still offers a client connection command (req: R3)
- [ ] AC3 — Settings Agents shows A2A members and MCP readiness (req: R4; R5)
- [ ] AC4 — A failed read affects only its own section (req: R6)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** extend the Services cards in `GeneralView` and add two section components rendered by `AgentsView` after Agent Fleet. The member list and card inspector are lifted from `A2aConfigDrawer`; readiness is lifted from `McpTab`.

- The new sections read once per mount and do not join the Agents poll.
- A 404 or 503 readiness answer is "not reported", not an error.

**Rejected:** Projects › Fleet for surfaces (it lists agents, not endpoints); a new Settings tab (two short sections do not need one).

**Invariants:** variable names and set or unset only; tab order unchanged; no contract change.

### Plan

1. Write failing tests for the four Services cards, both warnings, the no-gateway command, and a failed read in each tab.
2. Extend Services in `GeneralView`.
3. Add A2A Members and MCP Readiness to `AgentsView` with filter chips.
4. Update `docs/design/board-settings-tabview.md`.
5. Exercise both tabs in a real browser. Run `(cd apps/web && bun test tests/settings-tabs.heavy.test.ts)`; the integrated proof is owned by the removal task.
6. Run `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A89

### History
