---
schema_version: 1
name: Key workflow agent.run coordination rows per step with the workflow run as parent
status: done
template: feature-impl
created_at: 2026-12-03T00:46:07.389Z
updated_at: "2026-12-04T08:12:36.630Z"
feature_id: E73
priority: P1
tags:
  - app
  - workflow
  - agent
  - coordination
  - e73

estimate_hours: 6
dependencies: ["1529"]
done_forced: "false"
done_reason: unforced close
---

## 1527. Key workflow agent.run coordination rows per step with the workflow run as parent

### Background

Implements: R1 — A recovered step failure no longer marks the workflow run errored; R2 — Two agent.run steps in one workflow run each keep their own row; R3 — Session, cost and breaker attribution still join on the workflow run id; R4 — Trace shows workflow steps as children and the outcome vocabulary is unchanged

Repro: .spur/memory/runs/8ede79ea-0b10-439e-84c8-71cf76d58226.md — doc-sync agent.run exits 3 (line 70), run finishes done (line 146), coordination_runs row 8ede79ea… is errored with the step's start/exit times. Root cause: packages/app/src/workflow/actions/agent-run.ts:1050 passes the workflow run id as run-id; packages/app/src/services/agent-run-executor.ts:480 uses it as the coordination row key (insertStart :523, collision swallowed :533, updateExit :1145). Local DB: 13 exited/failed + 1 errored/done mismatches among 105 workflow-linked rows.

Design: docs/design/workflow-execution-foundation.md §6 (E73, proposed); eval report .spur/run/e2f22976-4c8e-4ee2-9321-12e107a83e02-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- The root cause is confirmed.
  - `flags['run-id'] = context.runId` is at `packages/app/src/workflow/actions/agent-run.ts:1050`.
  - `coordinationRunId = runCorrelation.runId` is at `packages/app/src/services/agent-run-executor.ts:480`.
  - `insertStart` is at `:523`, and the collision is swallowed as "occupant persist failed" at `:534-539`.
  - `parentRunId` resolution (`:485-492`) takes a `parent-run-id` flag first. Setting that flag is how R2 sets the parent; no new plumbing is needed.
- The task missed three reader impacts:
  - Trace. `AgentTraceService.trace` (`agent-trace-service.ts:80-105`) already falls back to the `runs` table for a root with no coordination row (`node()`), so the workflow becomes the root and the steps become children without change. But `node()` reads `sessionIds`/`existingLog` by the node's own run id (`:123-124`). With R3 keeping those on the workflow id, step nodes show none and the workflow node carries them. That is acceptable, and is pinned in AC4 rather than left implicit.
  - Server trace route. `apps/server/src/modules/observability/index.ts:~544` rejects a non-UUID `runId` (400 `invalid-run-id`), so a step id `<uuid>:<state>` cannot be opened directly. R5 widens the check to `<uuid>(:<state>)?`.
  - Separator. Fleet request keys use `<runId>/<state>` (`agent-run-executor.ts:482`, `drainIntoPrompt`). Feature E73 freezes `:` for the row id, and fleet rows are out of scope (R4).
- Priority P1 is confirmed. The estimate was unset; it is set to 6h.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [x] R1. `agent.run` (`agent-run.ts:1035-1060`) passes its state id to the executor as a new `step` flag, and sets `parent-run-id` to `context.runId`.
- [x] R2. When `step` is present, the executor's coordination row id becomes `<workflowRunId>:<state>`, with `parent_run_id` = the workflow run id. `insertStart`, `updateExit` and the receipt use that row id.
- [x] R3. The correlation runId (run-session mapping, cost rows, breaker key, `AgentRunLog` file `.spur/memory/runs/<workflowRunId>.md`) stays the workflow run id.
- [x] R4. Direct `spur agent run` and fleet/a2a dispatch rows are unchanged, because neither passes `step`.
- [x] R5. Audit every reader that looks up `coordination_runs` by a workflow run id, and repoint any that assumed one row per workflow run. Known: `agent-trace-service.ts`, `apps/server/src/modules/observability/index.ts` (UUID guard), `fleet-dispatcher.ts`, `delivery-reconciler.ts`, `fleet-work-item.ts`, `a2a-member-transport.ts`. Record each verdict in Solution.
- [x] R6. No new status or outcome value, no schema change, and historical rows untouched.

