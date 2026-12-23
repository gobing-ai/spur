---
schema_version: 1
name: Add the operation catalog and derive SpurOp and Board commands from it
status: done
template: feature-impl
created_at: 2026-12-23T00:26:23.391Z
updated_at: "2026-12-23T01:11:41.391Z"
feature_id: G85
priority: P2
tags:
  - operations
  - spur-op
estimate_hours: 5

done_forced: "false"
done_reason: unforced close
---

## 1684. Add the operation catalog and derive SpurOp and Board commands from it

### Background

Agent work is defined twice. The fleet uses `SPUR_OP_REGISTRY` (`packages/app/src/services/spur-op.ts:81`) and the Board queue uses `TASK_ACTION_COMMANDS` (`packages/app/src/services/task-service.ts:151`). They already differ: the Board renders `verify` and review with `--auto`, the fleet does not. The same `/sp:dev-*` text is also hard-coded in planning, readiness and handoff code. ADR-163 decides on one closed catalog.

Sizing (feature): E2 D1 L2 C1 R1 = 7, decompose by deliverable boundary.

**Refine corrections (2026-12-22)**

- Claim: removing map entries leaves the Board actions working. Reality: `isTaskActionName` (`task-service.ts:160`) accepts only keys of `TASK_ACTION_COMMANDS`, so `run`, `refine`, `verify` and `evaluate` would be refused. Resolution: Design names a separate closed list of action names.
- Claim: every registry reader can take the new list unchanged. Reality: `validateAcceptGlobs`, `acceptsRow` and the Agent Card iterate it, so `task.*` would advertise `task.transition` to the fleet. Resolution: `SPUR_OP_REGISTRY` keeps `agent-work` rows only.
- Claim: `brainstorm` is a task action. Reality: it is a feature action (`feature-service.ts:197`). Resolution: that map is untouched.
- Claim: `/sp:dev-review <wbs>` is the right text. Reality: the positional form is deprecated for one release (`plugins/sp/commands/dev-review.md:20`). Resolution: render `/sp:dev-review --tasks <wbs> --auto`.
- Claim: a new heavy test file runs by itself. Reality: it must be listed in `config/test-lanes.json`. Resolution: added to the Plan.
- Claim: every unlisted surface returns `op.surface-denied`. Reality: the A2A route already returns the pinned reason `OP_INTERNAL` (`modules/a2a/index.ts:486`). Resolution: that wire reason stays; see R6.

### Requirements

- [x] R1. `packages/app/src/services/operation-catalog.ts` holds one closed list with the fields in `docs/design/spur-op-dispatch.md` §6.1, covering the existing SpurOp rows and `task.transition`.
- [x] R2. `SPUR_OP_REGISTRY` is derived from the catalog; its rows, validators and stored `spur.op/v1` envelopes keep working.
- [x] R3. `task.verify` and `task.review` render with `--auto` for every caller, and `task.review` names its task with `--tasks`.
- [x] R4. The Board actions `run`, `refine`, `verify` and `evaluate` render from the catalog. The task actions `plan` and `decompose` and the feature actions `brainstorm` and `plan` are unchanged and stay uncatalogued.
- [x] R5. Planning preflight, task readiness and idea handoff code renders catalogued commands from the catalog. The web retry string stays, with a check that compares it to the catalog.
- [x] R6. A surface that a row does not list is refused with `op.surface-denied` before the handler runs. Unknown operations and invalid input keep `op.unregistered` and `op.invalid`, and write nothing. The A2A route keeps its existing wire reason `OP_INTERNAL` for the same refusal.

### Acceptance Criteria

- [x] AC1 — An operation is defined once and unknown operations are refused (req: R1)
- [x] AC2 — Every agent-work caller renders the same command (req: R4)
- [x] AC3 — A surface cannot call an operation it is not allowed to expose (req: R6)

### Q&A

- **Does the A2A refusal change to `op.surface-denied`?** No. `OP_INTERNAL` is a published wire reason with a test; the catalog code applies to the other surfaces.
- **Do operator-only flags join the catalog row?** No. Row flags are accepted over HTTP.
- **Does `task.review` keep the positional WBS?** No. The command deprecates it.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.1.

