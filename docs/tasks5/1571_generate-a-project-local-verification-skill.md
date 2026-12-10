---
schema_version: 1
name: Generate a project-local verification skill
status: cancelled
template: feature-impl
created_at: 2026-12-10T01:40:15.591Z
updated_at: "2026-12-10T03:16:26.864Z"
feature_id: I69

---

## 1571. Generate a project-local verification skill

### Background

Captured from the creation title: "Generate a project-local verification skill".

### Requirements

- [ ] R1. sp:code-verification gains a create mode that writes a project-local verification skill from the repo's real gate commands and critical flows, and proves it by running it against a deliberately broken variant (it must fail) and the clean tree (it must pass). It records the covered flows and the commit it was synced at; a maintain mode reports drift when covered paths change after that commit. No new public spur noun or verb. Covers AC10 — R10 Verification is a generated, proven project skill.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Do not leave placeholder AC here. -->

### Q&A

- Cancelled 2026-12-09 on independent re-evaluation. In spur the project-local verification surface already exists: spur-check, rule presets from spur-init, dogfood-testing and sp:code-verification. A generated per-project skill would be a second verification layer to keep in sync. pstack needs one because it has no harness; spur is the harness.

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

- 2026-12-10T03:16:26.864Z backlog → cancelled (system)