### Acceptance Criteria

- [x] AC1 — A recovered step failure no longer marks the workflow run errored (req: R1, R2)
  Given a workflow whose `agent.run` step exits 3 and whose run then reaches done (fake runner), when the run finishes, then no `coordination_runs` row keyed by the workflow run id exists, and the `<runId>:<state>` row is errored with `parent_run_id` = the run id. Tests: `packages/app/tests/workflow/actions/agent-run.test.ts`, `packages/app/tests/services/agent-run-executor.test.ts`.
- [x] AC2 — Two agent.run steps in one workflow run each keep their own row (req: R2, R4)
  Given two `agent.run` states, the first exiting 0 and the second exiting 3, when the run finishes, then two rows exist (one exited, one errored), each with its own start and exit times, and no "occupant persist failed" warning is emitted. Direct and fleet runs still key by their own id. Tests: `packages/app/tests/services/agent-run-executor.test.ts`.
- [x] AC3 — Session, cost and breaker attribution still join on the workflow run id (req: R3)
  Given a step with a session directory, when it finishes, then the run-session mapping, cost rows and `AgentRunLog` path carry the workflow run id. Tests: `packages/app/tests/services/agent-run-executor.test.ts`, `packages/app/tests/workflow/actions/agent-run-completion.test.ts`.
