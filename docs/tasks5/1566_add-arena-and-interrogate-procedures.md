---
schema_version: 1
name: Add arena and interrogate procedures
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:36.812Z
updated_at: "2026-12-10T00:19:48.384Z"
feature_id: L

---

## 1566. Add arena and interrogate procedures

### Background

Captured from the creation title: "Add arena and interrogate procedures".

### Requirements

- [ ] R1. parallel-execution documents a metric-judged arena (N isolated worktrees, gate plus metric judge, cross-vendor judge, port winners into one base) as opt-in with its cost. R2: doubt-driven-development adds interrogate: a finding survives only when a rerun or repro proves it. Covers AC5 — R5 Arena and interrogate are available but not default.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Do not leave placeholder AC here. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen implementation approach, key tradeoffs, invariants, and impacted surfaces. -->

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

Intent — goal: opt-in arena and evidence-gated interrogation; non-goals: making either a default; AC: AC5.

- `plugins/sp/skills/parallel-execution/SKILL.md` — Arena pattern: N isolated worktrees, gate + pre-fixed metric or cross-vendor judge, port improvements into the base by hand, cost noted.
- `plugins/sp/skills/doubt-driven-development/SKILL.md` (RECONCILE) — a claimed code defect survives only with a failing test, repro or cited `file:line`; a disproved one is noise with the disproving command.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
