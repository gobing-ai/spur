---
schema_version: 1
name: Key workflow agent.run coordination rows per step with the workflow run as parent
status: todo
template: feature-impl
created_at: 2026-12-03T00:46:07.389Z
updated_at: "2026-12-03T00:46:07.498Z"
feature_id: E73
priority: P1
tags:
  - app
  - workflow
  - agent
  - coordination
  - e73

---

## 1527. Key workflow agent.run coordination rows per step with the workflow run as parent

### Background

Implements: R1 — A recovered step failure no longer marks the workflow run errored; R2 — Two agent.run steps in one workflow run each keep their own row; R3 — Session, cost and breaker attribution still join on the workflow run id; R4 — Trace shows workflow steps as children and the outcome vocabulary is unchanged

Repro: .spur/memory/runs/8ede79ea-0b10-439e-84c8-71cf76d58226.md — doc-sync agent.run exits 3 (line 70), run finishes done (line 146), coordination_runs row 8ede79ea… is errored with the step's start/exit times. Root cause: packages/app/src/workflow/actions/agent-run.ts:1050 passes the workflow run id as run-id; packages/app/src/services/agent-run-executor.ts:480 uses it as the coordination row key (insertStart :523, collision swallowed :533, updateExit :1145). Local DB: 13 exited/failed + 1 errored/done mismatches among 105 workflow-linked rows.

Design: docs/design/workflow-execution-foundation.md §6 (E73, proposed); eval report .spur/run/e2f22976-4c8e-4ee2-9321-12e107a83e02-idea-eval-report.md.

### Requirements

- [ ] R1. agent.run passes its state id to the executor (existing flag set at agent-run.ts:1035-1060).
- [ ] R2. For a workflow-dispatched run the executor writes coordination_runs.run_id = <workflowRunId>:<state> and parent_run_id = workflow run id; insertStart, updateExit and the receipt use that row id.
- [ ] R3. The correlation runId (session mapping, cost rows, breaker key, AgentRunLog file) stays the workflow run id.
- [ ] R4. Direct spur agent run and fleet/a2a dispatch rows are unchanged.
- [ ] R5. Audit readers that look up coordination_runs by a workflow run id (agent-trace-service, fleet-dispatcher, delivery-reconciler, integrations-service, fleet-work-item) and repoint any that assumed one row per workflow run.
- [ ] R6. No new status or outcome value; no schema change; historical rows untouched.

### Acceptance Criteria

- [ ] AC1 — A recovered step failure no longer marks the workflow run errored
- [ ] AC2 — Two agent.run steps in one workflow run each keep their own row
- [ ] AC3 — Session, cost and breaker attribution still join on the workflow run id
- [ ] AC4 — Trace shows workflow steps as children and the outcome vocabulary is unchanged

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: per-step row key with the workflow run as parent (restores ADR-132 every-execution-has-a-record). Rejected: overwrite with workflow terminal state (mixes subjects) and upsert (hides the collision). Invariant: correlation id and run-log path unchanged.

### Plan

1. Failure cases first, as the regression test before the fix: workflow with agent.run exiting 3 then reaching done (row errored today); two agent.run states (second insert collides today); session/cost rows must keep the workflow id; trace must list both steps.
2. Thread the state id; derive the row id in agent-run-executor.ts near :480.
3. Audit and repoint readers.
4. (cd packages/app && bun test tests/services/agent-run-executor tests/workflow/actions/agent-run tests/services/agent-trace-service); bun run spur-check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
