---
schema_version: 1
name: Name the enforcement target of review findings
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:35.466Z
updated_at: "2026-12-10T03:16:55.326Z"
feature_id: I69

---

## 1564. Name the enforcement target of review findings

### Background

Captured from the creation title: "Name the enforcement target of review findings".

### Requirements

- [ ] R1. super-reviewer findings tables carry an Enforce cell (rule|lint|type|test|prose) naming the cheapest deterministic check that would have caught the finding. The persisted Review rows are the recurrence evidence that task 1568's rule-add consumes; no separate wrap-up counter. Covers AC3 — R3 Review findings name their enforcement target.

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

Intent — goal: each review finding names the check that would have caught it; non-goals: auto-writing rules, a wrap-time recurrence counter; AC: AC3.

- `plugins/sp/agents/super-reviewer.md` — trailing `Enforce` column (rule|lint|type|test|prose) in both findings tables, plus the Enforce paragraph.
- Re-evaluation 2026-12-09: removed the `Rule candidate` bullet from `config/workflows/wrapup-pipeline.yaml` doc-sync prompt. An LLM wrap step cannot count recurrence across tasks reliably; the persisted Review rows are the evidence, and 1568 makes rule-add cite them.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

