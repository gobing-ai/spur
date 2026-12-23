---
schema_version: 1
name: Give every task.run start one operation identity and pass it to nested runs
status: done
template: feature-impl
created_at: 2026-12-23T00:26:23.395Z
updated_at: "2026-12-23T01:21:35.512Z"
feature_id: G85
priority: P2
tags:
  - operations
  - workflow
estimate_hours: 8

dependencies: ["1684"]
done_forced: "false"
done_reason: unforced close
---

## 1685. Give every task.run start one operation identity and pass it to nested runs

### Background

A fleet `task.run` is stored with its inbox message, but a run started from the CLI, a host session, REST or MCP has no operation identity. A nested pipeline run cannot be tied to the request that caused it, so one request can look like several. E722 needs this identity to show execution paths.

Sizing (feature): E2 D1 L2 C1 R1 = 7, decompose by deliverable boundary.

**Refine corrections (2026-12-22)**

- Claim: identity uses the same rule as `maybeLinkPipelineRun`. Reality: that runs after the engine returns and reads only `opts.vars.wbs`. Resolution: use the `claimedWbs` rule already in `WorkflowRunOps.run` (`:49`), before the engine is created.
- Claim: MCP passes its context through the environment. Reality: a foreground `sp_workflow_run` runs in the server process, and the tool ignores its `principal`. Resolution: foreground passes an explicit run option; only background uses the variable.
- Claim: the REST payload can simply gain a field. Reality: the shared parser in `serve.ts` returns listed fields only and drops the rest, and `agentService.run` takes only a command and flags. Resolution: Design names both edits.
- Claim: every start reports done through `evaluateSpurOpDone`. Reality: only `a2a-task-service.ts:1187` does; the other surfaces report no operation outcome. Resolution: R6 reworded.
- Claim: a supervised member cannot receive a new value. Reality: the member loop launches each turn through the executor and passes the claimed message ID per turn (`agent-loop-service.ts:234`). Resolution: set it per turn; the limit now covers only turns Spur does not launch.
- Missing: `SPUR_OPERATION` needs an entry in the environment registry. Resolution: added to Design.

### Requirements

- [x] R1. One call context type carries operation ID, operation, target, origin, caller, optional idempotency key and optional parent operation ID.
- [x] R2. A task-pipeline run with a `wbs` records its `task.run` context in run metadata when the row is created, for CLI, host-session and MCP starts, and the value never changes afterwards. A dry run records none.
- [x] R3. A REST task action carries its context in the job payload to the agent process. A2A and GTD use the inbox message ID as the operation ID.
- [x] R4. Child processes receive the context in `SPUR_OPERATION`. The same operation on the same target reuses the ID; any other operation records it as its parent. A malformed value is ignored with a warning.
- [x] R5. A repeated keyed `task.run` returns the original operation and starts nothing. CLI, REST and MCP gain no key.
- [x] R6. No surface labels an operation done from a job, turn or run status. Code that reports an operation as done calls `evaluateSpurOpDone`.
- [x] R7. Host-session runs are never sent through the inbox.

### Acceptance Criteria

- [x] AC1 — task.run has the same meaning from every existing entry point (req: R3)
- [x] AC2 — A host-session run carries an operation identity (req: R2)
- [x] AC3 — Nested calls do not create a second operation (req: R4)
- [x] AC4 — Repeating a keyed operation does not repeat its effect (req: R5)

### Q&A

- **Does a `--from-run` rerun keep the old ID?** No. It is a new request. An inherited context still applies.
- **What if one turn merges several messages?** It gets no context, because no single operation owns it.
- **Do CLI, REST or MCP gain an idempotency key?** No. That is a public-surface change.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.2 and §6.3.

