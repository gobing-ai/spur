---
schema_version: 1
name: Restate intent before implementing
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:37.660Z
updated_at: "2026-12-10T01:38:16.484Z"
feature_id: I69

---

## 1567. Restate intent before implementing

### Background

Captured from the creation title: "Restate intent before implementing".

### Requirements

- [ ] R1. code-implementation opens the Solution with a three-line Intent (goal, non-goals, AC addressed) written before code, and escalates when the work cannot be mapped to an AC; no new task section. Covers AC6 — R6 Implementation restates intent first.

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

Intent — goal: implementers restate intent before editing; non-goals: a new task template section; AC: AC6.

- `plugins/sp/skills/code-implementation/SKILL.md` (Behavior) — `## Solution` opens with goal / non-goals / AC ids; work mapping to no AC escalates. Kept in the skill rather than the task template to avoid a schema change; body stays under the R44 20_050 budget (19_753).

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

