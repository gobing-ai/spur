---
schema_version: 1
name: projects start --gateway through the supervisor path
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.932Z
updated_at: "2026-12-03T00:34:52.483Z"
feature_id: K46
priority: P3
tags:
  - cli
  - process
  - surface
  - k46

dependencies: ["1520"]
---

## 1522. projects start --gateway through the supervisor path

### Background

Implements: R6 — projects start --gateway starts the gateway only after consent C5-b

Blocked on consent C5-b (plan docs/plans/2026-12-02-capability-convergence-simplification.md, consent table). Adding a flag to a public verb needs an ADR-051 row in docs/design/harness-surface-governance.md §4. self serve --gateway stays the foreground primitive.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

### Requirements

- [ ] R1. Do not start until C5-b is recorded; record it as an ADR-051 row in harness-surface-governance.md §4.
- [ ] R2. spur projects start --gateway starts the gateway through the task-2 registration path and reports it in the supervisor listing.
- [ ] R3. spur self serve --gateway behaviour and output are unchanged.
- [ ] R4. spur-cli projects reference and help-docs parity updated for the new flag.

### Acceptance Criteria

- [ ] AC1 — projects start --gateway starts the gateway only after consent C5-b

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: a flag on the existing projects start verb. Rejected: moving self serve --gateway (foreground use breaks) and a new gateway noun. Invariant: LaunchAgent install path is untouched.

### Plan

1. Failure cases first: gateway already running, LaunchAgent installed (refuse with the daemon status), port busy.
2. Add the flag.
3. Update the reference and governance row.
4. (cd apps/cli && bun test tests/commands/projects.test.ts); (cd plugins/sp && bun test tests/help-docs-parity.test.ts).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