- Resolve the context once in `WorkflowRunOps.run` (`packages/app/src/services/workflow-run-ops.ts`) before the engine is created, and only when the workflow is the task pipeline and `claimedWbs` (`:49`) is set. Precedence: explicit run option, then `SPUR_OPERATION`, then a new ID with origin `cli`.
- Stamp it with the definition identity (`workflow-run-recording.ts:270` → `RunDao.stampRunIdentity`, `packages/domain/src/dao/run-dao.ts:315`) as `$.operation`. That write is already conditional and immutable, so attach and resume keep the original. Pass the context through `createEngineService` into the recorder and add it to the same `json_set` statement. A `--from-run` rerun is a new run and resolves its context like any other start.
- Set `SPUR_OPERATION` at the seam that sets `SPUR_ROLE` and `SPUR_SPEC_ID` (`packages/app/src/services/agent-run-executor.ts:140`). Add a setter beside `setRoleEnv` and `setSpecIdEnv`; an empty value strips a stale one. For A2A and GTD turns the member loop builds the context from the one claimed row and its op; a turn that merges several messages gets none.
- The background MCP launcher (`apps/server/src/context.ts:806`) passes origin and caller to the child CLI through the same variable, so the run does not report origin `cli`. A foreground call passes the context as a run option. The server never treats its own inherited `SPUR_OPERATION` as a caller's.
- `TaskActionJob` gains an optional context; `parseTaskActionJob` (`apps/server/src/serve.ts`) accepts jobs queued without one, and the shared payload parser must list the field. The ID is minted at enqueue and passed to `agentService.run` as an internal flag. `plan`, `decompose` and feature actions carry none.
- Idempotency stays in the inbox `requestKey` (`a2a-task-service.ts:318`). Do not add a second mechanism.
- The context is lineage only. It never grants access.
- Known limit: a turn that Spur does not launch itself, such as one on a remote A2A peer, receives no variable. It keeps its message ID only.
- No migration: all values live in existing JSON columns.
- Frozen names: `OperationContext` and `resolveOperationContext({ op, target, origin, caller, inherited })` in `operation-context.ts`. Parse the variable with Zod; on failure warn and mint.
- Register `SPUR_OPERATION` as `internal` in `packages/config/src/env-registry.ts`, next to `SPUR_SPEC_ID`.
- Do not store the context in run `vars`: they are rendered into prompts and copied on rerun.
- Assumes from 1684: `OPERATION_CATALOG` and its IDs. Leaves: the event context (1686), the comparison artifact (1687) and all display (E722).

### Plan

1. List the failure modes and add failing cases to `apps/server/tests/operation-parity.heavy.test.ts`: a missing identity per entry point; a paused run without one; a nested run minting a second ID; a different nested operation without a parent; a malformed variable; a replayed key starting twice; a finished turn reported as done; an ambient server value adopted as the caller's; a foreground MCP run with origin `cli`; an old queued job rejected.
2. Add the context type and the resolve and inherit function beside the catalog.
3. Register the variable, stamp the context at run creation and set the child environment.
4. Carry it through the REST job, the MCP launcher and the A2A and GTD turn.
5. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/spur-op-dispatch.md` §6.2 and §6.3.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/operation-context.ts:19` | `OperationContext`, `OperationContextSchema`, `parseOperationContext` and `resolveOperationContext` (same op+target reuses the inherited id, any other op mints one and records `parentOperationId`, malformed inherited warns and mints). |
| `packages/config/src/env-registry.ts:372` | `SPUR_OPERATION` registered as an internal env var beside `SPUR_SPEC_ID`. |
| `packages/domain/src/dao/run-dao.ts:315` | `stampRunIdentity` writes `$.operation` (json) in the same conditional `json_set` as digest/version/source; immutable once stamped. |
| `packages/app/src/services/workflow-run-recording.ts`, `workflow-engine-factory.ts` | Identity carries the operation into the one identity statement at run creation. |
| `packages/app/src/services/workflow-run-ops.ts:96` | `WorkflowRunOps.run` resolves the context (explicit run option → `SPUR_OPERATION` → fresh `cli`) only for a task-pipeline run with a claimed `wbs`; dry runs record none. |
| `packages/app/src/services/agent-run-executor.ts:149` | `RolePropagatingProcessExecutor.setOperationEnv` stamps `SPUR_OPERATION` beside `SPUR_ROLE`/`SPUR_SPEC_ID`; the executor reads the `operation` internal flag or inherits the process value (`:495`). |
| `packages/app/src/services/task-service.ts:516` | `fulfillAction` mints one context at enqueue for catalogued agent-work actions (`origin: rest`, `caller: board`); `plan`/`decompose`/feature actions carry none. |
| `apps/server/src/serve.ts:753` | `parseEntityActionPayload` accepts an optional `context` (old jobs still accepted), refuses a malformed one, and passes it to `agentService.run` as the `operation` flag. |
| `apps/server/src/modules/mcp/tools-workflow.ts:140` | `sp_workflow_run` resolves the MCP context: foreground passes it as the run option, background hands it to the launcher. |
| `apps/server/src/context.ts:842` | Background launcher passes the context through `SPUR_OPERATION` and strips its own inherited value when absent (never adopts the server's env as a caller's). |
| `packages/app/src/services/agent-loop-service.ts:683` | The member loop builds the context from one claimed row and its stored SpurOp (operationId = inbox message id, origin gtd/a2a), passes it as the drain flag; a merged multi-message turn gets none. |
| `packages/app/src/workflow/workflow-service.ts` | `WorkflowRunOptions.operation` added. |
| `docs/design/spur-op-dispatch.md` §6.2/§6.3 | Landing status recorded. |

Tests: `packages/app/tests/services/operation-context.test.ts` (new) and the `1685 — …` blocks in `apps/server/tests/operation-parity.heavy.test.ts`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R2 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R3 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS) |
| R5 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS) |
| R6 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R7 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/spur-op.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| AC4 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-workflow.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS) |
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

- 2026-12-23T01:19:38.128Z todo → wip (system)
- 2026-12-23T01:21:34.610Z wip → testing (system)
- 2026-12-23T01:21:35.508Z testing → done (system)

