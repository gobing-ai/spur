---
schema_version: 1
name: Remove formatter-enforced prose from AGENTS.md
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:33.377Z
updated_at: "2026-12-10T01:38:16.484Z"
feature_id: I69

---

## 1562. Remove formatter-enforced prose from AGENTS.md

### Background

Captured from the creation title: "Remove formatter-enforced prose from AGENTS.md".

### Requirements

- [ ] R1. AGENTS.md stops restating biome.json formatter/linter settings (indent, width, quotes, semicolons, trailing commas, noExplicitAny) and points to biome.json; superskill magent evaluate reports zero enforceable_as findings. Covers AC1 — R1 AGENTS.md carries no formatter-enforced prose.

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

Intent — goal: AGENTS.md stops restating what biome.json enforces; non-goals: other AGENTS.md trimming; AC: AC1.

- `biome.json:50-52` — `style.useConsistentTypeDefinitions: error`, so "objects use interface" is now enforced, not prose.
- `biome.json:57-69` — override exempting three files whose `type` aliases must stay assignable to index-signature constraints (`WorkflowObservabilityEventMap`, `SelectedEvidenceRow`, event-bridge test maps).
- `AGENTS.md:148` — the two formatter/type lines replaced by one pointer to `biome.json`.
- ~20 source files converted from object `type` to `interface` by the Biome autofix.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

