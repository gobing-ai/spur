---
schema_version: 1
name: Move feature.transition and feature sync onto one shared direct handler
status: done
template: feature-impl
created_at: 2026-12-23T00:52:08.894Z
updated_at: "2026-12-23T06:45:49.365Z"
feature_id: G86
priority: P2
tags:
  - operations
  - features
estimate_hours: 6

dependencies: ["1686"]
done_forced: "false"
done_reason: unforced close
---

## 1691. Move feature.transition and feature sync onto one shared direct handler

### Background

A feature status change has three policies today:

- **REST and MCP transition** use `transitionFeatureGuarded` (`packages/app/src/services/feature-transition.ts:95`): declared edge, in-process check, receipt check, and refusal of `verifying`, because entering it runs verification.
- **REST and MCP sync** call `FeatureService.syncFeature` (`apps/server/src/modules/feature/handlers.ts:144`, `apps/server/src/modules/mcp/tools-feature.ts:255`). Each hop calls `this.transition`, and the server's write service has no lifecycle adapter (`apps/server/src/context.ts:725`), so it uses the permissive port. From the code, sync can write `verifying` without running verification. Plan step 1 confirms it.
- **The CLI** (`update`, `advance`, `check --fix`, `sync`) relies on the spawning `LifecycleAdapter`, which sits inside its write service (`apps/cli/src/commands/feature/shared.ts:26`). Every CLI write, sync hops included, is therefore already guarded when the graph resolves. `advance` also runs its own non-strict check first (`apps/cli/src/commands/feature/advance.ts:62`), although the graph guard for `done` is strict. If the graph cannot be resolved, `makeLifecycleAdapter` returns nothing and the CLI falls back to the permissive port, while the server refuses. `update` reports refusals without a code.

Depends on G85 task 1686. The parity check from 1687 has landed; its open live GTD run does not block this task (operator decision, 2026-12-22).

**Refine corrections (2026-12-22)**

- Claim: the CLI handler runs its adapter and then commits. Reality: the adapter is already inside the write service, so that would run the guards and verification twice. Resolution: the CLI enforcer is that adapter; the handler checks it exists and commits once.
- Claim: CLI sync, `check --fix`, GTD sync and task-side reopens need new guards. Reality: all already go through a guarded write service. Resolution: they gain only the operation context and the missing-graph refusal.
- Claim: wiring the hook is enough for server sync. Reality: REST and MCP sync pass no `receiptRunPort` (`handlers.ts:144`, `tools-feature.ts:255`), although the server builds one for transitions (`context.ts:714`). Resolution: pass the same port, so sync and transition judge a receipt alike.
- Claim: MCP sync will return `GUARD_DENIED`. Reality: `sp_feature_sync` has no `withServiceCode` wrapper. Resolution: add it.
- Claim: a sync result names the receipt finding. Reality: the REST sync response has no such field, and sync treats a pending receipt as a no-op. Resolution: only a refused transition must name it; the G86 scenario is amended. No field is added.
- Claim: delete the check in `advance.ts`. Reality: it gives readable findings, and `apps/cli/tests/commands/feature/advance.test.ts:228` asserts its message. It never decides alone, because the graph guard runs afterwards. Resolution: keep it as a report and give its refusal the shared code.

**Premise recheck after G85 landed (2026-12-22, `4da785af18`)**

- Claim: the handler file follows `task-transition-operation.ts`. Reality: 1686 landed as `packages/app/src/services/task-transition-op.ts`. Resolution: use `feature-transition-op.ts`.
- Claim: the event path from 1686 is enough for R7. Reality: `PlanningWriteService.transition` accepts an operation, but `FeatureService.transition` (`feature-service.ts:299`) does not forward one. Resolution: Design adds the parameter.

### Requirements

- [x] R1. One `feature.transition` handler in `packages/app` owns the policy, and a catalog row exposes it to `cli`, `rest` and `mcp` only. Transports pass input and context.
- [x] R2. An undeclared edge, a failed check or an unresolved graph is refused with `GUARD_DENIED` on all three surfaces, and the feature file is unchanged. The CLI keeps exit code 1.
- [x] R3. `done` needs a current verification receipt on every path, including sync. Server sync validates it with the same run port as the server transition. A refused transition names the receipt finding; sync leaves the feature in `verifying`.
- [x] R4. Every sync hop goes through the handler. Over REST and MCP, sync never enters `verifying`; the refusal names the CLI command. Syncing all features reports that per feature and continues.
- [x] R5. The CLI still runs verification exactly once when entering `verifying`, and still reaches `done` in one sync when the new receipt passes.
- [x] R6. A task change that reopens a `verifying` feature still works from the CLI and the server.
- [x] R7. The `feature.transitioned` event carries the operation context in `data.operation`. A hop started by another operation records it as the parent.

