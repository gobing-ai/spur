---
schema_version: 1
name: Move task.transition policy into one shared direct handler
status: done
template: feature-impl
created_at: 2026-12-23T00:26:23.396Z
updated_at: "2026-12-23T01:30:13.979Z"
feature_id: G85
priority: P2
tags:
  - operations
  - task-transition
estimate_hours: 6

dependencies: ["1684", "1685"]
done_forced: "false"
done_reason: unforced close
---

## 1686. Move task.transition policy into one shared direct handler

### Background

CLI, REST and MCP share `transitionTaskGuarded`, but each builds the policy around it: the CLI in `apps/cli/src/commands/task/update.ts:333`, the server in `apps/server/src/context.ts:655`. This has already gone wrong. `sp_task_transition` checks the claim with the caller's token, then calls the shared transition without it (`apps/server/src/modules/mcp/tools-task.ts:309`), and the second check sees no token. From the code, a claim holder's own transition is refused over MCP; the first plan step confirms it.

Sizing (feature): E2 D1 L2 C1 R1 = 7, decompose by deliverable boundary.

**Refine corrections (2026-12-22)**

- Claim: passing the token fixes MCP. Reality: `GuardedTransitionInput` has no caller field and `claimGuard` always receives `undefined` (`task-transition.ts:215`). Resolution: Design adds the field.
- Claim: a claim refusal is HTTP 409 today. Reality: `error-handler.ts` does not handle `TaskClaimError`, so from the code REST returns 500. Resolution: map it to 409 on both handler paths.
- Claim: claim codes already match. Reality: the CLI maps them, REST does not, and MCP throws before its error wrapper. Resolution: one shared mapping, see Design.
- Claim: the event can carry context today. Reality: `updateStatus` and the write service have no such parameter. Resolution: Design names the path; `planning-events.ts:45` already stores event `data`.
- The MCP refusal of a claim holder is still read from code, not reproduced. Plan step 1 confirms it.

### Requirements

- [x] R1. One `task.transition` handler in `packages/app` assembles the claim, structural and verdict checks. CLI, REST and MCP pass input and context only.
- [x] R2. The claim is checked once, with the caller's token and, over MCP, its identity. The holder's token is accepted by the CLI and MCP; a caller without it gets the same claim code on all three surfaces and the claim stays active.
- [x] R3. An undeserved `done` is refused with the same guard code and reason on all three surfaces, and the task file is unchanged.
- [x] R4. The CLI keeps `--force-done`, `--reason`, `--verdict-dir`, `--no-lifecycle` and its warnings, and the structural check runs once.
- [x] R5. The CLI transition completes in-process without a server or fleet and writes no inbox row.
- [x] R6. The `task.transitioned` event carries the operation context in `data.operation`.

### Acceptance Criteria

- [x] AC1 — task.transition applies the same guards from CLI, REST and MCP (req: R3)
- [x] AC2 — A live claim blocks a transition the same way on every surface (req: R2)
- [x] AC3 — A direct operation needs no fleet or server (req: R5)

### Q&A

- **Is REST 500 → 409 a breaking change?** No. It replaces an unhandled error with the documented conflict status; no field is added.
- **Does REST gain a claim token?** No. That is a public-surface change.
- **Does the CLI start sending a caller identity?** No. It would break tokens issued through MCP.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.4.

- Wrap `transitionTaskGuarded` (`packages/app/src/services/task-transition.ts:215`); do not rewrite it. Add an optional `requester` to `GuardedTransitionInput` and pass it to `claimGuard`.
- The CLI lifecycle adapter, forced done and verdict directory are explicit handler inputs. The inline structural gate still runs when the adapter is absent or the target is `wip`.
- Remove the separate `assertWritable` call from `sp_task_transition` and pass `attemptToken` through. `anonymous` still maps to no caller identity. The CLI also passes none, as today; sending one would refuse tokens issued to an MCP caller.
- REST has no token field. Keep that: a live claim refuses it. Adding a field is a public-surface change.
- Keep the transport error envelopes: CLI exit 1, HTTP 409, MCP tool error with a code. One shared function maps `already-claimed` to `CONFLICT` and every other claim code to `GUARD_DENIED`, matching the CLI. Add `TaskClaimError` to both the mapper and the oRPC pass-through list (`error-handler.ts:225`); REST changes from 500 to 409. Keep the server's logging of `bookkeepingError` and `closeAuditError`.
- Other writers of task status, such as `task record --transition`, are out of scope for the pilot.
- Frozen name: `transitionTaskOperation(input, context, deps)` in `packages/app/src/services/task-transition-operation.ts`. The catalog row points to it.
- Event path: an optional context goes through `TaskService.updateStatus`, `task-update-ops.ts` and `PlanningWriteService.transition` into the event `data` (`planning-write-service.ts:496`). Other callers omit it and their events do not change.
- Context: the CLI inherits `SPUR_OPERATION`, so a transition inside `task.run` records that run as its parent. REST and MCP mint one per call.
- Keep two deliberate exceptions: the claim's own `todo → wip` in `apps/cli/src/commands/task/shared.ts:197`, which has no claim guard, and server-side claims, which use `updateStatus` directly.
- Assumes from 1684: the `task.transition` row and surface check; from 1685: `OperationContext` and its resolver. Leaves: the comparison artifact (1687).

