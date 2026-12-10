---
schema_version: 1
name: Promote recurring mistakes into rules and prune enforced AGENTS.md lines
status: backlog
template: feature-impl
created_at: 2026-12-10T03:58:12.192Z
updated_at: "2026-12-10T03:58:12.317Z"
feature_id: I69

---

## 1564. Promote recurring mistakes into rules and prune enforced AGENTS.md lines

### Background

Captured from the creation title: "Promote recurring mistakes into rules and prune enforced AGENTS.md lines".

### Requirements

- [ ] R1. The rule-add procedure (spur-cli rules/operations.md, Add) requires the FIRE fixture to reproduce a real incident and the rule to cite at least two occurrences of its mistake class: task Review rows whose Enforce cell names rule or lint, buglog entries or fix commits. With fewer than two cited occurrences the class stays a candidate and no rule is written. No schema change. Covers AC7 — R7 New rules are proven on recurring real mistakes.
- [ ] R2. Audit every AGENTS.md non-negotiable for its enforcer (spur rule, hook, test, CLI or MCP guard). Remove or shorten each line whose enforcer already makes the mistake impossible; keep only routing and irreducible judgment; add no enforcer table, since a hand-kept table drifts. Evidence: before/after byte count, superskill magent evaluate with no enforceable_as findings, spur-check green. Covers AC8 — R8 AGENTS.md keeps only unenforced judgment.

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