### Acceptance Criteria

- [x] AC1 — feature.transition applies the same guards from CLI, REST and MCP (req: R2)
- [x] AC2 — A feature cannot reach done without a current verification receipt (req: R3)
- [x] AC3 — Feature sync cannot bypass the transition guard (req: R4)
- [x] AC4 — The CLI still runs feature verification (req: R5)

### Q&A

- **Is the sync change breaking?** It changes behavior, not the contract: a REST or MCP sync that needs `verifying` is refused and names the CLI command. This matches what the direct transition already does.
- **Could the server run verification instead?** No. ADR-021 keeps it out of the server.
- **Does the handler replace the lifecycle adapter?** No. The adapter owns the CLI's `onEnter` and lifecycle run records.
- **Why keep the `advance` pre-check?** It reports findings clearly and has a test. The graph guard remains the only authority, so it is not a second policy.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.7.

- Frozen name: `transitionFeatureOperation(input, context, deps)` in `packages/app/src/services/feature-transition-op.ts`. It wraps `transitionFeatureGuarded`; do not rewrite that function.
- Frozen shape: `deps = { features, enforcer }`, where `enforcer` is `{ kind: 'lifecycle', available: boolean }` (CLI) or `{ kind: 'in-process', guard: GuardedFeatureTransitionDeps }` (server).
  - **CLI:** the adapter stays inside the write service and runs guards and `onEnter` during the commit. The handler refuses with `GUARD_DENIED` when `available` is false, then calls `features.transition` once. It must never call the adapter itself, or verification runs twice.
  - **Server:** the handler calls `transitionFeatureGuarded`, which checks and commits.
- **Sync:** add an optional `transitionHook` to `FeatureServiceContext` (`feature-service.ts:102`), as `TaskService` already has with `featureTransition`, and use it for the hops in `runSyncFeature` (`feature-service.ts:794,807`). The handler itself commits through `FeatureService.transition`, so the hook must not be used there, or it recurses.
- **Sync receipts:** pass the server's existing `receiptRunPort` to both REST and MCP sync. Wrap `sp_feature_sync` in `withServiceCode`. Do not add response fields.
- `syncAllFeatures` already turns a thrown refusal into a per-feature result (`feature-service.ts:958`). A single REST sync returns the refusal as 409.
- Hops applied before a refusal stay written, as today (`backlog` can reach `active` before `verifying` is refused); the existing roster refresh in `finally` must still run.
- Keep `assertFeatureCheckPass` in `advance.ts` for its readable findings and message. Its refusal carries `GUARD_DENIED`. The graph guard still decides.
- Switch every CLI caller: `update`, `advance`, `check --fix`, `sync`, the task-side reopen (`apps/cli/src/commands/task/shared.ts:102`) and the GTD sync in `apps/cli/src/commands/agent/shared.ts:776`.
- Error text stays; only the CLI's missing `GUARD_DENIED` code is added.
- **Event context:** add an optional fourth `operation` parameter to `FeatureService.transition`, as `TaskService.updateStatus` has, and forward it to `PlanningWriteService.transition`. Add the same optional field to `GuardedFeatureTransitionDeps` for both commits in `transitionFeatureGuarded`, and an optional context to the server's `transitionFeature`.
- **Catalog row:** copy the landed `task.transition` direct row in `operation-catalog.ts`. The pattern to follow is `task-transition-op.ts`.
- The G85 names were rechecked at `4da785af18`; the parity harness is `collectParityRows` in `operation-parity.heavy.test.ts`.

### Plan

