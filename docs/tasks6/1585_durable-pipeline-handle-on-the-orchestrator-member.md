---
schema_version: 1
name: Durable pipeline handle on the orchestrator member
status: cancelled
template: feature-impl
created_at: 2026-12-14T06:45:40.747Z
updated_at: "2026-12-14T06:58:58.042Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 5

dependencies: ["1580"]
---

## 1585. Durable pipeline handle on the orchestrator member

### Background

G84 readiness follow-up: MCP `sp_workflow_run` awaited the whole run and could lose the run id on disconnect.

**Refine corrections (2026-12-13)**

- Already fixed by task 1578 (done, commit 990231ec9 "launch background workflows over MCP"): `sp_workflow_run` accepts `background: true` and returns the run handle via `ctx.launchWorkflow` (apps/server/src/modules/mcp/tools-workflow.ts:129–137; apps/server/src/context.ts:779). The run is then observable through `workflow status`/`trace`. Wrapping it in an orchestrator A2A task adds no durability over the run id. No valid issue remains → cancelled.

### Requirements

- [ ] R1. Starting a pipeline on the orchestrator returns the A2A task id and workflow run id at acceptance.
- [ ] R2. The run is observable via A2A task get and `spur workflow trace` after the client disconnects.

### Acceptance Criteria

- [ ] AC1 — Starting a pipeline returns a durable handle before the run finishes

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: accept-then-run on the orchestrator member, reusing coordination_runs for the handle. Rejected: a new async job table. Detail: docs/design/spur-op-dispatch.md §4.6.

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:58:58.042Z backlog → cancelled (system)