- [x] AC4 — Trace shows workflow steps as children and the outcome vocabulary is unchanged (req: R5, R6)
  Given a finished run with two steps, when `trace(<workflowRunId>)` runs, then the root is a `workflow` node carrying the session ids and log, and both step rows are `agent` children. The server trace route accepts `<uuid>:<state>`, and every status is one already in use. Tests: `packages/app/tests/services/agent-trace-service.test.ts`, `apps/server/tests/modules/observability/index.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:41:55.176Z

- **Why `:` and not the fleet `/`?** Feature E73 freezes `<runId>:<state>`. Fleet request keys are a different column (`request_key`), and fleet rows don't change.
- **Where do session ids show in the trace?** On the workflow root, because the mapping keeps the workflow id (R3). Per-step session attribution is out of scope.

### Design

Chosen: a per-step row key with the workflow run as parent, through the existing `parent-run-id` flag path. This restores ADR-132 "every execution has a record".

Rejected:
- Overwriting the row with the workflow terminal state (mixes subjects).
- Upsert (hides the collision).
- Re-keying the correlation id (breaks the session/cost joins).

Invariants:
- The correlation id and run-log path are unchanged.
- The outcome vocabulary is unchanged.
- There is no migration.

### Plan

1. Step 0: confirm a clean tree and a booting CLI. Write the failing regression tests first: step exits 3 then done (the row is errored today); two `agent.run` states (the second insert collides today); session/cost rows keep the workflow id; trace lists both steps; the server route rejects a step id today.
2. Thread `step` and `parent-run-id` from `agent.run`; derive the row id in `agent-run-executor.ts` near `:480` (R1–R3).
3. Audit the readers; widen the observability UUID guard (R5).
4. Run `(cd packages/app && bun test tests/services/agent-run-executor.test.ts tests/workflow/actions/agent-run.test.ts tests/services/agent-trace-service.test.ts)` and `(cd apps/server && bun test tests/modules/observability.test.ts)`, then `bun run spur-check`.

### Solution

1. `packages/app/src/workflow/actions/agent-run.ts:1048-1056`: passed `flags.step = context.stateOrNodeId` and `flags['parent-run-id'] = context.runId` alongside `flags['run-id'] = context.runId` when `context.stateOrNodeId` is non-empty.
2. `packages/app/src/services/agent-run-executor.ts:480-481,499`: keyed `coordinationRunId` as `${runCorrelation.runId}:${step}` when `step` is non-empty (direct `spur agent run` and fleet/a2a dispatches do not pass `step` and remain unchanged), while keeping `AgentRunLog` (`:499`), `run_sessions`, cost rows, and breaker attribution on `runCorrelation.runId`.
3. `apps/server/src/modules/observability/index.ts:469`: widened `RUN_ID_UUID` to accept optional `:<state>` suffix (`(?::[A-Za-z0-9._-]+)?`) on `/api/observability/agent-trace/:runId`.
4. R5 reader audit verdicts:
   - `packages/app/src/services/agent-trace-service.ts:80-135`: safe — walks `parent_run_id` up to workflow root, falls back to `RunDao.findById`, lists children via `listByParentRunId`, and reads `sessionIds`/`logPath` on workflow root.
   - `apps/server/src/modules/observability/index.ts:469,544`: widened `RUN_ID_UUID` for `<uuid>:<state>`.
   - `packages/app/src/services/fleet-dispatcher.ts:12`: safe — reads `coordination_runs` by fleet child `runId`.
   - `packages/app/src/services/delivery-reconciler.ts`: safe — no `coordination_runs` lookup.
   - `packages/app/src/workflow/fleet-work-item.ts:251-262`: safe — keys drained fleet member rows by member's own `runId` with `parentRunId` from request key.
   - `packages/app/src/services/a2a-member-transport.ts:408,476`: safe — reads remote A2A child `runId`.
5. Added regression tests in `packages/app/tests/workflow/actions/agent-run.test.ts:3580-3591`, `packages/app/tests/services/agent-run-executor.test.ts:256-320`, `packages/app/tests/services/agent-trace-service.test.ts:357-409`, and `apps/server/tests/modules/observability/index.test.ts:1262-1280` (190/190 + 39/39 pass).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/actions/agent-run.ts:1052-1056` (`step` + `parent-run-id` flags) |
| R2 | MET | `packages/app/src/services/agent-run-executor.ts:480-481` (row id `<runId>:<step>`), `:512,521,528,1147` (receipt/insert/exit on row id); `packages/app/tests/services/agent-run-executor.test.ts:256-320` pass |
| R3 | MET | `packages/app/src/services/agent-run-executor.ts:417` (breaker on run-id), `:499` (AgentRunLog on correlation id); test asserts run_sessions + log on workflow id `packages/app/tests/services/agent-run-executor.test.ts:316-318` |
| R4 | MET | Row id falls back to correlation id when `step` absent (`packages/app/src/services/agent-run-executor.ts:481`) |
| R5 | MET | Reader audit in Solution §4; `apps/server/src/modules/observability/index.ts:469` widened guard; `apps/server/tests/modules/observability/index.test.ts` 39/39 pass |
| R6 | MET | Statuses asserted `exited`/`errored` (existing vocabulary); no migration in scope |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — A recovered step failure no longer marks the workflow run errored | MET | test | `packages/app/tests/services/agent-run-executor.test.ts:305-314` |
| R2 — Two agent.run steps in one workflow run each keep their own row | MET | test | `packages/app/tests/services/agent-run-executor.test.ts:302-314` (no occupant error, two rows) |
| R3 — Session, cost and breaker attribution still join on the workflow run id | MET | test | `packages/app/tests/services/agent-run-executor.test.ts:316-318`; `packages/app/src/services/agent-run-executor.ts:417,459` |
| R4 — Trace shows workflow steps as children and the outcome vocabulary is unchanged | MET | test | `packages/app/tests/services/agent-trace-service.test.ts:357-409`, `apps/server/tests/modules/observability/index.test.ts:1262-1280` pass |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature E73 (R1–R4); ADR-132; `docs/design/workflow-execution-foundation.md` §6.
- Repro: `.spur/memory/runs/8ede79ea-0b10-439e-84c8-71cf76d58226.md`.

### History

- 2026-12-03T22:59:38.206Z todo → wip (system)
- 2026-12-03T23:04:15.092Z wip → testing (system)
- 2026-12-03T23:04:16.942Z testing → done (system)

