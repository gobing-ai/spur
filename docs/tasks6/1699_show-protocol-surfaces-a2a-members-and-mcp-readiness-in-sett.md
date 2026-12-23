---
schema_version: 1
name: Show protocol surfaces, A2A members and MCP readiness in Settings
status: done
template: feature-impl
created_at: 2026-12-23T06:42:54.780Z
updated_at: "2026-12-23T07:22:37.329Z"
feature_id: A89
priority: P2
tags:
  - web
  - settings
estimate_hours: 5

dependencies: ["1698"]
done_forced: "false"
done_reason: unforced close
---

## 1699. Show protocol surfaces, A2A members and MCP readiness in Settings

### Background

Settings › General already has a Services section with gateway, MCP and A2A cards, so the Integrations Surfaces table is a second copy. A2A members and agent readiness are project configuration and belong in Settings › Agents.

Implements: R3, R4, R9, R12 (Settings tabs). Design: `docs/design/integrations-module-retirement.md` §3.1, §3.2. Starts after "Move the MCP tool catalog and A2A sequence into Observability", which moves the shared helpers.

Rubric: E5 D1 L1 C1 R0 = 8 → separate task: different module and design satellite.

### Requirements

- [x] R1. Services shows the gateway, gateway MCP, project MCP and A2A listener once each, with state, URL and auth variable name.
- [x] R2. Services shows the config diagnostic and the gateway-on, project-MCP-off warning, each with its remedy.
- [x] R3. The project MCP card shows a copyable `spur mcp --url …` command whenever the surface is on, with or without a gateway, and no token value.
- [x] R4. Settings › Agents gains A2A Members: inbound role, write fence, card URL, on-demand card JSON and request examples; outbound target, credential variable name with set or unset, and receipts.
- [x] R5. Settings › Agents gains MCP Readiness: one row per supported agent with state, detail and remedy, or a not-reported note when the server cannot answer.
- [x] R6. Both sections have filter chips, and each loads and fails on its own.
- [x] R7. Update `docs/design/board-settings-tabview.md`.

### Acceptance Criteria

- [x] AC1 — Settings General shows every protocol surface once in Services (req: R1; R2; R7)
- [x] AC2 — A Board without a gateway still offers a client connection command (req: R3)
- [x] AC3 — Settings Agents shows A2A members and MCP readiness (req: R4; R5)
- [x] AC4 — A failed read affects only its own section (req: R6)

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

Implemented the host work item for **A89 / 1699**, covering AC1–AC4.

| File | Change |
|---|---|
| `apps/web/src/modules/settings/GeneralView.tsx:322` | Four Services cards, both diagnostic remedies, copyable project MCP command. |
| `apps/web/src/modules/settings/AgentsView.tsx:350` | A2A Members and MCP Readiness filter chips and sections after Fleet. |
| `apps/web/src/modules/settings/A2aMembers.tsx:134` | Member details, card inspection, request examples, receipts and independent loading. |
| `apps/web/src/modules/settings/McpReadiness.tsx:19` | Readiness rows and independent failure handling, including HTTP 404/503. |
| `apps/web/src/modules/integrations/A2aConfigDrawer.tsx:31` | Reuses extracted member component. |
| `apps/web/src/modules/integrations/McpTab.tsx:292` | Reuses extracted readiness component. |
| `apps/web/src/modules/integrations/useIntegrations.ts:146` | Reuses receipt loading. |
| `apps/web/tests/modules/settings/general-view.test.tsx:33` | Services regression tests. |
| `apps/web/tests/modules/settings/agents-view.test.ts:53` | Section isolation, filtering, receipts and card inspection tests. |
| `apps/web/tests/modules/integrations/useIntegrations.test.ts:229` | Unavailable receipt regression test. |
| `apps/web/tests/settings-tabs.heavy.test.ts:247` | Extended browser assertions. |
| `docs/design/board-settings-tabview.md:199` | Updated Settings design contract. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| R7 | MET | docs/design/board-settings-tabview.md:199 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/integrations/useIntegrations.test.ts tests/modules/settings/agents-view.test.ts tests/modules/settings/general-view.test.tsx tests/settings-tabs.heavy.test.ts (PASS) |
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

- 2026-12-23T07:19:19.779Z todo → wip (system)
- 2026-12-23T07:22:35.795Z wip → testing (system)
- 2026-12-23T07:22:37.320Z testing → done (system)

