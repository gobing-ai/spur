---
schema_version: 1
name: Move the MCP tool catalog and A2A sequence into Observability
status: done
template: feature-impl
created_at: 2026-12-23T06:42:54.778Z
updated_at: "2026-12-23T07:13:34.880Z"
feature_id: A89
priority: P2
tags:
  - web
  - observability
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
---

## 1698. Move the MCP tool catalog and A2A sequence into Observability

### Background

Observability › MCP and › A2A already show outcomes. The Integrations module shows the same tools and requests again, plus the catalog, the cooperation sequence and diagnostics. This task moves the unique parts into Observability.

Implements: R5, R6, R7, R8, R12 (Observability tabs). Design: `docs/design/integrations-module-retirement.md` §3.1, §3.2.

Rubric: E8 D1 L1 C1 R1 = 12 → separate task: one module, one review.

### Requirements

- [x] R1. Tool Detail lists every advertised tool joined by name with the operational summary: origin, read or write class, outcomes, latency, last call. Uncalled tools are listed even when the range has no calls.
- [x] R2. Each advertised tool's input schema opens from its row. Called tools missing from a loaded catalog are marked unadvertised.
- [x] R3. Exposure findings are visible with file, reason and remedy.
- [x] R4. A collapsed MCP Diagnostics section holds resource templates and reads, repeated failures, recent calls and calls by actor.
- [x] R5. Observability › A2A gains a Cooperation sequence section with the existing lifelines, filters and tooltips, and the no-inbound-member warning.
- [x] R6. A collapsed A2A Diagnostics section holds intake by member, auth refusals, A2A tasks with trace and inbox links, and recent events.
- [x] R7. Added sections follow the shell time range; an `a2a.since` filter still wins for the sequence.
- [x] R8. Each added section loads and fails on its own; the tab's existing data still renders.
- [x] R9. Update `docs/design/observability-contracts.md`.

### Acceptance Criteria

- [x] AC1 — Observability MCP lists the full tool catalog in one table (req: R1; R2)
- [x] AC2 — Observability MCP keeps the remaining MCP diagnostics (req: R3; R4; R7; R9)
- [x] AC3 — Observability A2A shows the cooperation sequence as its own section (req: R5; R7)
- [x] AC4 — Observability A2A keeps the A2A activity diagnostics (req: R6; R7)
- [x] AC5 — A failed read affects only its own section (req: R8)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** extend the two existing tabs. Move `A2aSequence` and its model from `modules/integrations/` to `modules/observability/`; move shared link, table-sort and format helpers to `apps/web/src/lib/`. The old module imports them from the new place until it is removed.

- `A2aSequence` takes `since?: string` instead of `window?: UsageWindow`. The old tab passes `sinceForWindow(window)`. Memoize the value per range selection, so a render does not refetch.
- The tool table is the union of catalog and summary rows. When the catalog read fails, show called tools with no unadvertised marks.
- Collapsed sections are native `<details>`; their reads start on first open.

**Rejected:** a second catalog table beside Tool Detail (repeats every tool name); keeping `useIntegrations` as one shared loader (one failure would blank unrelated sections).

**Invariants:** no contract change; semantic tokens and the module kit only (`DESIGN.md`).

### Plan

1. List failure cases, then write failing component tests for the merged table (uncalled, called, unadvertised, catalog failed, zero calls in range).
2. Move the helpers and the sequence with their tests; keep the old module working.
3. Build the merged Tool Detail and exposure findings.
4. Add the sequence section and the no-inbound warning.
5. Add both Diagnostics sections with their own reads.
6. Update `docs/design/observability-contracts.md`.
7. Exercise both tabs in a real browser at desktop and phone width in both themes. The repeatable proof is owned by the removal task.
8. Run `bun run spur-check` and `(cd apps/web && bun test tests/a2a-sequence.heavy.test.ts)`.

### Solution

Goal: consolidate MCP catalog and A2A activity into Observability.
Scope: AC1–AC5, R1–R9. Tasks 1699 and 1700 remain pending.

| File | Change |
|---|---|
| `apps/web/src/modules/observability/McpTab.tsx:124` | Merge advertised and called tools, expose schemas and exposure findings, preserve counts on catalog failure. |
| `apps/web/src/modules/observability/A2aTab.tsx:81` | Mount Cooperation sequence and Diagnostics alongside operational metrics. |
| `apps/web/src/modules/observability/ProtocolSections.tsx:29` | Independent reads, lazy disclosures, range handling and section-local diagnostics. |
| `apps/web/src/modules/observability/McpActivity.tsx:21` | Resource templates, reads, failure clusters, recent calls and actor counts. |
| `apps/web/src/modules/observability/A2aActivity.tsx:34` | Intake, refusals, task links and recent events. |
| `apps/web/src/modules/observability/A2aSequence.tsx:753` | Relocated sequence with stable `since` input. |
| `apps/web/src/modules/observability/a2a-sequence-model.ts:221` | Preserve explicit filter precedence. |
| `apps/web/src/lib/integration-helpers.ts:30` | Relocated shared protocol, formatting and link helpers. |
| `apps/web/src/lib/SortableTableHead.tsx:15` | Relocated sortable table component. |
| `apps/web/src/modules/integrations/A2aTab.tsx:9` and `apps/web/src/modules/integrations/A2aConfigDrawer.tsx:137` | Preserve legacy sequence and activity consumers. |
| `apps/web/src/modules/integrations/McpTab.tsx:86` | Reuse extracted MCP activity. |
| `apps/web/src/modules/integrations/IntegrationsModule.tsx:39`, `apps/web/src/modules/integrations/SummaryTab.tsx:75`, `apps/web/src/modules/integrations/useIntegrations.ts:195`, `apps/web/src/modules/settings/GeneralView.tsx:6`, `apps/web/src/modules/observability/OperationTree.tsx:2` | Update relocated helper imports. |
| `apps/web/tests/modules/observability/mcp-tab.test.tsx:100` | Catalog union, empty window, exposure, diagnostics and failure-isolation tests. |
| `apps/web/tests/modules/observability/a2a-tab.test.tsx:113` | Sequence bound, lazy diagnostics, receipt pagination and range-change tests. |
| `apps/web/tests/lib/integration-helpers.test.ts:11`, `apps/web/tests/modules/observability/a2a-sequence-model.test.ts:1`, `apps/web/tests/modules/integrations/a2a-sequence.test.tsx:13`, `apps/web/tests/modules/integrations/integrations-module.test.tsx:14`, `apps/web/tests/operation-trace.heavy.test.ts:11` | Update test imports for relocated components and models. |
| `docs/design/observability-contracts.md:123` | Document catalog, sequence and diagnostic read contracts. |



Moved corresponding helper/model tests to their new module locations; the heavy compact sequence proof now navigates directly to Observability A2A.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R7 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R8 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| R9 | MET | docs/design/observability-contracts.md:123 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
| AC5 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/a2a-sequence.heavy.test.ts tests/lib/integration-helpers.test.ts tests/modules/integrations/a2a-sequence.test.tsx tests/modules/integrations/integrations-module.test.tsx tests/modules/integrations/useIntegrations.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/operation-trace.heavy.test.ts (PASS) |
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

- 2026-12-23T07:11:56.094Z todo → wip (system)
- 2026-12-23T07:13:33.733Z wip → testing (system)
- 2026-12-23T07:13:34.875Z testing → done (system)

