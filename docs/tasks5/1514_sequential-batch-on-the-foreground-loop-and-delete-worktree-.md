---
schema_version: 1
name: Sequential batch on the foreground loop and delete worktree batch prose
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.792Z
updated_at: "2026-12-03T00:03:49.476Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

---

## 1514. Sequential batch on the foreground loop and delete worktree batch prose

### Background

Implements: R8 — Sequential batch runs use the foreground loop and the worktree prose is deleted

Sequential `dev-run --all` still has a separate path; plugins/sp/skills/spur-dev/references/execution-worktree.md and execution-worktree-landing.md describe git worktree/rebase/merge steps the integration queue now owns.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. schedule=sequential runs fleet-foreground-loop.ts with maxWriters=1.
- [ ] R2. Sequential wall time ≤ 1.05× the previous path on the fixture batch; parallel keeps its 0.6 ratio target.
- [ ] R3. Delete execution-worktree.md and execution-worktree-landing.md; no git worktree/rebase/merge instruction remains in plugins/sp/skills.

### Acceptance Criteria

- [ ] AC1 — Sequential batch runs use the foreground loop and the worktree prose is deleted

Task-local checks: timing receipt under docs/reports; `rg -n "git worktree|rebase|git merge" plugins/sp/skills` empty.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: one loop, writer count as the only knob. Rejected: keep a bespoke sequential driver. Invariant: absent maxWriters the single-writer path is unchanged (ADR-149).

### Plan

1. Time the fixture batch on the current path.
2. Route sequential through the foreground loop.
3. Delete prose and fix references.
4. Re-time both schedules.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)

