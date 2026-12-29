---
schema_version: 1
name: Dispatch foreground batch tasks only when prerequisites are done
status: done
template: feature-impl
created_at: 2026-12-28T22:16:57.653Z
updated_at: "2026-12-29T08:41:01.496Z"
feature_id: G811
priority: P2
tags:
  - fleet
  - batch
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Dispatch a task only after every prerequisite inside the batch has finished as `done`.
- [x] R2. Skip a task whose prerequisite failed or was skipped, and name that prerequisite.
- [x] R3. Fill each group with ready tasks in the given order, up to the writer cap.
- [x] R4. When no remaining task can become ready, skip the rest with their unmet prerequisite and end the batch.
- [x] R5. Keep halt, pause, abort and lost-fence outcomes unchanged.

### Acceptance Criteria

- [x] AC1 — a dependent never overlaps its prerequisite (req: R1)
- [x] AC2 — unmet prerequisites propagate through the batch (req: R2)
- [x] AC3 — independent tasks still use the writer cap (req: R3)
- [x] AC4 — a dependency cycle ends the batch without dispatching it (req: R4)
- [x] AC5 — a batch with a cap of one keeps its order and outcomes (req: R3; R5)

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

- [x] Write failing cases: dependent beside prerequisite at cap 2, chain after a failure, two-task cycle with an independent task.
- [x] Replace the slicing with the pending list.
- [x] Confirm the existing halt, pause, abort and fence cases still pass unchanged.
- [x] Update the batch contract paragraph.
- [ ] Run the focused suite, then `bun run spur-check`. (Focused suite `(cd packages/app && bun test tests/services/fleet-foreground-loop.test.ts)` passed 9/9; the full gate is the pipeline `gate` state's job.)

### Solution

Goal: dispatch a foreground batch task only after every in-batch prerequisite finished `done`, skipping unmet dependents with the prerequisite named, while still filling rounds up to the writer cap.
Non-goals: no new scheduler, no out-of-batch prerequisite checks, no change to the public CLI/HTTP/plugin surface, and halt/pause/abort/lost-fence outcomes stay as they were.
Addresses: AC1 (req: R1), AC2 (req: R2), AC3 (req: R3), AC4 (req: R4), AC5 (req: R3; R5).

| Site | Change |
| --- | --- |
| `packages/app/src/services/fleet-foreground-loop.ts:215-220` | `runForegroundBatch` doc states that only tasks with every in-batch prerequisite `done` dispatch, unmet dependents skip, rounds fill up to `maxWriters`, and no-ready rounds end the batch. |
| `packages/app/src/services/fleet-foreground-loop.ts:226-236` | Replaces the index slices with an ordered `pending` list, tracks `doneSet`/`failedSet`/`skippedSet`, and `batchDeps` filters prerequisites to the frozen batch so out-of-batch prerequisites stay ignored. |
| `packages/app/src/services/fleet-foreground-loop.ts:238-244` | Per-round abort and fence boundaries keep the `aborted`/`fence-lost` outcomes unchanged. |
| `packages/app/src/services/fleet-foreground-loop.ts:245-261` | Fixpoint propagation skips every task whose in-batch prerequisite failed or was skipped, naming that prerequisite (`dependency <wbs> failed|skipped`). |
| `packages/app/src/services/fleet-foreground-loop.ts:262-271` | Ready tasks are those whose in-batch prerequisites are all `done`; when none can become ready (e.g. a cycle) the remainder is skipped naming an unmet prerequisite and the batch ends `completed`. |
| `packages/app/src/services/fleet-foreground-loop.ts:272-288` | Dispatches the first `cap` ready tasks together via `Promise.all`, records each outcome's status set, and preserves the `halted`/`paused` returns. |
| `packages/app/tests/services/fleet-foreground-loop.test.ts:201-354` | New G811 1747 cases: AC1 dependent waits at cap 2; AC2 failed chain propagates skipped with named prerequisite; AC3 independent tasks fill cap 2 then next round; AC4 two-task cycle with independent task; AC5 cap 1 keeps order and outcomes. Existing halt/fence/abort/pause cases remain unchanged. |
| `plugins/sp/skills/spur-dev/references/execution-batch.md:44-54` | Foreground batch loop paragraph documents in-batch prerequisite readiness, skip propagation naming the prerequisite, cap-filled rounds, cycle end, ignored out-of-batch prerequisites, and unchanged cap-1/halt/pause/abort/fence behavior. |

Plan step 5: focused suite `(cd packages/app && bun test tests/services/fleet-foreground-loop.test.ts)` and workspace typechecks ran green; `bun run spur-check` was left to the pipeline `gate` state.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/fleet-foreground-loop.ts:236, packages/app/src/services/fleet-foreground-loop.ts:262, packages/app/src/services/fleet-foreground-loop.ts:272, packages/app/tests/services/fleet-foreground-loop.test.ts:202 |
| R2 | MET | packages/app/src/services/fleet-foreground-loop.ts:245, packages/app/src/services/fleet-foreground-loop.ts:253, packages/app/src/services/fleet-foreground-loop.ts:256, packages/app/tests/services/fleet-foreground-loop.test.ts:234 |
| R3 | MET | packages/app/src/services/fleet-foreground-loop.ts:262, packages/app/src/services/fleet-foreground-loop.ts:272, packages/app/tests/services/fleet-foreground-loop.test.ts:261, packages/app/tests/services/fleet-foreground-loop.test.ts:321 |
| R4 | MET | packages/app/src/services/fleet-foreground-loop.ts:263, packages/app/src/services/fleet-foreground-loop.ts:268, packages/app/src/services/fleet-foreground-loop.ts:270, packages/app/tests/services/fleet-foreground-loop.test.ts:295 |
| R5 | MET | packages/app/src/services/fleet-foreground-loop.ts:239, packages/app/src/services/fleet-foreground-loop.ts:242, packages/app/src/services/fleet-foreground-loop.ts:282, packages/app/src/services/fleet-foreground-loop.ts:286, packages/app/tests/services/fleet-foreground-loop.test.ts:49, packages/app/tests/services/fleet-foreground-loop.test.ts:166, packages/app/tests/services/fleet-foreground-loop.test.ts:190 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-foreground-loop.test.ts tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-foreground-loop.test.ts tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-foreground-loop.test.ts tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-foreground-loop.test.ts tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-foreground-loop.test.ts tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | design-conformance | — | packages/app/src/services/fleet-foreground-loop.ts:215, packages/app/src/services/fleet-foreground-loop.ts:262, plugins/sp/skills/spur-dev/references/execution-batch.md:44 |
| P4 | scope-creep | — |  |

### References

- Feature: G811

### History

- 2026-12-29T08:36:06.108Z todo → wip (system)
- 2026-12-29T08:41:00.520Z wip → testing (system)
- 2026-12-29T08:41:01.492Z testing → done (system)