1. List the failure modes and add failing cases to `apps/server/tests/operation-parity.heavy.test.ts`: REST or MCP sync writing `verifying` or `done` unguarded; codes that differ; a file changed after a refusal; an unresolved graph accepted by the CLI; verification run twice or not at all; sync failing to reach `done` after a passing receipt, on the CLI and on the server; one refused feature stopping a full sync; the reopen path refused. Confirm the sync case fails before the fix; if it passes, correct Background and keep the case.
2. Add the handler and its catalog row. Switch the REST and MCP transition to it.
3. Add the sync hook and wire it on the server and the CLI. Pass the receipt port to both server syncs and add the MCP error wrapper.
4. Switch the remaining CLI callers. Count verification runs, not only the final status, to prove R5.
5. Add the operation context to the event. Keep `feature-transition.test.ts`, `transition-gate.test.ts` and the CLI feature tests passing.
6. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/spur-op-dispatch.md` §6.7.

### Solution

| Site | Change |
| --- | --- |
| `packages/app/src/services/feature-transition-op.ts` | New `transitionFeatureOperation(input, context, deps)`. It refuses an unresolved graph, then uses the lifecycle adapter (CLI) or the in-process guard (server). |
| `packages/app/src/services/feature-transition.ts:40` | The guard forwards the operation context at both commits. |
| `packages/app/src/services/feature-service.ts:319` | `syncHop` sends every sync hop through `transitionHook`. `transition` takes an optional operation. `runDir()` (`:854`) lets sync read the same run directory as the transition. |
| `packages/app/src/services/operation-catalog.ts:249` | `feature.transition` direct row for `cli`, `rest` and `mcp`. |
| `packages/app/src/index.ts` | Exports. |
| `apps/cli/src/commands/feature/shared.ts:55` | `makeFeatureOps` builds the service and its one guarded transition. `writeFeatureError` adds `GUARD_DENIED`, exit 1. |
| `apps/cli/src/commands/feature/update.ts`, `apps/cli/src/commands/feature/advance.ts`, `apps/cli/src/commands/feature/sync.ts`, `apps/cli/src/commands/feature/check.ts` | Use it. The readable `done` pre-check in `advance` stays and now carries `GUARD_DENIED`. |
| `apps/cli/src/commands/task/shared.ts:97`, `apps/cli/src/commands/agent/shared.ts:777` | The task-side reopen and the GTD sync use it. |
| `apps/server/src/context.ts:697` | `transitionFeature` calls the handler. The server feature service wires `transitionHook` and `runDir`. |
| `apps/server/src/modules/feature/handlers.ts:150`, `apps/server/src/modules/mcp/tools-feature.ts:235` | REST and MCP pass their operation context. Both syncs pass the receipt run port. MCP sync refusals carry the code. |
| `docs/design/spur-op-dispatch.md` | §6.7 marks what landed. |

**Found while testing:** sync guessed the run directory from the tasks folder, but the transition reads
`<project>/.spur/run`. With a tasks folder outside `docs/`, server sync could not see a valid receipt and
stayed in `verifying`. The new `done` sync test failed on this before the `runDir` fix.

**Tests:** `packages/app/tests/services/feature-transition-op.test.ts`,
`packages/app/tests/services/operation-catalog.test.ts`,
`apps/server/tests/modules/feature/transition-gate.test.ts`,
`apps/server/tests/modules/feature/handlers.test.ts`, `apps/server/tests/modules/mcp-module.test.ts`,
`apps/server/tests/operation-parity.heavy.test.ts`, `apps/server/tests/helpers/operation-surfaces.ts`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/feature-transition-op.ts:37, packages/app/src/services/operation-catalog.ts:249 |
| R2 | MET | apps/server/tests/operation-parity.heavy.test.ts:913, packages/app/tests/services/feature-transition-op.test.ts:24, packages/app/src/services/feature-transition.ts:128 |
| R3 | MET | apps/server/tests/modules/feature/transition-gate.test.ts:330, apps/server/tests/modules/feature/transition-gate.test.ts:344, packages/app/src/services/feature-service.ts:854 |
| R4 | MET | packages/app/src/services/feature-service.ts:319, apps/server/tests/modules/feature/transition-gate.test.ts:313, apps/server/tests/modules/feature/transition-gate.test.ts:369 |
| R5 | MET | apps/cli/tests/commands/feature/sync.test.ts:541, apps/cli/tests/commands/feature/sync.test.ts:560 |
| R6 | MET | apps/cli/tests/commands/task/shared.test.ts:96, apps/server/tests/modules/feature/transition-gate.test.ts:260 |
| R7 | MET | apps/server/tests/operation-parity.heavy.test.ts:976, packages/app/src/services/feature-transition.ts:78 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/tools-feature.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/tools-feature.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/tools-feature.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/shared.test.ts tests/commands/builder/check-deps.test.ts tests/commands/feature/advance.test.ts tests/commands/feature/check.test.ts tests/commands/feature/shared.test.ts tests/commands/feature/sync.test.ts tests/commands/feature/update.test.ts tests/commands/rule/check-coverage-cert.test.ts tests/commands/rule/check-shims.test.ts tests/commands/shared-options.test.ts tests/commands/task/shared.test.ts tests/shared-option-parity.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G86

### History

- 2026-12-23T06:23:03.608Z todo → wip (system)
- 2026-12-23T06:45:47.152Z wip → testing (system)
- 2026-12-23T06:45:49.240Z testing → done (system)

