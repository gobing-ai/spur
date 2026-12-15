---
schema_version: 1
name: Retire eligible zero-caller hidden plumbing verbs after one release
status: backlog
template: feature-impl
created_at: 2026-12-15T04:48:20.000Z
updated_at: "2026-12-15T04:48:30.652Z"
feature_id: A371

---

## 1602. Retire eligible zero-caller hidden plumbing verbs after one release

### Background

Captured from the creation title: "Retire eligible zero-caller hidden plumbing verbs after one release".

### Requirements

- [ ] R1. After the required compatibility release and with per-verb C1-b caller evidence, remove only eligible zero-caller hidden verbs, their CLI help, and their reference inventory entries. Keep verbs with remaining callers callable.

### Acceptance Criteria

- [ ] AC1 — Only hidden verbs with eligible release and caller evidence are removed (req: R1)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen implementation approach, key tradeoffs, invariants, and impacted surfaces. -->

### Plan

Confirm that the compatibility release elapsed. Record caller proof for each candidate in config/workflows and plugins/sp. Apply only the eligible C1-b removals and verify the registration, help and reference inventory.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
