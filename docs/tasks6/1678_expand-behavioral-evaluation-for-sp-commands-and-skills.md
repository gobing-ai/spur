---
schema_version: 1
name: Expand behavioral evaluation for sp commands and skills
status: backlog
template: standard
created_at: 2026-12-22T08:12:07.104Z
updated_at: "2026-12-22T08:12:07.122Z"
feature_id: I34

---

## 1678. Expand behavioral evaluation for sp commands and skills

### Background

Captured from the creation title: "Expand behavioral evaluation for sp commands and skills".

### Requirements

Add bounded behavioral scenarios for stale evidence, unsupported CLI flags, missing project bindings, task conflicts, quota recovery, adversarial task text and review evidence. Use the existing eval and dogfood infrastructure. Acceptance criteria: scenarios declare expected discipline and evidence, failures are reproducible, and no scenario invents a green result.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inspect the current scenario corpus and evaluator contract. Add a representative scenario set with machine-checkable expected outcomes. Run the eval tests and record the scenario inventory.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
