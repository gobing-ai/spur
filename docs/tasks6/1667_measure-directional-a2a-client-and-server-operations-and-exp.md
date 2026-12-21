---
schema_version: 1
name: Measure directional A2A client and server operations and expose A2A metrics
status: todo
template: feature-impl
created_at: 2026-12-21T23:03:51.277Z
updated_at: "2026-12-21T23:04:52.518Z"
feature_id: J95
priority: P1
estimate_hours: 7

dependencies: ["1666"]
---

## 1667. Measure directional A2A client and server operations and expose A2A metrics

### Background

J95 R2, R4, R5, R7. Inbound message intake records selected outcomes (apps/server/src/modules/a2a/index.ts:232). Native client request and stream paths are in packages/app/src/services/a2a-member-transport.ts:419; A2aMemberTransport constructs the default client at line 734. Existing intake aggregation is packages/domain/src/analytics/protocol-usage.ts:138.

### Requirements

- [ ] R1. Record one inbound completion for each supported listener operation, including refusals, with stable method, direction, elapsed time and safe outcome.
- [ ] R2. Record one logical outbound call on actual native client public methods and subscription establishment, across CLI and workflow/server composition roots. Internal auth refresh belongs to the same call; each polling GET counts separately.
- [ ] R3. Expose A2A volume by direction/method/outcome and peer when measured, with dedicated detail tab and Summary chart.
- [ ] R4. Preserve legacy intake/cancel analytics and mark earlier coverage explicitly; no sensitive payloads or raw endpoint URLs.

### Acceptance Criteria

- [ ] AC1 — A2A traffic is observed by direction and method (req: R1)
- [ ] AC2 — Summary contains three operational volume trends (req: R2)
- [ ] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [ ] AC4 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Add one cataloged a2a.request.completed event carrying only structural metadata per direction. Measure listener at supported route boundary, covering early authorization results, and native client operation outcomes after response validation; subscription measures establishment. Wire best-effort event sink through A2aMemberTransport production roots, ensuring CLI flush/persistence. Existing a2a.message.received and a2a.task.cancelled remain distinct, excluded from new counts. Extend the operational aggregation/contract and UI from MCP task. See docs/design/operational-execution-observability.md.

### Plan

1. Before code, extend existing A2A e2e and native client tests to cover inbound/outbound success/error, retry, polling, refused, subscribe, safe payload and telemetry failure.
2. Implement cataloged event and producer boundaries; audit all production transport constructors and event ledger persistence.
3. Extend normalized range query and additive typed response with A2A detail rows and dense directional buckets.
4. Add A2A chart and tab; label legacy partial coverage and errors.
5. Run real listener/client tests, focused UI tests and event tracking checks.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: J95

### History
