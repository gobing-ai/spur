---
schema_version: 1
name: Run lane tasks with an unknown file footprint alone
status: done
template: feature-impl
created_at: 2026-12-28T22:16:55.050Z
updated_at: "2026-12-29T08:27:07.370Z"
feature_id: G763
priority: P2
tags:
  - fleet
  - lanes
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Hold a task without a usable file declaration while any lane is in flight.
- [x] R2. Hold every other task while a lane without a usable file declaration is in flight.
- [x] R3. Compare all declared files for overlap, including files that do not exist yet; treat a task as undeclared when none of its declared files exists.
- [x] R4. Use the existing `file-overlap` reason, with a detail that names the task whose declaration is missing.
- [x] R5. Keep admission unchanged for declared non-overlapping tasks and for single-writer mode.

### Acceptance Criteria

- [x] AC1 — a task with no declared files does not join in-flight lanes (req: R1; R4)
- [x] AC2 — a task with no declared files can run alone (req: R1; R2)
- [x] AC3 — declared non-overlapping tasks still run together (req: R5)
- [x] AC4 — tasks that will create the same file do not run together (req: R3)
- [x] AC5 — a task whose declared files are all missing runs alone (req: R1; R3; R4)
- [x] AC6 — single-writer mode is unchanged (req: R5)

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

- [x] Write failing cases: undeclared candidate, undeclared in-flight lane, shared new file, only missing files, unreadable task file.
- [x] Add the helper and use it for candidates and in-flight lanes.
- [x] Apply the two-way rule at admission with the hold detail.
- [x] Update the section 4.2 row and the stale fallback comment.
- [ ] Run the focused fleet suites, then `bun run spur-check`. (Focused suites passed: `fleet-lanes-e2e.test.ts`, `strategy-runtime.test.ts`, `fleet-integration-queue.test.ts` — 90 pass; the full gate is the pipeline `gate` state's job.)

### Solution

Goal: lane admission holds a task without a usable file declaration alone, and holds every other task while such a lane is in flight, reusing the `file-overlap` reason.
Non-goals: no new hold reason, no frontmatter `files` field, no change to single-writer mode, and no public CLI/HTTP/plugin surface.
Addresses: AC1 (req: R1; R4), AC2 (req: R1; R2), AC3 (req: R5), AC4 (req: R3), AC5 (req: R1; R3; R4), AC6 (req: R5).

| Site | Change |
| --- | --- |
| `packages/app/src/services/strategy-runtime.ts:131-136` | `file-overlap` reason doc records the unknown-footprint detail form alongside `<wbs> <path>`. |
| `packages/app/src/services/strategy-runtime.ts:203` | `StrategyContext.lanes` doc states an empty file list means an unknown footprint. |
| `packages/app/src/services/strategy-runtime.ts:366-380` | Lane admission (after the `writer-cap` check) treats an empty file list on either side as a clash, reuses `file-overlap`, and names the shared path or the wbs whose declaration is missing (`<wbs> has no usable file declaration`). |
| `packages/app/src/services/strategy-runtime.ts:1205-1234` | `laneSnapshot`'s one `footprint` helper returns all declared paths when at least one exists in the base tree, otherwise an empty list; candidates use it and the unreadable-task-file comment now says unknown footprint instead of the stale writer-cap fallback. |
| `packages/app/src/services/strategy-runtime.ts:1251-1259` | Non-candidate in-flight lanes resolve their footprint through the same helper, so unreadable means unknown there too. |
| `docs/design/fleet-orchestration-lanes.md:91` | Section 4.2 `file-overlap` row carries the shared path or the wbs whose declaration is missing (unknown footprint). |
| `packages/app/tests/services/strategy-runtime.test.ts:668-770` | Pure `gtdStrategy.select` cases: undeclared candidate held, declared candidate held by an undeclared lane, undeclared runs alone, shared new-file overlap, writer-cap precedence, single-writer `dispatch-in-flight` unchanged. |
| `packages/app/tests/services/fleet-lanes-e2e.test.ts:497-569` | Real-lane E2E AC1-AC5 with two writers: undeclared cannot join then runs alone, declared non-overlapping run together, shared missing file overlaps, all-missing files runs alone, unreadable task file is unknown footprint. |

Plan step 5: focused suites ran green; `bun run spur-check` was left to the pipeline `gate` state.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/strategy-runtime.ts:369, packages/app/tests/services/strategy-runtime.test.ts:683, packages/app/tests/services/fleet-lanes-e2e.test.ts:498 |
| R2 | MET | packages/app/src/services/strategy-runtime.ts:369, packages/app/tests/services/strategy-runtime.test.ts:697, packages/app/tests/services/fleet-lanes-e2e.test.ts:537 |
| R3 | MET | packages/app/src/services/strategy-runtime.ts:1219, packages/app/tests/services/strategy-runtime.test.ts:723, packages/app/tests/services/fleet-lanes-e2e.test.ts:522 |
| R4 | MET | packages/app/src/services/strategy-runtime.ts:377, docs/design/fleet-orchestration-lanes.md:91, packages/app/tests/services/fleet-lanes-e2e.test.ts:502 |
| R5 | MET | packages/app/src/services/strategy-runtime.ts:380, packages/app/tests/services/fleet-lanes-e2e.test.ts:514, packages/app/tests/services/strategy-runtime.test.ts:750 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| AC6 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/fleet-lanes-e2e.test.ts tests/services/quality-gate-affected-scope.test.ts tests/services/strategy-runtime-feature-production.test.ts tests/services/strategy-runtime.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/wrapup-pipeline-e2e.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G763

### History

- 2026-12-29T08:22:21.113Z todo → wip (system)
- 2026-12-29T08:27:06.446Z wip → testing (system)
- 2026-12-29T08:27:07.366Z testing → done (system)

