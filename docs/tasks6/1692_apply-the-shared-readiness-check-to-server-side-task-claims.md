---
schema_version: 1
name: Apply the shared readiness check to server-side task claims
status: done
template: feature-impl
created_at: 2026-12-23T00:52:08.896Z
updated_at: "2026-12-23T06:51:42.076Z"
feature_id: G86
priority: P2
tags:
  - operations
  - tasks
  - mcp
estimate_hours: 3

dependencies: ["1686", "1691"]
done_forced: "false"
done_reason: unforced close
---

## 1692. Apply the shared readiness check to server-side task claims

### Background

Claiming a `todo` task moves it to `wip`. The CLI wires that move through `transitionTaskGuarded` with the `wip` check (`apps/cli/src/commands/task/shared.ts:189`). The server builds the claim service in three places without it. Only `sp_task_claim` claims through one; the other two only check an existing claim (`apps/server/src/context.ts:446`, `apps/server/src/modules/mcp/tools-pull-claim.ts:121`, `apps/server/src/modules/mcp/tools-task.ts:212`), so `TaskClaimService` falls back to a plain `updateStatus` (`packages/app/src/services/task-claim-service.ts:210`). From the code, `sp_task_claim` can start a task that the CLI would refuse. Plan step 1 confirms it.

Task 1686 keeps this as a deliberate exception for the pilot. This task removes it.

Depends on 1686, and on 1691, whose parity rows it extends. The open live GTD run in 1687 does not block it (operator decision, 2026-12-22).

**Refine corrections (2026-12-22)**

- Claim: all three server wirings can start an unready task. Reality: only `tools-pull-claim.ts:121` claims. Resolution: one behavior fix; merging the other two removes duplication.
- Claim: a refused claim returns `GUARD_DENIED`. Reality: `handleClaimFailure` maps only `TaskClaimError` and rethrows the rest (`apps/cli/src/commands/task/claim.ts:111`), and `sp_task_claim` has no `withServiceCode` wrapper (`tools-pull-claim.ts:149`). Resolution: both must map the guard error.
- Claim: the claim can reuse the server's `transitionTask`. Reality: that path checks the claim under the per-task lock the claim already holds. Resolution: build the guarded transition without a claim guard.
- Claim: the server always has a check gate. Reality: `checkService()` is undefined without a section matrix; `serve.ts` always supplies one. Resolution: refuse the claim when it is missing.
- Claim: existing tests pass unchanged. Reality: `apps/server/tests/modules/mcp/tools-pull-claim.test.ts:26` uses a fake context without a claim service. Resolution: update that harness, not its assertions.

**Premise recheck after G85 landed (2026-12-22, `4da785af18`)**

- Claim: wrapping `sp_task_claim` in `withServiceCode` keeps claim conflicts unchanged. Reality: it prefixes any error that has a `code`, so a `TaskClaimError` would change too (`tools-shared.ts:76`). Resolution: map only `GuardDeniedError`; rethrow claim errors as they are.
- Claim: G85 leaves the server claim path alone. Reality: confirmed: claims still use a plain `updateStatus`. Resolution: the finding stands.

### Requirements

- [x] R1. Every claim service that can claim a task applies the same `wip` check for `todo → wip`, on the CLI and the server. If the check cannot be built, the claim is refused.
- [x] R2. A refused claim returns `GUARD_DENIED` in the CLI's JSON error and the MCP error, leaves the task `todo` and leaves no pending or active claim.
- [x] R3. A ready task can still be claimed on both surfaces. Heartbeat, release and expiry do not change.
- [x] R4. The parity artifact includes `feature.transition` through CLI, REST and MCP, and task claims through CLI and MCP. Any difference fails the check.

### Acceptance Criteria

- [x] AC1 — A task claim applies the same readiness check on every surface (req: R2)
- [x] AC2 — The parity check covers the migrated operations (req: R4)

### Q&A

- **Is refusing an unready MCP claim breaking?** It changes behavior on purpose, so MCP matches the CLI. The error uses the existing `GUARD_DENIED` code.
- **Should `task record` move too?** No. It is CLI only and already checks the claim token and the PASS verdict.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.7.

- The server builds one claim service in `context.ts`, with its `transition` set, and the two MCP modules use it. Remove their local copies.
- Reuse the check gate the server already builds for `transitionTask` (`apps/server/src/context.ts:661`). Call `transitionTaskGuarded` without a claim guard, as the CLI does. Do not call `ctx.transitionTask`: its claim guard takes the per-task lock that `claim` already holds.
- Map the guard error in both transports: extend `handleClaimFailure` on the CLI and in `sp_task_claim` pass only a `GuardDeniedError` through `withServiceCode`. `TaskClaimError` is rethrown unchanged.
- Without a check service, the transition throws `GuardDeniedError`. Never fall back to `updateStatus` on the server.
- `TaskClaimService` already deletes the pending claim when the transition throws. Keep that behavior.
- Keep the MCP modules working with a context that has no database: they return no claim service today.
- A claim is not a catalog operation. It is one guarded `task.transition` hop with a lease.
- This changes MCP behavior: a claim on an unready task is refused where it used to succeed. No field changes.

