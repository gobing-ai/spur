---
schema_version: 1
name: "Phase 1: Converge fleet-dispatch, strategy-runtime, and member-dispatch onto A2aTaskService"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.426Z
updated_at: "2026-12-07T01:55:59.778Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - orchestration
  - phase-1
estimate_hours: 6

dependencies: ["1544"]
done_forced: "false"
done_reason: unforced close
---

## 1545. Phase 1: Converge fleet-dispatch, strategy-runtime, and member-dispatch onto A2aTaskService

### Background

Feature G82 Phase 1B (ADR-160). Today CLI local dispatch and inbound HTTP use `A2aTaskService`, while `packages/app/src/workflow/fleet-dispatch.ts`, `packages/app/src/services/strategy-runtime.ts`, `packages/app/src/services/workflow-engine-factory.ts`, `apps/cli/src/commands/agent/shared.ts`, and remote paths in `member-dispatch.ts` still route through `FleetDispatcher` and `LegacyReceiptStatus`. Converging all callers onto `A2aTaskService` establishes one runtime dispatch plane over the private SQLite ledger while keeping file-based features/tasks as Layer-1 SSOT. Depends on `1544`. Covers feature scenarios R1 and R3.

**Refine corrections (2026-12-06):**
- Audited all `FleetDispatcher` construction and type-import sites across the monorepo and added `packages/app/src/services/workflow-engine-factory.ts:34,224`, `apps/cli/src/commands/agent/shared.ts:12,498,596`, and `packages/app/src/services/a2a-member-transport.ts:356` to the migration surface.
- Pinned all 5 affected test suites (`fleet-dispatch.test.ts`, `strategy-runtime.test.ts`, `fleet-lanes-e2e.test.ts`, `apps/cli/tests/commands/agent/member-dispatch.test.ts`, and retirement of `fleet-dispatcher.test.ts`).

### Requirements

- [x] R1. Refactor packages/app/src/workflow/fleet-dispatch.ts to dispatch, await, and inspect outcomes exclusively through A2aTaskService.
- [x] R2. Refactor packages/app/src/services/strategy-runtime.ts and packages/app/src/services/member-dispatch.ts to use A2aTaskService for both local and remote members.
- [x] R3. Retire packages/app/src/services/fleet-dispatcher.ts and LegacyReceiptStatus in packages/app/src/services/a2a-task-mapping.ts.
- [x] R4. Preserve Layer-1 file-based Feature/Task corpus semantics, agent.fleet.members registration, automatic Agent Card serving, and in-process local dispatch over SQLite inbox/coordination_runs.

### Acceptance Criteria

- [x] AC1 — File-based features and tasks remain Layer-1 SSOT and agent.fleet.members remains the sole registration surface (req: R4)
- [x] AC2 — All local, workflow, and parallel-lane dispatches converge on A2aTaskService (req: R1, R2, R3)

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

**Outcome:** one dispatch plane. `A2aTaskService` now serves every caller (workflow `agent.run`, GTD strategy ticks, named-member dispatch, the A2A turn transport, the engine factory and the CLI wiring), and `FleetDispatcher` plus the `LegacyReceiptStatus` bridge are deleted (−991/+812 lines across 32 files).

**Retired surface.**
- Deleted `packages/app/src/services/fleet-dispatcher.ts` + `packages/app/tests/services/fleet-dispatcher.test.ts`; dropped their exports from `packages/app/src/index.ts` (R3).
- Deleted `LegacyReceiptStatus` + `legacyReceiptStatus()` from `packages/app/src/services/a2a-task-mapping.ts` and replaced them with four readers over the one vocabulary: `completedOutcome`, `failedOutcome`, `notStartedOutcome`, `unknownOutcome` (the `metadata.outcome` marker outranks `state`). Exported from the app barrel (`packages/app/src/index.ts:319-334`) so CLI surfaces read the same vocabulary (R3).

