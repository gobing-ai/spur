---
schema_version: 1
name: Measure MCP tool calls and expose operational MCP metrics
status: todo
template: feature-impl
created_at: 2026-12-21T23:03:51.265Z
updated_at: "2026-12-21T23:04:31.960Z"
feature_id: J95
priority: P1
estimate_hours: 5

---

## 1666. Measure MCP tool calls and expose operational MCP metrics

### Background

J95 R1, R4, R5, R6, R7. MCP already records tool metadata and duration in apps/server/src/modules/mcp/index.ts:401; scope authorization precedes the measured try block. Histories Tool Using is imported tool usage (apps/web/src/modules/history/tabs.ts:26).

### Requirements

- [ ] R1. Count successes, failures and tool-level refusals exactly once with tool name, duration and safe identity across supported MCP entry points.
- [ ] R2. Provide server-side retained-window MCP counts by tool name, outcomes and measured latency with dense buckets; keep existing protocol usage compatible.
- [ ] R3. Expose MCP Summary chart and dedicated MCP tab with shared time range, outcome and tool detail, and a Histories Tool Using link.
- [ ] R4. Render loading, empty, failure and retention states honestly.

### Acceptance Criteria

- [ ] AC1 — MCP tool calls are counted by tool name and outcome (req: R1)
- [ ] AC2 — Summary contains three operational volume trends (req: R2)
- [ ] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [ ] AC4 — Histories provides contextual navigation to operational MCP (req: R4)
- [ ] AC5 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use existing mcp.tool.called/failed, including scope gate inside measured attempt; classify refusal without leaking payload. Reuse existing ledger catalog, domain query conventions, validated summary windows and Board primitives. Start the additive operational metrics contract with MCP; later tasks extend by surface. History link targets /board/observability?tab=mcp following apps/web/src/modules/task-kanban/TaskRunEvidenceLink.tsx:8. Preserve distinct imported session counts. See docs/design/operational-execution-observability.md.

### Plan

1. Write E2E assertions in existing MCP harness for successful/failed/refused calls, metadata only, transport outcomes and range boundaries.
2. Complete telemetry boundary and event catalog/presentation as needed.
3. Add typed MCP aggregate and read path using existing window normalization and retained events.
4. Add MCP Volume Over Time chart, MCP tab and Histories deep link, updating tab registry tests.
5. Run focused workspace and browser checks; update event and UI owning design docs.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: J95

### History
