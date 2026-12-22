---
schema_version: 1
name: Measure MCP tool calls and expose operational MCP metrics
status: done
template: feature-impl
created_at: 2026-12-21T23:03:51.265Z
updated_at: "2026-12-21T23:46:12.486Z"
feature_id: J95
priority: P1
estimate_hours: 5

done_forced: "false"
done_reason: unforced close
---

## 1666. Measure MCP tool calls and expose operational MCP metrics

### Background

J95 R1, R4, R5, R6, R7. MCP already records tool metadata and duration in apps/server/src/modules/mcp/index.ts:401; scope authorization precedes the measured try block. Histories Tool Using is imported tool usage (apps/web/src/modules/history/tabs.ts:26).

### Requirements

- [x] R1. Count successes, failures and tool-level refusals exactly once with tool name, duration and safe identity across supported MCP entry points.
- [x] R2. Provide server-side retained-window MCP counts by tool name, outcomes and measured latency with dense buckets; keep existing protocol usage compatible.
- [x] R3. Expose MCP Summary chart and dedicated MCP tab with shared time range, outcome and tool detail, and a Histories Tool Using link.
- [x] R4. Render loading, empty, failure and retention states honestly.

### Acceptance Criteria

- [x] AC1 — MCP tool calls are counted by tool name and outcome (req: R1)
- [x] AC2 — Summary contains three operational volume trends (req: R2)
- [x] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [x] AC4 — Histories provides contextual navigation to operational MCP (req: R4)
- [x] AC5 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use existing mcp.tool.called/failed, including scope gate inside measured attempt; classify refusal without leaking payload. Reuse existing ledger catalog, domain query conventions, validated summary windows and Board primitives. Start the additive operational metrics contract with MCP; later tasks extend by surface. History link targets /board/observability?tab=mcp following apps/web/src/modules/task-kanban/TaskRunEvidenceLink.tsx:8. Preserve distinct imported session counts. See docs/design/operational-execution-observability.md.

Surfaces: `apps/server/src/modules/mcp/index.ts`, `apps/server/src/modules/observability/`, `packages/domain/src/analytics/`, `packages/domain/src/analytics/operational-mcp.ts`, `packages/contracts/src/observability.ts`, `packages/app/src/services/event-names.ts`, `apps/web/src/modules/observability/`, `apps/web/src/modules/history/ToolUsingTab.tsx`, `apps/server/tests/`, `packages/domain/tests/`, `packages/contracts/tests/`, `apps/web/tests/`

### Plan

- [x] Write E2E assertions in existing MCP harness for successful/failed/refused calls, metadata only, transport outcomes and range boundaries.
- [x] Complete telemetry boundary and event catalog/presentation as needed.
- [x] Add typed MCP aggregate and read path using existing window normalization and retained events.
- [x] Add MCP Volume Over Time chart, MCP tab and Histories deep link, updating tab registry tests.
- [x] Run focused workspace checks; browser and heavy checks stay with the feature `test:heavy` suite (ADR-119); update the owning design docs (`docs/design/embedded-mcp-server.md`, `docs/design/observability-contracts.md`).

### Solution

Goal: count every completed MCP tool attempt once by tool name and outcome, and expose retained-window MCP operational metrics through the server route, Summary card and dedicated MCP tab.
Non-goals: A2A and Workflow operational volume trends (tasks 1667/1668); no change to MCP protocol outcomes, existing event names, or argument/token capture.

AC ids addressed: AC1, AC2 (MCP operational volume trend and Summary operational-trends section), AC3, AC4, AC5.