**Caller migration.**
- `packages/app/src/workflow/fleet-dispatch.ts` — `FleetDispatchDeps.dispatcher: Pick<FleetDispatcher,'enqueue'|'awaitReceipt'>` → `tasks: Pick<A2aTaskService,'send'|'awaitOutcome'>`; the send now goes through `tasks.send` (request key `<runId>/<state>` preserved, `from: 'spur'`, `parentRunId` lineage preserved), reads the durable message id from `sent.task.id`, and projects the wait through a local `receiptWord()` that keeps the pre-1545 result words. A settled `FAILED`/`CANCELED` with no `runId` still reads `not-started`, preserving the definite "no work happened" signal the cold fallback takes (1333 R3) (R1).
- `packages/app/src/services/strategy-runtime.ts` — `dispatcher` seam → `dispatch: Pick<A2aTaskService,'send'|'get'>`; new private `receiptFor(memberId, messageId)` returns `null` for in-flight tasks (matching the old non-blocking `receipt()`), and `definiteWord()` feeds `DispatchAttemptState.receipt`. Keyed idempotency (`fleet:task:<wbs>:<n>`) and the non-replay rule for `outcome-unknown` are unchanged (R2).
- `packages/app/src/services/member-dispatch.ts` — the `dispatcher`/`a2a.deps.dispatcher` seams collapse into `tasks`; the live-remote path now sends through `tasks.send` and waits with `tasks.awaitOutcome`, so local and remote members share one plane (R2).
- `packages/app/src/services/a2a-member-transport.ts` — `A2aDispatchOptions.dispatcher` → `tasks: Pick<A2aTaskService,'send'>`; `dispatch()` writes the request through `send` (client identity = requestKey, else `<member>/turn`), and `refresh()` derives its run-status word from `state` instead of the retired projector. New `a2aMemberOf()` maps a roster row onto the service's member view (R1/R2).
- `packages/app/src/services/workflow-engine-factory.ts:224` and `apps/cli/src/commands/agent/shared.ts:498,596` — the three `new FleetDispatcher(...)` sites are now `new A2aTaskService({getDb, fs, runDir, cwd, members})`; `makeFleetRuntime` hoists its `FleetService` so the service can answer the same roster (R4 preserves `agent.fleet.members` as the only registration surface).
- `apps/cli/src/commands/agent/run.ts` — the printed `status` is derived from the outcome readers instead of the retired projector.
- `apps/cli/src/commands/agent/shared.ts` — `a2a` seam renamed its option to `tasks`, matching the transport.

**Test and harness migration.** New shared fakes in `packages/app/tests/support/a2a-fakes.ts` (`send`/`get`/`awaitOutcome` over scripted outcomes, plus outcome builders) replace the per-suite dispatcher fakes in `tests/workflow/fleet-dispatch.test.ts`, `agent-run-fleet.test.ts`, `agent-run-{admission,completion,receipt}.test.ts`, `tests/services/{strategy-runtime,fleet-lanes-e2e,member-dispatch,a2a-member-transport,a2a-task-mapping,workflow-engine-factory}.test.ts`; `strategy-runtime.test.ts` and `fleet-lanes-e2e.test.ts` now drive the REAL `A2aTaskService` over the rig's migrated DB. `apps/cli/tests/commands/agent/member-dispatch.test.ts` stubs `A2aTaskService.prototype.send/awaitOutcome` for the live-remote case. The two A2A e2e harnesses (`scripts/commands/a2a-member-e2e.ts`, `a2a-two-install-e2e.ts`) build an `A2aTaskService` and keep a local `receiptWord()` for their record lines.

**Behavior changes (intentional, pinned by tests).** `awaitOutcome` on a message that was never sent answers the definite `not-started` (no durable task) where the old dispatcher polled to `outcome-unknown` — a truthfulness gain, asserted at `tests/services/workflow-engine-factory.test.ts:62`. An unkeyed transport dispatch now carries `<member>/turn` as its client identity instead of an empty string (`tests/services/a2a-member-transport.test.ts`).

