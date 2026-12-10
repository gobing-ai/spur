---
schema_version: 1
name: Name the enforcement target of review findings
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:35.466Z
updated_at: "2026-12-10T01:38:16.484Z"
feature_id: I69

---

## 1564. Name the enforcement target of review findings

### Background

Captured from the creation title: "Name the enforcement target of review findings".

### Requirements

- [ ] R1. super-reviewer's findings table gains a trailing Enforce cell (rule|lint|type|test|prose) without breaking P1-P4 parsers. R2: wrap-up's learnings capture proposes a rule candidate for recurring mechanically-catchable classes (proposal only). Covers AC3 — R3 Review findings name their enforcement target.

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

Intent — goal: each review finding names the check that would have caught it; non-goals: parsing the cell or auto-authoring rules; AC: AC3.

- `plugins/sp/agents/super-reviewer.md` — trailing `Enforce` column (rule|lint|type|test|prose) in both findings tables and examples, plus the column contract. Existing parsers only scan for the priority cell, so a trailing column is compatible.
- `config/workflows/wrapup-pipeline.yaml:108-111` — doc-sync learnings add `Rule candidate (<rule|lint>): <class> — /sp:rule-add` bullets for recurring classes; proposal only.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

