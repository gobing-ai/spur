---
schema_version: 1
name: Route lessons and defect claims through evidence
status: backlog
template: feature-impl
created_at: 2026-12-10T03:58:11.599Z
updated_at: "2026-12-10T03:58:23.700Z"
feature_id: I69

---

## 1563. Route lessons and defect claims through evidence

### Background

Captured from the creation title: "Route lessons and defect claims through evidence".

### Requirements

- [ ] R1. session-review classifies each lesson as enforceable (targetSurface rule or code) or capability wording (targetSurface skill, an edit to an existing file); on operator request it writes the report and a typed proposal sidecar in the history-anatomy shape and prints /sp:dev-improvement-review <report> --source session-review --sidecar <file>, applying nothing itself. Covers AC4 — R4 Session lessons enter the improvement-review ledger.
- [ ] R2. doubt-driven-development RECONCILE accepts a claimed code defect only with a failing test, repro or cited file:line, records a disproved claim as noise with the disproving command, and runs a check instead of another skeptic pass when a run can settle the question. Covers AC5 — R5 Defect claims need run evidence.
- [ ] R3. code-implementation opens the Solution with goal, non-goals and the AC addressed before any edit, and escalates work that maps to no AC; no new task section. Covers AC6 — R6 Implementation restates intent first.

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

Consolidates former tasks 1565, 1566 and 1567 (2026-12-09). Merged in eb4083643; rework in bff9cb735 and b037bec76.

- R1 — `plugins/sp/skills/session-review/SKILL.md`: lesson classification, the operator-requested report and sidecar, and the `/sp:dev-improvement-review` handoff; Boundaries allow only that write. A first version wrote a Superskill `evolve --ingest` file; it was replaced because improvement-review already accepts session reviews and owns approval sealing, Superskill owner validation, SIM deduplication and task creation.
- R2 — `plugins/sp/skills/doubt-driven-development/SKILL.md` (RECONCILE): run evidence for claimed defects. A parallel Arena paragraph in `parallel-execution` was removed, since measured-improvement already runs metric-judged candidates under the test gate.
- R3 — `plugins/sp/skills/code-implementation/SKILL.md`: the Intent-first paragraph, kept in the skill rather than the task template to avoid a schema change (body under the R44 20_050 budget).

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
