---
schema_version: 1
name: Emit session-review lessons as superskill ingest proposals
status: backlog
template: feature-impl
created_at: 2026-12-09T23:57:36.079Z
updated_at: "2026-12-10T01:38:16.484Z"
feature_id: I69

---

## 1565. Emit session-review lessons as superskill ingest proposals

### Background

Captured from the creation title: "Emit session-review lessons as superskill ingest proposals".

### Requirements

- [ ] R1. when a session-review improvement edits a skill, agent, command or AGENTS.md, it writes a proposal JSON in superskill's --ingest schema under .spur/run and names the evolve command; enforceable lessons name a check instead of prose; nothing is applied. Covers AC4 — R4 Session lessons become superskill proposals.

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

Intent — goal: session-review lessons become staged Superskill edits or check candidates; non-goals: applying them; AC: AC4.

- `plugins/sp/skills/session-review/SKILL.md` (Process and environment improvements) — classify each lesson as enforceable (name the check) or capability wording (edit an existing file); write `.spur/run/session-review-<target>.proposal.json` in Superskill's ingest shape (`proposalDocumentSchema`, superskill `apps/cli/src/operations/evolve.ts:747`) and print the `evolve --ingest` command. Ingest only stages; `--accept` stays with the operator.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-10T01:38:16.484Z feature_id L → I69 (system)

