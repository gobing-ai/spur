---
schema_version: 1
name: Move feature.transition and feature sync onto one shared direct handler
status: todo
template: feature-impl
created_at: 2026-12-23T00:52:08.894Z
updated_at: "2026-12-23T00:56:09.196Z"
feature_id: G86
priority: P2
tags:
  - operations
  - features
estimate_hours: 6

dependencies: ["1686", "1687"]
---

## 1691. Move feature.transition and feature sync onto one shared direct handler

### Background

A feature status change has three policies today:

- **REST and MCP transition** use `transitionFeatureGuarded` (`packages/app/src/services/feature-transition.ts:95`): declared edge, in-process check, receipt check, and refusal of `verifying`, because entering it runs verification.
- **REST and MCP sync** call `FeatureService.syncFeature` (`apps/server/src/modules/feature/handlers.ts:144`, `apps/server/src/modules/mcp/tools-feature.ts:247`). Each hop calls `this.transition`, and the server's write service has no lifecycle adapter (`apps/server/src/context.ts:707`), so it uses the permissive port. From the code, sync can write `verifying` without running verification. Plan step 1 confirms it.
- **The CLI** (`update`, `advance`, `check --fix`, `sync`) relies on the spawning `LifecycleAdapter`, which sits inside its write service (`apps/cli/src/commands/feature/shared.ts:26`). Every CLI write, sync hops included, is therefore already guarded when the graph resolves. `advance` also runs its own non-strict check first (`apps/cli/src/commands/feature/advance.ts:62`), although the graph guard for `done` is strict. If the graph cannot be resolved, `makeLifecycleAdapter` returns nothing and the CLI falls back to the permissive port, while the server refuses. `update` reports refusals without a code.

Depends on G85 tasks 1686 and 1687: the direct-handler pattern and the parity check must exist first.

**Refine corrections (2026-12-22)**

- Claim: the CLI handler runs its adapter and then commits. Reality: the adapter is already inside the write service, so that would run the guards and verification twice. Resolution: the CLI enforcer is that adapter; the handler checks it exists and commits once.
- Claim: CLI sync, `check --fix`, GTD sync and task-side reopens need new guards. Reality: all already go through a guarded write service. Resolution: they gain only the operation context and the missing-graph refusal.
- Claim: wiring the hook is enough for server sync. Reality: REST and MCP sync pass no `receiptRunPort` (`handlers.ts:144`, `tools-feature.ts:247`), although the server builds one for transitions (`context.ts:696`). Resolution: pass the same port, so sync and transition judge a receipt alike.
- Claim: MCP sync will return `GUARD_DENIED`. Reality: `sp_feature_sync` has no `withServiceCode` wrapper. Resolution: add it.
- Claim: a sync result names the receipt finding. Reality: the REST sync response has no such field, and sync treats a pending receipt as a no-op. Resolution: only a refused transition must name it; the G86 scenario is amended. No field is added.
- Claim: delete the check in `advance.ts`. Reality: it gives readable findings, and `apps/cli/tests/commands/feature/advance.test.ts:228` asserts its message. It never decides alone, because the graph guard runs afterwards. Resolution: keep it as a report and give its refusal the shared code.

### Requirements

- [ ] R1. One `feature.transition` handler in `packages/app` owns the policy, and a catalog row exposes it to `cli`, `rest` and `mcp` only. Transports pass input and context.
- [ ] R2. An undeclared edge, a failed check or an unresolved graph is refused with `GUARD_DENIED` on all three surfaces, and the feature file is unchanged. The CLI keeps exit code 1.
- [ ] R3. `done` needs a current verification receipt on every path, including sync. Server sync validates it with the same run port as the server transition. A refused transition names the receipt finding; sync leaves the feature in `verifying`.
- [ ] R4. Every sync hop goes through the handler. Over REST and MCP, sync never enters `verifying`; the refusal names the CLI command. Syncing all features reports that per feature and continues.
- [ ] R5. The CLI still runs verification exactly once when entering `verifying`, and still reaches `done` in one sync when the new receipt passes.
- [ ] R6. A task change that reopens a `verifying` feature still works from the CLI and the server.
- [ ] R7. The `feature.transitioned` event carries the operation context in `data.operation`. A hop started by another operation records it as the parent.

### Acceptance Criteria

- [ ] AC1 — feature.transition applies the same guards from CLI, REST and MCP (req: R2)
- [ ] AC2 — A feature cannot reach done without a current verification receipt (req: R3)
- [ ] AC3 — Feature sync cannot bypass the transition guard (req: R4)
- [ ] AC4 — The CLI still runs feature verification (req: R5)

### Q&A

- **Is the sync change breaking?** It changes behavior, not the contract: a REST or MCP sync that needs `verifying` is refused and names the CLI command. This matches what the direct transition already does.
- **Could the server run verification instead?** No. ADR-021 keeps it out of the server.
- **Does the handler replace the lifecycle adapter?** No. The adapter owns the CLI's `onEnter` and lifecycle run records.
- **Why keep the `advance` pre-check?** It reports findings clearly and has a test. The graph guard remains the only authority, so it is not a second policy.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.7.

- Frozen name: `transitionFeatureOperation(input, context, deps)` in `packages/app/src/services/feature-transition-operation.ts`. It wraps `transitionFeatureGuarded`; do not rewrite that function.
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
- Event context uses the path task 1686 adds to `PlanningWriteService.transition`.
- Assumes from G85: the catalog, `OperationContext`, the event path and the parity check. Recheck names and line numbers once G85 lands.

### Plan

1. List the failure modes and add failing cases to `apps/server/tests/operation-parity.heavy.test.ts`: REST or MCP sync writing `verifying` or `done` unguarded; codes that differ; a file changed after a refusal; an unresolved graph accepted by the CLI; verification run twice or not at all; sync failing to reach `done` after a passing receipt, on the CLI and on the server; one refused feature stopping a full sync; the reopen path refused. Confirm the sync case fails before the fix; if it passes, correct Background and keep the case.
2. Add the handler and its catalog row. Switch the REST and MCP transition to it.
3. Add the sync hook and wire it on the server and the CLI. Pass the receipt port to both server syncs and add the MCP error wrapper.
4. Switch the remaining CLI callers. Count verification runs, not only the final status, to prove R5.
5. Add the operation context to the event. Keep `feature-transition.test.ts`, `transition-gate.test.ts` and the CLI feature tests passing.
6. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/spur-op-dispatch.md` §6.7.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G86

### History
