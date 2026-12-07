---
schema_version: 1
name: "Phase 1: Converge fleet-dispatch, strategy-runtime, and member-dispatch onto A2aTaskService"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.426Z
updated_at: "2026-12-07T00:43:08.810Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - orchestration
  - phase-1
estimate_hours: 6

dependencies: ["1544"]
---

## 1545. Phase 1: Converge fleet-dispatch, strategy-runtime, and member-dispatch onto A2aTaskService

### Background

Feature G82 Phase 1B (ADR-160). Today CLI local dispatch and inbound HTTP use `A2aTaskService`, while `packages/app/src/workflow/fleet-dispatch.ts`, `packages/app/src/services/strategy-runtime.ts`, `packages/app/src/services/workflow-engine-factory.ts`, `apps/cli/src/commands/agent/shared.ts`, and remote paths in `member-dispatch.ts` still route through `FleetDispatcher` and `LegacyReceiptStatus`. Converging all callers onto `A2aTaskService` establishes one runtime dispatch plane over the private SQLite ledger while keeping file-based features/tasks as Layer-1 SSOT. Depends on `1544`. Covers feature scenarios R1 and R3.

**Refine corrections (2026-12-06):**
- Audited all `FleetDispatcher` construction and type-import sites across the monorepo and added `packages/app/src/services/workflow-engine-factory.ts:34,224`, `apps/cli/src/commands/agent/shared.ts:12,498,596`, and `packages/app/src/services/a2a-member-transport.ts:356` to the migration surface.
- Pinned all 5 affected test suites (`fleet-dispatch.test.ts`, `strategy-runtime.test.ts`, `fleet-lanes-e2e.test.ts`, `apps/cli/tests/commands/agent/member-dispatch.test.ts`, and retirement of `fleet-dispatcher.test.ts`).

### Requirements

- [ ] R1. Refactor packages/app/src/workflow/fleet-dispatch.ts to dispatch, await, and inspect outcomes exclusively through A2aTaskService.
- [ ] R2. Refactor packages/app/src/services/strategy-runtime.ts and packages/app/src/services/member-dispatch.ts to use A2aTaskService for both local and remote members.
- [ ] R3. Retire packages/app/src/services/fleet-dispatcher.ts and LegacyReceiptStatus in packages/app/src/services/a2a-task-mapping.ts.
- [ ] R4. Preserve Layer-1 file-based Feature/Task corpus semantics, agent.fleet.members registration, automatic Agent Card serving, and in-process local dispatch over SQLite inbox/coordination_runs.

### Acceptance Criteria

- [ ] AC1 — File-based features and tasks remain Layer-1 SSOT and agent.fleet.members remains the sole registration surface (req: R4)
- [ ] AC2 — All local, workflow, and parallel-lane dispatches converge on A2aTaskService (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Make `A2aTaskService` (`packages/app/src/services/a2a-task-service.ts`) the sole dispatch, receipt, and cancellation facade in `packages/app`, eliminating `FleetDispatcher` (`packages/app/src/services/fleet-dispatcher.ts`) and `LegacyReceiptStatus` / `legacyReceiptStatus()` (`packages/app/src/services/a2a-task-mapping.ts:94,127`).

**Exact migration map (tree-verified 2026-12-06):**
- `packages/app/src/workflow/fleet-dispatch.ts:6,53,182`: replace `dispatcher: Pick<FleetDispatcher, 'enqueue' | 'awaitReceipt'>` with `tasks: Pick<A2aTaskService, 'send' | 'get' | 'awaitOutcome'>`; map directly from `A2aTaskOutcome` (`state` + `metadata.outcomeUnknown` / `notStarted`) instead of `legacyReceiptStatus`.
- `packages/app/src/services/strategy-runtime.ts:16,389`: replace `dispatcher?: Pick<FleetDispatcher, 'enqueue' | 'receipt'>` with `tasks?: Pick<A2aTaskService, 'send' | 'get'>`; preserve `fleet:task:<wbs>:<attempt>` request key idempotency and non-replay of `outcome-unknown`.
- `packages/app/src/services/member-dispatch.ts:5,59-70`: route remote A2A members through `A2aTaskService` + `A2aMemberTransport` instead of `FleetDispatcher`; remove `dispatcher` seam from `MemberDispatchDeps`.
- `packages/app/src/services/a2a-member-transport.ts:356`: accept `A2aTaskService['send']` (or `InboxService` enqueue seam) instead of `Pick<FleetDispatcher, 'enqueue'>`.
- `packages/app/src/services/workflow-engine-factory.ts:34,224` and `apps/cli/src/commands/agent/shared.ts:12,498,596`: wire `new A2aTaskService(...)` instead of `new FleetDispatcher(...)`.
- Delete `packages/app/src/services/fleet-dispatcher.ts`, `packages/app/tests/services/fleet-dispatcher.test.ts`, `LegacyReceiptStatus` / `legacyReceiptStatus` in `a2a-task-mapping.ts`, and their exports in `packages/app/src/index.ts:323,563-564`.

**Rejected alternative:** Retaining `FleetDispatcher` as a thin compatibility wrapper — keeps duplicate receipt types and two dispatch paths to maintain.

**Invariants:**
- File-based Features (`docs/features/`) and Tasks (`docs/tasks/`) remain Layer-1 SSOT; `agent.fleet.members` + automatic `/.well-known/agent-card.json` remain the sole registration surface.
- Local dispatches stay in-process over SQLite `inbox_messages` + `coordination_runs` with `request_key` idempotency and ADR-126 A4 non-replay of `outcome-unknown`.

### Plan

1. Refactor `packages/app/src/workflow/fleet-dispatch.ts` and `packages/app/src/services/workflow-engine-factory.ts` to inject and use `A2aTaskService` directly.
2. Refactor `packages/app/src/services/strategy-runtime.ts` to use `A2aTaskService` for keyed task dispatch and non-blocking receipt checks.
3. Refactor `packages/app/src/services/member-dispatch.ts`, `packages/app/src/services/a2a-member-transport.ts:356`, and `apps/cli/src/commands/agent/shared.ts:498,596` to remove all `FleetDispatcher` usage.
4. Delete `packages/app/src/services/fleet-dispatcher.ts`, `packages/app/tests/services/fleet-dispatcher.test.ts`, and `LegacyReceiptStatus` / `legacyReceiptStatus` in `a2a-task-mapping.ts` + `packages/app/src/index.ts`.
5. Update `packages/app/tests/workflow/fleet-dispatch.test.ts`, `packages/app/tests/services/strategy-runtime.test.ts`, `packages/app/tests/services/fleet-lanes-e2e.test.ts`, and `apps/cli/tests/commands/agent/member-dispatch.test.ts` to assert `A2aTaskService` contracts.
6. Run `(cd packages/app && bun test)`, `(cd apps/cli && bun test tests/commands/agent/member-dispatch.test.ts)`, and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
