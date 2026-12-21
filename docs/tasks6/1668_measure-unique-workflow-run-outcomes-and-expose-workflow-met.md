---
schema_version: 1
name: Measure unique workflow run outcomes and expose workflow metrics
status: todo
template: feature-impl
created_at: 2026-12-21T23:03:51.277Z
updated_at: "2026-12-21T23:04:53.585Z"
feature_id: J95
priority: P1
estimate_hours: 5

dependencies: ["1667"]
---

## 1668. Measure unique workflow run outcomes and expose workflow metrics

### Background

J95 R3, R4, R5, R7. Persisted RunDao query is packages/domain/src/dao/run-dao.ts:124. Adapter lifecycle events at packages/app/src/workflow/observability.ts:518,548 and duplicate projections noted in apps/server/src/context.ts:943 mean events cannot be counted as run volume.

### Requirements

- [ ] R1. Aggregate one persisted run id per start-time window by workflow name and real status, avoiding duplicate lifecycle events and resumed runs.
- [ ] R2. Show workflow result counts, current nonterminal states, measured terminal duration and bounded run details with Trace navigation.
- [ ] R3. Add Workflow Volume Over Time chart and dedicated Workflow tab within shared window.
- [ ] R4. Validate all three summary sections, tabs, range and unavailable/zero semantics together.

### Acceptance Criteria

- [ ] AC1 — Workflow volume counts unique runs and truthful outcomes (req: R1)
- [ ] AC2 — Summary contains three operational volume trends (req: R2)
- [ ] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [ ] AC4 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Read RunDao persisted `runs` via database-side count and status aggregation, normalized timestamps and dense bucket semantics shared with earlier operational metrics. Distinguish done/failed/cancelled and nonterminal states; preserve unknown. Use run id for Trace selection deep link and retain lifecycle events. See docs/design/operational-execution-observability.md.

### Plan

1. Write E2E assertions using persisted workflow runs, duplicate events, pause/resume and window boundaries.
2. Implement domain aggregation over durable run rows and extend typed operational read.
3. Add Workflow chart and dedicated tab with outcomes, latency and run Trace navigation.
4. Verify browser flow across the three new tabs and Histories link, and update owning UI/design contracts.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: J95

### History