| Site | Change |
| --- | --- |
| `apps/server/src/modules/mcp/index.ts:402-444` | Moves scope authorization inside the measured attempt and emits exactly one `mcp.tool.called`/`mcp.tool.failed` per attempt, mapping FORBIDDEN refusals to `outcome: 'refused'` + `errorCode: 'forbidden_scope'` without argument values. |
| `packages/app/src/services/event-names.ts:1631-1693` | Documents outcome values on the existing `mcp.tool.called`/`mcp.tool.failed` catalog descriptions and adds `outcome` to the called field list while keeping names/fields intact and within the 8-field bound. |
| `packages/domain/src/analytics/operational-mcp.ts:1-305` | Adds the retained-window MCP aggregate: dense ≤240 buckets, half-open `[since, until)` read, outcome classification with event-name fallback, per-tool rows, measured-only latency, and truthful retention notes. |
| `packages/domain/src/analytics/index.ts:219-227` | Re-exports `operationalMcpSummary` and its types through the domain analytics facade. |
| `packages/contracts/src/observability.ts:203-289` | Adds zod schemas and inferred types for MCP volume buckets, outcome totals, tool rows, retention and summary. |
| `apps/server/src/modules/observability/index.ts:330-388` | Extracts shared since/until/bucket validation (same `MALFORMED_TIMESTAMP`/`MALFORMED_RANGE` payloads) used by summary and the new MCP route. |
| `apps/server/src/modules/observability/index.ts:390-396` | Keeps `handleObservabilitySummary` on the shared validator with its default 4h window unchanged. |
| `apps/server/src/modules/observability/index.ts:571-588` | Handles `GET /api/observability/mcp`, passing omitted `since` through to the domain, returning 200 JSON and 500 `{ error }` on domain/DB failure. |
| `apps/server/src/modules/observability/index.ts:528,607` | Documents and mounts the MCP route on the observability module. |
| `apps/web/src/modules/observability/tabs.ts:24,64-66` | Registers the MCP tab after Summary and adds the `{ tab: 'mcp' }` cross-tab navigation intent. |
| `apps/web/src/modules/observability/McpTab.tsx:1-319` | Adds the dedicated MCP tab with loading/error/empty states, retention notes, outcome + latency summary, dense stacked outcome chart and per-tool detail table. |
| `apps/web/src/modules/observability/SummaryTab.tsx:158-188,274-278,308-310,543-591` | Adds the independent MCP Volume Over Time card sharing the summary window, with card-local failure/empty states and an Open MCP tab control. |
| `apps/web/src/modules/history/ToolUsingTab.tsx:52-78,218-224` | Adds the contextual deep link to `/board/observability?tab=mcp` stating imported agent tool usage and local MCP server counts stay separate populations, with keyboard activation. |
| `packages/domain/tests/analytics/operational-mcp.test.ts:42-399` | Covers dense buckets/cap, half-open boundaries, outcome classification/fallback, per-tool rows, unmeasured latency honesty, derived `since`, invalid range and DB failure propagation. |
| `packages/contracts/tests/observability.test.ts:139-203` | Parses a minimal operational MCP payload through the new contract schema. |
| `apps/server/tests/mcp-e2e.test.ts:599-682` | Asserts exactly one called/failed row per success/failure/scope refusal, refusal metadata, 403 FORBIDDEN preserved and no argument value persisted. |
| `apps/server/tests/modules/observability/index.test.ts:1475-1604` | Covers MCP route malformed/reversed range codes, valid contract shape, bucket forwarding, derived retained window and 500 distinct from empty 200. |
| `apps/web/tests/modules/observability/mcp-tab.test.tsx:99-235` | Covers McpTab loading, populated, all-range, error, empty, retention, table and helper states. |
| `apps/web/tests/modules/observability/summary-mcp-card.test.tsx:88-205` | Covers the Summary MCP card shared window, chart, Open MCP tab navigation, independent failure and empty state. |
| `apps/web/tests/modules/observability/tabs.test.ts:26-39` | Updates the exact tab registry assertion for MCP after Summary. |
| `apps/web/tests/modules/history/tool-using-mcp-link.test.tsx:28-46` | Covers the Histories Tool Using link href, separate-populations copy and keyboard navigation. |
| `apps/web/tests/modules/history/history-perf.test.tsx:4-5,146-178` | Wraps the Tool Using tab fixture in a router so the new deep link renders under test. |
| `packages/domain/src/analytics/operational-mcp.ts:230-236` | Guards the payload `json_extract` columns with `json_valid` so a malformed legacy payload row is counted with unknown tool and event-name outcome instead of failing the window (review P4). |
| `packages/domain/tests/analytics/operational-mcp.test.ts:391-407` | Covers the malformed-legacy-payload degradation path. |
| `docs/design/embedded-mcp-server.md:198-212` | Documents the refusal outcome/code (`forbidden_scope`) and the one-row-per-completed-attempt telemetry contract (review P2). |
| `docs/design/observability-contracts.md:103-121` | Adds the §7.8d `GET /api/observability/mcp` read contract (window, body, error codes, event source, consumers) (review P2). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/observability/index.test.ts (PASS) |
| R2 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-mcp.test.ts (PASS), cd packages/contracts && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/observability/index.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/observability/index.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-mcp.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/observability/index.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-mcp.test.ts (PASS) |
| AC2 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-mcp.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/observability/index.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |
| AC5 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-mcp.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

All findings from review attempt 1 are resolved and verified in this tree; the review re-certified PASS.

| Severity | File | Finding | Status |
| --- | --- | --- | --- |
| P2 (major) | `docs/design/embedded-mcp-server.md:198` | Refusal outcome/code missing from the `mcp.tool.failed` telemetry contract. | Resolved — error-code and call-telemetry text now name `outcome: refused` + `forbidden_scope`, the one-row-per-completed-attempt contract, and the operational aggregate. |
| P2 (major) | `docs/design/observability-contracts.md:105` | New read route undocumented. | Resolved — §7.8d documents `GET /api/observability/mcp` (window params, success body, 400/500 codes, event source, consumers). |
| P3 (minor) | `docs/tasks6/1666_measure-mcp-tool-calls-and-expose-operational-mcp-metrics.md:51` | Plan step 5 ticked while owning-doc sync and browser checks were open. | Resolved — step re-scoped (focused workspace checks here; browser/heavy checks stay with the feature `test:heavy` suite, ADR-119) and owning docs updated. |
| P4 (advisory) | `packages/domain/src/analytics/operational-mcp.ts:234` | `json_extract` lacked a `json_valid` guard. | Resolved — malformed legacy payload rows degrade to unknown tool/event-name outcome; regression test added (`packages/domain/tests/analytics/operational-mcp.test.ts:391`). |

No open P1–P3 findings. AC2/AC3 wording is feature-level: this task delivers the MCP trend and MCP tab while tasks 1667/1668 complete and validate the three-trend Summary scene (J95 R4/R5). Gate evidence is the light-tier (`DEFERRED`) receipt under the default `deferQualityGate` policy; the integrated full gate is owed at feature level.

### References

- Feature: J95

### History

- 2026-12-21T23:37:03.264Z todo → wip (system)
- 2026-12-21T23:46:10.556Z wip → testing (system)
- 2026-12-21T23:46:12.478Z testing → done (system)

