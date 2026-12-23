---
schema_version: 1
name: Add the operation catalog and derive SpurOp and Board commands from it
status: todo
template: feature-impl
created_at: 2026-12-23T00:26:23.391Z
updated_at: "2026-12-23T00:38:15.150Z"
feature_id: G85
priority: P2
tags:
  - operations
  - spur-op
estimate_hours: 5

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

- [ ] R1. `packages/app/src/services/operation-catalog.ts` holds one closed list with the fields in `docs/design/spur-op-dispatch.md` §6.1, covering the existing SpurOp rows and `task.transition`.
- [ ] R2. `SPUR_OP_REGISTRY` is derived from the catalog; its rows, validators and stored `spur.op/v1` envelopes keep working.
- [ ] R3. `task.verify` and `task.review` render with `--auto` for every caller, and `task.review` names its task with `--tasks`.
- [ ] R4. The Board actions `run`, `refine`, `verify` and `evaluate` render from the catalog. The task actions `plan` and `decompose` and the feature actions `brainstorm` and `plan` are unchanged and stay uncatalogued.
- [ ] R5. Planning preflight, task readiness and idea handoff code renders catalogued commands from the catalog. The web retry string stays, with a check that compares it to the catalog.
- [ ] R6. A surface that a row does not list is refused with `op.surface-denied` before the handler runs. Unknown operations and invalid input keep `op.unregistered` and `op.invalid`, and write nothing. The A2A route keeps its existing wire reason `OP_INTERNAL` for the same refusal.

### Acceptance Criteria

- [ ] AC1 — An operation is defined once and unknown operations are refused (req: R1)
- [ ] AC2 — Every agent-work caller renders the same command (req: R4)
- [ ] AC3 — A surface cannot call an operation it is not allowed to expose (req: R6)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G85

### History
