---
schema_version: 1
name: Route lessons and defect claims through evidence
status: todo
template: feature-impl
created_at: 2026-12-10T03:58:11.599Z
updated_at: "2026-12-10T04:05:00.450Z"
feature_id: I69

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 0.5
---

## 1563. Route lessons and defect claims through evidence

### Background

Feature I69: route improvement signals through evidence and the existing ledger instead of new channels. Consolidates former tasks 1565–1567. The work merged in eb4083643, with rework in bff9cb735 and b037bec76. What remains is to verify it and close.

**Refine corrections (2026-12-09)**

- Premises re-checked against the tree, with no drift:
  - `plugins/sp/skills/session-review/SKILL.md:179-190` (classification, sidecar path `.spur/run/session-review.proposals.json`, `/sp:dev-improvement-review` handoff);
  - `plugins/sp/skills/doubt-driven-development/SKILL.md:97` (Interrogate in RECONCILE §4);
  - `plugins/sp/skills/code-implementation/SKILL.md:212` (Intent first; body 19_753 bytes under the R44 20_050 budget).
- Dropped earlier, recorded here so it is not re-added:
  - The direct Superskill `evolve --ingest` writer: improvement-review already owns approval, owner validation and SIM dedupe.
  - The Arena paragraph in `parallel-execution`: measured-improvement already runs metric-judged candidates.
- Background was a placeholder capture, now replaced. AC, Design and Plan were blank and are now filled.

### Requirements

- [ ] R1. session-review classifies each lesson as enforceable (targetSurface rule or code) or capability wording (targetSurface skill, an edit to an existing file); on operator request it writes the report and a typed proposal sidecar in the history-anatomy shape and prints /sp:dev-improvement-review <report> --source session-review --sidecar <file>, applying nothing itself. Covers AC4 — R4 Session lessons enter the improvement-review ledger.
- [ ] R2. doubt-driven-development RECONCILE accepts a claimed code defect only with a failing test, repro or cited file:line, records a disproved claim as noise with the disproving command, and runs a check instead of another skeptic pass when a run can settle the question. Covers AC5 — R5 Defect claims need run evidence.
- [ ] R3. code-implementation opens the Solution with goal, non-goals and the AC addressed before any edit, and escalates work that maps to no AC; no new task section. Covers AC6 — R6 Implementation restates intent first.

### Acceptance Criteria

```gherkin
Feature: I69 task 1563

  Scenario: AC1 — Session lessons enter the improvement-review ledger (req: R1)
    Given a session-review report whose lessons the operator asks to act on
    When session-review finishes
    Then it writes the report and a typed sidecar in the history-anatomy shape, prints the /sp:dev-improvement-review command, and edits no other file

  Scenario: AC2 — Defect claims need run evidence (req: R2)
    Given a doubt-driven-development RECONCILE pass with a claimed code defect
    When the claim has no failing test, repro or cited file:line
    Then it is not accepted as a defect, and a claim disproved by a run is recorded as noise with the disproving command

  Scenario: AC3 — Implementation restates intent first (req: R3)
    Given code-implementation starting a task
    When it opens the Solution section
    Then the first lines state goal, non-goals and AC ids before any edit, and work mapping to no AC escalates
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

As built; all three are skill-text changes and touch no code or schema.

- **R1:** `session-review` stays report-only. The only write it may make is the report and sidecar the operator asked for, and the sidecar reuses `evolutionProposalInputSchema` (history-anatomy report contract). `improvement-review` owns everything downstream, so no second proposal channel exists.
- **R2:** The evidence rule lives in RECONCILE §4 of `doubt-driven-development`. "Run instead of another skeptic pass" keeps adversarial review from replacing a cheaper empirical check.
- **R3:** The Intent lines live in `code-implementation`, not the task template. A template section would be a schema change, and the Solution section already exists. The R44 body budget (20_050) bounds the skill size.

### Plan

1. Verify R1: read `session-review/SKILL.md` §Classify and Boundaries. Confirm the sidecar link resolves to the history-anatomy typed-sidecar anchor, and that `improvement-review` lists `session-review` as an accepted `--source`.
2. Verify R2: read `doubt-driven-development/SKILL.md` RECONCILE §4 for the evidence and noise wording.
3. Verify R3: read `code-implementation/SKILL.md:212`, and confirm `(cd plugins/sp && bun test tests/skill-structure.test.ts)` passes (R44 budget).
4. Close through `/sp:dev-verify 1563`, recording the evidence in Testing.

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

- Feature: `docs/features/I69_pstack-absorption-enforce-over-prose-harness.md` (scenarios R4–R6)
- Commits: eb4083643, bff9cb735, b037bec76, deebd9fc2 (consolidation)
- Downstream owner: `plugins/sp/skills/improvement-review/SKILL.md`

### History

- 2026-12-10T04:05:00.450Z backlog → todo (system)

