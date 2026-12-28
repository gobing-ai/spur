---
schema_version: 1
name: Run lane tasks with an unknown file footprint alone
status: todo
template: feature-impl
created_at: 2026-12-28T22:16:55.050Z
updated_at: "2026-12-28T22:16:55.072Z"
feature_id: G763
priority: P2
tags:
  - fleet
  - lanes
estimate_hours: 3

---

## 1746. Run lane tasks with an unknown file footprint alone

### Background

Lane admission compares declared files only. A task that declares none, or names only files that do not exist yet, looks independent of every other lane, so two writers can edit the same files. Lanes are off by default; this must hold before a trial with two writers.

Implements:
- R1 — a task with no declared files does not join in-flight lanes
- R2 — a task with no declared files can run alone
- R3 — declared non-overlapping tasks still run together
- R4 — tasks that will create the same file do not run together
- R5 — a task whose declared files are all missing runs alone
- R6 — single-writer mode is unchanged

Rubric: E3 D1 L2 C1 R1 = 8; one admission rule in one module.

### Requirements

- [ ] R1. Hold a task without a usable file declaration while any lane is in flight.
- [ ] R2. Hold every other task while a lane without a usable file declaration is in flight.
- [ ] R3. Compare all declared files for overlap, including files that do not exist yet; treat a task as undeclared when none of its declared files exists.
- [ ] R4. Use the existing `file-overlap` reason, with a detail that names the task whose declaration is missing.
- [ ] R5. Keep admission unchanged for declared non-overlapping tasks and for single-writer mode.

### Acceptance Criteria

- [ ] AC1 — a task with no declared files does not join in-flight lanes (req: R1; R4)
- [ ] AC2 — a task with no declared files can run alone (req: R1; R2)
- [ ] AC3 — declared non-overlapping tasks still run together (req: R5)
- [ ] AC4 — tasks that will create the same file do not run together (req: R3)
- [ ] AC5 — a task whose declared files are all missing runs alone (req: R1; R3; R4)
- [ ] AC6 — single-writer mode is unchanged (req: R5)

Focused checks: `(cd packages/app && bun test tests/services/fleet-lanes-e2e.test.ts tests/services/strategy-runtime.test.ts tests/services/fleet-integration-queue.test.ts)`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach: in `packages/app/src/services/strategy-runtime.ts`, admission treats an empty file list on either side as a clash. In `laneSnapshot`, one small helper returns all declared files when at least one exists in the base tree, otherwise an empty list; use it for candidates and for in-flight lanes.

Reason: an empty list then has one meaning, unknown footprint, and every path goes through the same check.

Rejected: a frontmatter `files` field, which is a schema change the rule does not need; and rejecting undeclared tasks, which could then never run in lane mode.

Invariants: with no lane in flight, any task can start; an unreadable task file counts as undeclared; the writer cap is checked first; no new hold reason. Cost: a task that only creates new files runs alone.

Contract to update: `docs/design/fleet-orchestration-lanes.md` section 4.2, the `file-overlap` row.

Integrated acceptance proof (AC1-AC5): `packages/app/tests/services/fleet-lanes-e2e.test.ts` with real lanes and two writers; expected evidence is the dispatched task ids and the hold details per tick. AC6 uses the single-writer case. No UI, so no browser proof applies.

### Plan

1. Write failing cases: undeclared candidate, undeclared in-flight lane, shared new file, only missing files, unreadable task file.
2. Add the helper and use it for candidates and in-flight lanes.
3. Apply the two-way rule at admission with the hold detail.
4. Update the section 4.2 row and the stale fallback comment.
5. Run the focused fleet suites, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G763

### History