- Frozen names, exported from `operation-catalog.ts`: `OPERATION_CATALOG`, `OperationRow` (union on `kind`), `OperationSurface`, `findOperation(id)`, `renderOperationCommand(id, target)` and `checkOperationSurface(row, surface)`. The last returns a refusal or `null`; the starter or handler calls it before any write.
- `SPUR_OP_REGISTRY` is `OPERATION_CATALOG` filtered to `kind === 'agent-work'`. Direct rows never reach `accepts` globs, Agent Card skills or the inbox.
- Import direction: `spur-op.ts` imports the catalog, never the reverse.
- Move the rows; do not copy them. Keep `spur-op.ts` as the A2A wire form (envelope, parse, render, `accepts`, done evaluation), so its importers need no change.
- Derive `internal` from `surfaces`: a row without `a2a` is internal. `apps/server/src/modules/a2a/index.ts:479` keeps its refusal and `OP_INTERNAL` reason.
- `TASK_ACTION_COMMANDS` keeps only `plan` and `decompose`; `isTaskActionName` checks a closed `TASK_ACTION_NAMES` list of all six names instead of that map. `fulfillAction` (`task-service.ts:460`) maps `evaluate` to `task.review` and renders through the catalog; the REST contract and action names do not change.
- `task.transition` gets its row here (schema, effect, surfaces `cli`, `rest`, `mcp`). Its handler arrives in the transition task.
- Render from the catalog in `task-readiness.ts:62,67`, `workflow/idea-handoff.ts:580` (`feature.refine`; reuse `readyRefineAllCommand`) and `planning-preflight.ts:32-38,135`. The preflight hints append their operator-only flags (`--next`, `--mode implement`) after the rendered text; flag order changes at `:36` and `:135`, which is harmless because flags are not positional. Those flags are not added to the row, because row flags are accepted over HTTP.
- Two operator hints stay as they are: `/sp:dev-run --all --feature` (`idea-handoff.ts:581`) has no row, and `planning-readiness.ts:230` omits `--auto` for an attended run.
- Decision: the web bundle cannot import `packages/app` (ADR-021), so `run-recovery.ts` keeps its string and the check guards it. Its comment names `TASK_ACTION_COMMANDS.run`; point it at the catalog.
- Out of scope: a new row for any uncatalogued action, and any new route, verb or tool.
- Out of scope: human remediation text that mentions `/sp:dev-verify` (`task-record.ts`, `done-transition-guard.ts`, `update.ts:80`).
- Assumes: nothing from other tasks. Leaves: call context (1685), the `task.transition` handler (1686) and the cross-surface artifact (1687).

### Plan

1. List the failure modes in `apps/server/tests/operation-parity.heavy.test.ts` first and add failing cases: Board and fleet `verify` differ; an unknown operation or bad field writes a row; an unlisted surface reaches the handler; the web string drifts. Also cover: a `task.*` accept glob admitting `task.transition`, and a Board action refused after the map shrinks. Use a temporary project and database, the REST and A2A routes and a stub agent. Register the file with `bun scripts/spur-dev.ts test-lanes`.
2. Add the catalog, move the rows and derive `SPUR_OP_REGISTRY`.
3. Switch `fulfillAction` and the planning, readiness and handoff callers to the catalog; delete the overlapping map entries.
4. Update existing assertions that pin the old `verify` and `review` text, without weakening them. `task-service.test.ts:1819` iterates the map keys; make it iterate `TASK_ACTION_NAMES` so all six commands stay covered.
5. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/spur-op-dispatch.md` §6.1.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/operation-catalog.ts:133` | New closed catalog (`OPERATION_CATALOG`) with the six agent-work rows plus the direct `task.transition` row; exports `OperationRow`, `OperationSurface`, `findOperation`, `renderOperationCommand`, `checkOperationSurface`, `operationIsInternal`. |
| `packages/app/src/services/spur-op.ts:81` | `SPUR_OP_REGISTRY` is now the catalog's `agent-work` slice (mutation ← effect, `internal` ← no `a2a` surface); `OPERATION_ID_PATTERNS` replaces the local copy. |
| `packages/app/src/services/task-service.ts:152` | Closed `TASK_ACTION_NAMES` (all six actions) replaces the map as the name check; `TASK_ACTION_COMMANDS` keeps only `plan`/`decompose`. |
| `packages/app/src/services/task-service.ts:180` | `taskActionCommand` renders `run`/`refine`/`verify`/`evaluate` (→ `task.review`) from the catalog; `fulfillAction:504` refuses a row that does not list `rest` before enqueue. |
| `packages/app/src/services/task-readiness.ts:63` | `readyRefineCommand` / `readyRefineAllCommand` render from `task.refine` / `feature.refine` with the `depth=ready` flag. |
| `packages/app/src/services/planning-preflight.ts:33` | Recovery hints render catalog rows and append only operator flags (`--next`, `--mode implement`); the `wip` and `A3` hints thus reorder flags (`--auto --mode implement --next`). |
| `packages/app/src/workflow/idea-handoff.ts:580` | The `feature.refine` hint reuses `readyRefineAllCommand`; `/sp:dev-run --all --feature` stays uncatalogued. |
| `packages/app/src/index.ts:439` | Re-exports the catalog surface, the registry and `taskActionCommand`/`TASK_ACTION_NAMES`. |
| `apps/web/src/modules/observability/run-recovery.ts:233` | Comment points at the catalog row; the string itself stays (web cannot import `packages/app`, ADR-021) and the tests compare it with `task.run`. |
| `config/test-lanes.json` | `apps/server/tests/operation-parity.heavy.test.ts` registered in the heavy lane. |
| `docs/design/spur-op-dispatch.md` §6.1 | Landing status recorded. |

Tests: `packages/app/tests/services/operation-catalog.test.ts` (new) and `apps/server/tests/operation-parity.heavy.test.ts` (new); `spur-op-routes.test.ts` and `task-service.test.ts` expectations updated to the catalog rendering.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts (PASS) |
| R6 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/operation-parity.heavy.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/operation-parity.heavy.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/operation-catalog.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G85

### History

- 2026-12-23T01:10:20.387Z todo → wip (system)
- 2026-12-23T01:11:40.431Z wip → testing (system)
- 2026-12-23T01:11:41.388Z testing → done (system)

