---
schema_version: 1
name: Gate the always-on sp description budget
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:34.499Z
updated_at: "2026-12-10T01:38:16.484Z"
feature_id: I69

---

## 1563. Gate the always-on sp description budget

### Background

Captured from the creation title: "Gate the always-on sp description budget".

### Requirements

- [ ] R1. a repo-policy check measures plugins/sp model-invocable skill/agent/command description chars (excluding disable-model-invocation: true) and fails above a recorded ceiling; wired as a spur rule in the pre-check preset. Covers AC2 — R2 Always-on description budget is gated.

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

Intent — goal: cap the always-on description cost of the sp plugin; non-goals: trimming descriptions now; AC: AC2.

- `plugins/sp/tests/skill-structure.test.ts` — `frontmatterOf()` parses frontmatter with `Bun.YAML`; the old regex read block-scalar descriptions (`description: >`) as 1–2 chars, leaving 6 entries (super-*, expert-spur, measured-improvement, improvement-review) unbudgeted under R42.
- R42b — sums model-invocable skill, agent and command descriptions (excludes `disable-model-invocation: true`) and caps the total at 20_500 (measured 20_366; matches Superskill's install budget 20_369).

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

