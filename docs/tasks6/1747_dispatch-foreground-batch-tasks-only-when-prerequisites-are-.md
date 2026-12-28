---
schema_version: 1
name: Dispatch foreground batch tasks only when prerequisites are done
status: todo
template: feature-impl
created_at: 2026-12-28T22:16:57.653Z
updated_at: "2026-12-28T22:16:57.675Z"
feature_id: G811
priority: P2
tags:
  - fleet
  - batch
estimate_hours: 3

---

## 1747. Dispatch foreground batch tasks only when prerequisites are done

### Background

The foreground batch loop cuts the ordered list into groups by writer cap and only looks for failed dependencies. With a cap above 1 a task can start beside its prerequisite, and at any cap a task can run after its prerequisite was skipped.

Implements:
- R1 — a dependent never overlaps its prerequisite
- R2 — unmet prerequisites propagate through the batch
- R3 — independent tasks still use the writer cap
- R4 — a dependency cycle ends the batch without dispatching it
- R5 — a batch with a cap of one keeps its order and outcomes

Rubric: E3 D1 L1 C1 R1 = 7; one function and its contract.

### Requirements

- [ ] R1. Dispatch a task only after every prerequisite inside the batch has finished as `done`.
- [ ] R2. Skip a task whose prerequisite failed or was skipped, and name that prerequisite.
- [ ] R3. Fill each group with ready tasks in the given order, up to the writer cap.
- [ ] R4. When no remaining task can become ready, skip the rest with their unmet prerequisite and end the batch.
- [ ] R5. Keep halt, pause, abort and lost-fence outcomes unchanged.

### Acceptance Criteria

- [ ] AC1 — a dependent never overlaps its prerequisite (req: R1)
- [ ] AC2 — unmet prerequisites propagate through the batch (req: R2)
- [ ] AC3 — independent tasks still use the writer cap (req: R3)
- [ ] AC4 — a dependency cycle ends the batch without dispatching it (req: R4)
- [ ] AC5 — a batch with a cap of one keeps its order and outcomes (req: R3; R5)

Focused check: `(cd packages/app && bun test tests/services/fleet-foreground-loop.test.ts)`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach: in `packages/app/src/services/fleet-foreground-loop.ts`, replace the index slices with a pending list. Each round skips tasks with a failed or skipped prerequisite until nothing changes, picks the first ready tasks up to the cap, and dispatches them together. If none is ready, it skips the rest.

Reason: the function then keeps the order it already documents, without a new scheduler.

Rejected: retiring the function, because it is exported and documented; and reusing `scheduleBatch`, which needs file declarations and does not handle failures at run time.

Invariants: prerequisites outside the batch are ignored, as today; each task gets exactly one outcome; with a cap of 1 and satisfied dependencies, order and outcomes do not change. Rounds stay whole: a free slot waits for its round to finish.

Contract to update: `plugins/sp/skills/spur-dev/references/execution-batch.md`, the foreground batch loop paragraph.

Integrated acceptance proof (AC1-AC5): `packages/app/tests/services/fleet-foreground-loop.test.ts` with a dispatch stub that records start and finish order; expected evidence is that order and every outcome. No UI, so no browser proof applies.

### Plan

1. Write failing cases: dependent beside prerequisite at cap 2, chain after a failure, two-task cycle with an independent task.
2. Replace the slicing with the pending list.
3. Confirm the existing halt, pause, abort and fence cases still pass unchanged.
4. Update the batch contract paragraph.
5. Run the focused suite, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G811

### History
