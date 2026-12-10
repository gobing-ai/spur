---
schema_version: 1
name: Add arena and interrogate procedures
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:36.812Z
updated_at: "2026-12-10T03:16:56.277Z"
feature_id: I69

---

## 1566. Add arena and interrogate procedures

### Background

Captured from the creation title: "Add arena and interrogate procedures".

### Requirements

- [ ] R1. doubt-driven-development RECONCILE accepts a claimed code defect only with a failing test, repro or cited file:line, records a disproved claim as noise with the disproving command, and runs a check instead of another skeptic pass whenever a run can settle the question. Covers AC5 — R5 Defect claims need run evidence.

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

Intent — goal: claimed defects need run evidence; non-goals: expanding adversarial review, a parallel arena; AC: AC5.

- `plugins/sp/skills/doubt-driven-development/SKILL.md` (RECONCILE) — a claimed code defect survives only with a failing test, repro or cited `file:line`; a disproved one is noise with the disproving command; when a run can settle a question, run it instead of another skeptic pass.
- Re-evaluation 2026-12-09: removed the Arena paragraph from `plugins/sp/skills/parallel-execution/SKILL.md`. Metric-judged candidates already run in measured-improvement (frozen evaluator, negative control, bounded candidates under the test gate); the cross-vendor-judged design variant had no current consumer and multiplies cost.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