### Plan

1. Add failing cases to `apps/server/tests/operation-parity.heavy.test.ts`: an unready task claimed over MCP; a leftover claim after a refusal; a ready task refused; different or missing codes on CLI and MCP; a claim that hangs on its own lock; a claim allowed without a check service. Confirm the first fails before the fix; if it passes, correct Background and keep the case.
2. Build the one server claim service and use it in both MCP modules. Map the guard error on the CLI and MCP.
3. Add `feature.transition` and claims to the parity artifact, and confirm that a deliberate difference fails it. Restore the change.
4. Update the fake context in `tools-pull-claim.test.ts` without weakening its assertions. Keep `task-claim-service.test.ts` and `mcp-e2e.test.ts` passing. Run `bun run test:heavy`, then `bun run spur-check`. Mark `docs/design/spur-op-dispatch.md` §6.7 shipped.

### Solution

| Req | Site | Change |
| --- | --- | --- |
| R1 | `apps/server/src/context.ts:664` | One server claim service whose `todo → wip` move runs `transitionTaskGuarded`, without a claim guard |
| R1 | `apps/server/src/context.ts:675` | No section matrix means no check, so the claim is refused; it never falls back to `updateStatus` |
| R1 | `apps/server/src/context.ts:504` | One builder for the check gate, shared by the claim and `transitionTask` |
| R2, R3 | `apps/server/src/modules/mcp/tools-pull-claim.ts:154` | `sp_task_claim`, heartbeat and release use the context service; only `GuardDeniedError` gains a code |
| R3 | `apps/server/src/modules/mcp/tools-task.ts:240` | `sp_task_update` checks claims through the same service; still skipped for a context without a database |
| R2 | `apps/cli/src/commands/task/claim.ts:122` | `spur task claim` reports `GUARD_DENIED` in its JSON error envelope and exits 1 |
| R4 | `apps/server/tests/operation-parity.heavy.test.ts:943` | Parity rows for a ready and an unready claim over CLI and MCP, with task status and claim state |
| R4 | `apps/server/tests/operation-parity.heavy.test.ts:1013` | Pins the expected values, so agreement on a wrong result also fails |
| R4 | `apps/server/tests/helpers/operation-surfaces.ts:159` | Seed option for an unready task; the harness matrix now has `gate: true` on `wip`, like the shipped one |
| R1 | `apps/server/tests/modules/task/transition-gate.test.ts:147` | A claim on a server without a matrix is refused and leaves no claim |
| R3 | `apps/server/tests/modules/mcp/tools-pull-claim.test.ts:43` | The fake context gains a claim service; its assertions are unchanged |

Seen failing first: MCP claimed an unready task (`surface mcp differs from cli in effect`), and the CLI refused it without a code.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/src/context.ts:664, apps/server/src/context.ts:675, apps/cli/src/commands/task/shared.ts:177, apps/server/tests/modules/task/transition-gate.test.ts:147 |
| R2 | MET | apps/server/tests/operation-parity.heavy.test.ts:1013, apps/cli/src/commands/task/claim.ts:122, apps/server/src/modules/mcp/tools-pull-claim.ts:154, packages/app/src/services/task-claim-service.ts:215 |
| R3 | MET | apps/server/tests/operation-parity.heavy.test.ts:1008, apps/server/src/modules/mcp/tools-pull-claim.ts:166, apps/server/tests/modules/mcp/tools-pull-claim.test.ts:43 |
| R4 | MET | apps/server/tests/operation-parity.heavy.test.ts:943, apps/server/tests/operation-parity.heavy.test.ts:1021, apps/server/tests/operation-parity.heavy.test.ts:1022, apps/server/tests/operation-parity.heavy.test.ts:760, apps/server/tests/operation-parity.heavy.test.ts:1072 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/mcp/tools-pull-claim.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/task/transition-gate.test.ts tests/operation-parity.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context-launch-workflow.test.ts tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/mcp/tools-pull-claim.test.ts tests/modules/mcp/tools-task.test.ts tests/modules/task/transition-gate.test.ts tests/operation-parity.heavy.test.ts (PASS) |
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

- 2026-12-23T06:50:06.618Z todo → wip (system)
- 2026-12-23T06:51:40.352Z wip → testing (system)
- 2026-12-23T06:51:41.917Z testing → done (system)

