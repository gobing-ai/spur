---
schema_version: 1
name: Make task-pipeline precheck safe to rerun after a worker crash
status: cancelled
template: feature-impl
created_at: 2026-12-14T06:45:40.747Z
updated_at: "2026-12-14T06:58:58.983Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 4

---

## 1587. Make task-pipeline precheck safe to rerun after a worker crash

### Background

G84 readiness follow-up: a detached worker killed during precheck left a run that could not be retried.

**Refine corrections (2026-12-13)**

- Already fixed by task 1577 (done, commit 65e835ab5 "recover interrupted task prechecks"): `precheck` declares `resumeRerun: true` (config/workflows/task-pipeline.yaml:218) and every onEnter side effect is guarded — base sha captured once (`[ -f .spur/run/<wbs>-base.sha ] ||`), route log de-duplicated by run id, feature reactivation idempotent, doctor probe soft. The background recovery pilot resumed the same run with exactly one route-log entry (.spur/run/mcp-background-recovery-pilot.json). No valid issue remains → cancelled.

### Requirements

- [ ] R1. Inventory precheck side effects and declare an idempotent checkpoint.
- [ ] R2. Resuming a run killed during precheck reruns from the checkpoint and records each side effect once.

### Acceptance Criteria

- [ ] AC1 — A worker killed during precheck resumes the same run without duplicate side effects

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: declare idempotence on existing precheck steps; no FSM change. Detail: docs/design/spur-op-dispatch.md §4.6.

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

- 2026-12-14T06:58:58.983Z backlog → cancelled (system)