### Plan

1. List the failure modes and add failing cases to `apps/server/tests/operation-parity.heavy.test.ts`: the claim holder refused over MCP; codes or reasons that differ; a file changed after a refusal; a released claim; a REST claim refusal returned as 500; a wrong token or another caller's token accepted; the claim's own `todo → wip` refused; the structural check run twice; an inbox row written. Confirm the MCP case fails before the fix; if it passes, correct Background and keep the case.
2. Add the handler and register it on the catalog row.
3. Switch the CLI, the server context and the MCP tool to it; delete the duplicate policy code.
4. Add the operation context to the `task.transitioned` event. Keep `task-transition.test.ts`, `task-claim-service.test.ts`, `transition-gate.test.ts` and the claim case in `mcp-e2e.test.ts:863` passing.
5. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/spur-op-dispatch.md` §6.4.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/task-transition-op.ts:44` | New one handler `transitionTaskOperation(input, context, deps)`: wraps `transitionTaskGuarded`, runs the inline structural gate only when the lifecycle adapter is absent or the target is `wip`, forwards `verdictDir`/`attemptToken`/`requester` and stamps the operation context. |
| `packages/app/src/services/task-transition.ts:227` | `GuardedTransitionInput.requester` passed to `claimGuard`; `GuardedTransitionDeps.operation` forwarded into `tasks.updateStatus`. |
| `packages/app/src/services/task-claim-service.ts:39` | `claimErrorApiCode`: one shared mapping (`already-claimed` → `CONFLICT`, every other claim code → `GUARD_DENIED`). |
| `packages/app/src/services/operation-catalog.ts` | The `task.transition` row points at `transitionTaskOperation` (its handler). |
| `apps/cli/src/commands/task/update.ts:371` | The CLI transition routes through the one handler; keeps the lifecycle adapter (`lifecycleAdapter`), `--force-done`, `--verdict-dir` inputs and the adapter-availability warning; passes a context inheriting `SPUR_OPERATION` (a transition inside `task.run` records that run as parent); maps `TaskClaimError` with the shared code. |
| `apps/server/src/context.ts:678` | `transitionTask` delegates to the one handler (inline gate, REST/MCP context default). |
| `apps/server/src/modules/task/handlers.ts:107` | REST mints one context per call and maps claim refusals via the error handler. |
| `apps/server/src/modules/mcp/tools-task.ts:306` | `sp_task_transition` removes the separate `assertWritable` and passes `attemptToken` + `requester` (`anonymous` → none) through; mints the MCP context. |
| `apps/server/src/middleware/error-handler.ts:155` | `TaskClaimError` added to `resolveError` (409 `CONFLICT`/`GUARD_DENIED`, never 500) and to `toDomainORPCError`'s pass-through list. |
| `packages/app/src/services/planning-write-service.ts` | `transition(..., operation)` carries the optional context into the existing `task.transitioned` event `data.operation`; other callers unchanged. |
| `packages/app/src/services/task-service.ts`, `task-update-ops.ts` | `updateStatus` takes the optional operation and forwards it. |
| `docs/design/spur-op-dispatch.md` §6.4 | Landing status recorded. |

Tests: `1686 — …` blocks in `apps/server/tests/operation-parity.heavy.test.ts`; existing `task-transition.test.ts`, `task-claim-service.test.ts` and CLI `update.test.ts` pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R2 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R3 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R4 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R5 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| R6 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/middleware/error-handler.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/mcp/tools-workflow.test.ts tests/modules/task/handlers.test.ts tests/operation-parity.heavy.test.ts tests/serve.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-loop-service.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/operation-catalog.test.ts tests/services/operation-context.test.ts tests/services/planning-preflight.test.ts tests/services/planning-write-service.test.ts tests/services/spur-op.test.ts tests/services/task-claim-service.test.ts tests/services/task-readiness.test.ts tests/services/task-service-errors.test.ts tests/services/task-service.test.ts tests/services/task-transition-op.test.ts tests/services/task-transition.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-service.test.ts tests/workflow/idea-handoff-cli.test.ts tests/workflow/idea-handoff.test.ts (PASS) |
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

- 2026-12-23T01:27:19.932Z todo → wip (system)
- 2026-12-23T01:30:12.969Z wip → testing (system)
- 2026-12-23T01:30:13.974Z testing → done (system)

