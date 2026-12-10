---
schema_version: 1
name: Emit session-review lessons as superskill ingest proposals
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:36.079Z
updated_at: "2026-12-10T03:16:55.815Z"
feature_id: I69

---

## 1565. Emit session-review lessons as superskill ingest proposals

### Background

Captured from the creation title: "Emit session-review lessons as superskill ingest proposals".

### Requirements

- [ ] R1. session-review classifies each lesson as enforceable (targetSurface rule or code) or capability wording (targetSurface skill, an edit to an existing file). On operator request it writes the report and a typed proposal sidecar in the history-anatomy shape and prints /sp:dev-improvement-review <report> --source session-review --sidecar <file>; it applies nothing itself and opens no second proposal channel. Covers AC4 — R4 Session lessons enter the improvement-review ledger.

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

Intent — goal: session lessons enter the existing improvement-review ledger; non-goals: a second proposal channel, applying edits; AC: AC4.

- `plugins/sp/skills/session-review/SKILL.md` — lessons are classified as enforceable (`rule`/`code`) or capability wording (`skill`); on operator request the report and a typed sidecar in the history-anatomy shape are written, and `/sp:dev-improvement-review <report> --source session-review --sidecar <file>` is printed. Boundaries allow only that requested write.
- Re-evaluation 2026-12-09: the first version wrote a Superskill `evolve --ingest` file directly. That duplicated improvement-review, which already lists session reviews as a producer and owns approval sealing, Superskill owner validation, SIM deduplication and task creation, so it was replaced.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