**Docs (T3).** `docs/03_ARCHITECTURE.md:939` (A2A task contract now names every caller), `docs/design/unified-mcp-a2a-orchestration.md` (Phase 1 marked landed), `docs/design/a2a-member-transport.md:45-50,156`, `docs/design/fleet-orchestration-lanes.md:55`, `docs/design/fleet-attached-occupants.md` (historical paragraph).

**Verification.** `bun run typecheck` (all workspaces + `scripts` + `plugins/sp`) clean; `bunx biome check` clean on every changed file; `spur rule run --preset recommended-pre-check` 49/49; `(cd packages/app && bun test)` 6881 pass with 1 pre-existing failure (`wrapup-pipeline` 0783 R1 fails identically at the batch base commit `04a0311e8` — verified in a scratch worktree); `bun test scripts/commands/fleet-e2e-perf.test.ts` 21 pass; `bun test apps/cli/tests/commands/message.test.ts` 52 pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — `fleet-dispatch.ts` dispatches, awaits and inspects outcomes only through `A2aTaskService` | MET | `packages/app/src/workflow/fleet-dispatch.ts:53` (`tasks: Pick<A2aTaskService,'send'\|'awaitOutcome'>`), `:375` (`awaitOutcome`), `:121` (`receiptWord` reads `state` + `metadata.outcome`); `tests/workflow/fleet-dispatch.test.ts` 26 pass |
| R2 — `strategy-runtime.ts` and `member-dispatch.ts` use the service for local and remote members | MET | `packages/app/src/services/strategy-runtime.ts:391` (`dispatch: Pick<A2aTaskService,'send'\|'get'>`), `:1094` (`receiptFor`), `:442` (`definiteWord`); `packages/app/src/services/member-dispatch.ts:215,228` (remote send + outcome wait); `tests/services/strategy-runtime.test.ts` 41 pass, `member-dispatch.test.ts` 18 pass, `fleet-lanes-e2e.test.ts` 7 pass (real service over the rig DB) |
| R3 — `fleet-dispatcher.ts` and `LegacyReceiptStatus` retired | MET | `packages/app/src/services/fleet-dispatcher.ts` and its test deleted; `rg "FleetDispatcher\|legacyReceiptStatus" --glob '*.ts'` → no matches outside a historical comment; `a2a-task-mapping.ts:100-119` carries the four outcome readers instead; barrel exports removed/added (`packages/app/src/index.ts`) |
| R4 — Layer-1 corpus, `agent.fleet.members` registration and in-process local dispatch preserved | MET | No corpus or fleet-config change in the diff; the CLI/factory construct the service with `members: () => fleet.listFleetMembers()` (`apps/cli/src/commands/agent/shared.ts:497,588`, `workflow-engine-factory.ts:222`); local members still go in-process over the inbox (`member-dispatch.ts` local branch unchanged) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — file-based features/tasks remain SSOT; `agent.fleet.members` is the only registration surface (req: R4) | MET | test | `apps/cli/tests/commands/agent/member-dispatch.test.ts` (11 pass: the ladder resolves through the DECLARED roster and keeps local dispatch in-process, holding no second dispatch path), `apps/cli/tests/config/fleet-members-schema.test.ts` (4 pass: `agent.fleet.members` is still the only member-registration shape), `packages/app/tests/services/member-dispatch.test.ts` (18 pass: local and remote both reach the one service); `git status` on `docs/tasks*`, `docs/features*`, `.spur/config.yaml` is empty |
| AC2 — all local, workflow and parallel-lane dispatches converge on `A2aTaskService` (req: R1, R2, R3) | MET | test | `rg "FleetDispatcher" --glob '*.ts'` → 0 production hits; `bun run typecheck` clean across all workspaces; `(cd packages/app && bun test)` 6881 pass (1 pre-existing failure, `wrapup-pipeline` 0783 R1, reproduced identically at base commit `04a0311e8`) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-07T01:53:00.149Z todo → wip (system)
- 2026-12-07T01:55:57.947Z wip → testing (system)
- 2026-12-07T01:55:59.774Z testing → done (system)

