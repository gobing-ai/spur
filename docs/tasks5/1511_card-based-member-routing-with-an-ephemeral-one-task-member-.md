---
schema_version: 1
name: Card-based member routing with an ephemeral one-task member loop
status: done
template: feature-impl
created_at: 2026-12-02T23:57:40.790Z
updated_at: "2026-12-04T04:15:48.304Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1510"]
estimate_hours: 16
done_forced: "false"
done_reason: unforced close
---

## 1511. Card-based member routing with an ephemeral one-task member loop

### Background

Implements G81 scenarios R3, R4 and R5. Member routing currently resolves a declaration and selects live/A2A/cold delivery in `packages/app/src/services/member-dispatch.ts:164`. `runAgentLoopCore` owns draining, execution, settlement and loop teardown; `AgentLoopRuntime.maxIterations` bounds iterations, not a target-specific one-task claim. 1510 supplies the common task service/result before this task changes delivery.

**Refine corrections (2026-12-02)**
- “One-task mode” already reusable as a flag → only iteration and single-message drain controls exist (`agent-loop-service.ts:123`, `:550`) → add an internal messageId-bound mode; never claim an arbitrary older message or run a second request.
- A killed loop naturally becomes outcome-unknown after lease expiry → `InboxService.sweep` skips a running receipt (`inbox-service.ts:330`) → add bounded receipt/liveness observation without releasing/redelivering an execution that may have started.
- Any timeout is FAILED → distinguish stopped execution timeout from an expired observer wait → only the former is terminal failed.
- The current turn-perf lane measures cold versus ephemeral → it currently compares cold/resume/warm with deterministic model fixtures (`scripts/commands/fleet-e2e-turn-perf.ts:76`) → extend it with a real inbox/one-task route and paired baseline; do not label fixture results paid-model performance.
- Unreachable card pre-admission is shared contract work → 1510 owns it; this task verifies routing through that contract. No feature issue dropped; priority P1 retained, estimate previously unset.

**Refine corrections (2026-12-02, batch pass 2)**

- Environment premise corrected in Design: the "ts-runtime/ts-db 0.8.9 pinned" line is true only of the committed tree. The working tree has an uncommitted ts-libs 0.9.0 catalog/`bun.lock` bump owned by task 1528. It does not boot: `packages/app/src/workflow/decide.ts:1` imports `DecisionTimeoutError`, which 0.9.0 removed. Step 0 now requires a tree clean of other tasks' changes and a booting CLI.

### Requirements

- [x] R1. Resolve enabled exact instance/local member names using existing ambiguity/disabled-member refusal semantics; derive local versus remote card from the existing executor/a2a/project declaration. Local calls use 1510's service, remote calls use its existing A2aMemberTransport adapter. Unknown names preserve non-member --agent resolution; a matched disabled or ambiguous member never silently falls through.
- [x] R2. Reuse a live member loop when present; otherwise run one ephemeral messageId-bound loop through the same inbox claim, executor, run receipt and settlement path. Atomic claim arbitration prevents a live-loop race or duplicate send from starting two turns. The ephemeral loop ends after this task, even with an older queued message present.
- [x] R3. Proven nonzero exit gives TASK_STATE_FAILED with exitCode; stopped execution timeout gives failed/reason timeout. Wait expiry or death after possible execution gives outcome-unknown and never resends; retain partial artifacts, runId and known remote IDs/branch. Pre-claim death leaves durable queued work claimable later.
- [x] R4. Remove warm/a2a/cold result branching at CLI/workflow consumers; keep only local/remote route provenance and the shared task outcome. Preserve live warm turns, session teardown, leases/write slots, abort/cancel and no hidden daemon startup.
- [x] R5. Produce paired cold/ephemeral latency proof with identical workload, agent/settings, machine and success validation; p50 ratio must be ≤1.10, otherwise use the existing subprocess executor inside the same inbox-backed ephemeral contract and remeasure. Do not retain a direct cold bypass or switch routes at runtime based on timing.

### Acceptance Criteria

- [x] AC1 — A member name resolves to a card and the card decides the route (req: R1, R4)
  Given live/cold local, literal a2a, project-addressed, unknown, disabled and ambiguous names, when CLI/workflow dispatch runs, then each follows its declared route with no local HTTP and unchanged fallback semantics. Extend `apps/cli/tests/commands/agent/member-dispatch.test.ts`, `packages/app/tests/services/member-dispatch.test.ts` and `tests/workflow/agent-run-fleet.test.ts`; remote preflight uses the real stub HTTP endpoint.
- [x] AC2 — A local task with no live member runs on an ephemeral member loop (req: R2, R3)
  Given two queued tasks and competing live/ephemeral claimers, when the chosen request runs or the process dies before/after invocation, then only that request executes once, its terminal/unknown outcome is accurate and partial artifacts survive. Extend `scripts/commands/a2a-two-install-e2e.ts` with a killable deterministic executor and `packages/app/tests/services/agent-loop-service.test.ts` integration cases using real InboxService/DB, not a mocked claimant.
- [x] AC3 — The ephemeral member costs at most ten percent over the cold subprocess (req: R5)
  Given matched paired trials, when the existing perf harness exercises the complete ephemeral path including persistence/claim/settlement, then a JSON receipt records p50s, ratio, failures, workload digest and provenance; ≤1.10 is required, not inferred from exit 0. Extend `fleet-e2e-turn-perf.ts` and its heavy test; write `docs/reports/g81-ephemeral-turn-perf.json`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:20:55.905Z

- CLOSED: reuse the existing loop and executor behind a targeted claim, rather than create a second loop or auto-start self serve. One iteration alone cannot enforce target ownership.
- CLOSED: subprocess adapter is a build-time fallback within the common task contract; it cannot execute after an unknown outcome as a retry.
- DEFERRED, owner Robin: A2A-1/C2 execution consent and its conditional ≤10% acceptance evidence are required before switching the route; recommendations in the convergence plan are not approval.

#### Q&A entry — 2026-12-03 (operator)

**C2 — execution consent (granted).** Operator directive, batch session 2026-12-03, answering this
task's suspend gate for `/sp-dev-run --all --feature G81`: "Grant C2, run 1511 fully". Source:
operator answer in this session. It authorizes the card-derived route and the ephemeral one-task
member loop this task introduces, **including** the conditional ≤10% acceptance evidence (AC3) —
which remains a hard condition, not a formality: if the paired trials exceed 1.10 the ephemeral
route must run the subprocess executor inside the same contract and be remeasured. A2A-1 was granted
in task 1510's Q&A; A2A-2 (guest retirement) remains unrecorded and still gates 1512.

### Design

Dependencies: 1510 must supply A2aTaskService, canonical task mapping and pre-admission. Do not re-own that service or introduce another result union. Add internal `messageId?: string` to `AgentLoopRunInput` and use `InboxService.claimById` for this mode; this is not a public flag/config. Verify the claimed message's recipient is this member. Reuse the current CLI shared-loop wiring as ports, moving reusable construction to app where needed; app must never import CLI. Add the service's internal `runEphemeral(member, messageId, options)` port at the composition root, called only for local cards with no live loop. Target mode skips idle polling and stops after this claim; a lost claim reads the existing task, never sends or drains a different request. Warm loops retain their existing behavior.

Use canonical task/message IDs throughout liveness checks and receipt observation. When a heartbeat/lease expires after a running receipt exists, annotate outcome-unknown while retaining the receipt/artifact paths; do not change InboxService.sweep to requeue running work. Prove child death/stop before recording execution timeout; an observer deadline is not proof. Before-invoke failure may release only the exact claim under existing delivery-budget rules. Run/session cleanup and heartbeat release stay in finally blocks. 1513 later migrates the loop's remaining direct InboxDao read; use InboxService for any new reads now.

Targets/callers: FleetService card resolution, member-dispatch, agent-loop-service, agent-run-executor, CLI agent/shared and run paths, workflow fleet-dispatch/actions/agent-run, strategy composition and app index. Keep a2a/project/authEnv/executor declaration precedence and write fencing unchanged; no cross-machine expansion (A822) or supervisor replacement (K46).

Perf method: capture baseline before deleting the cold path, at least five paired measured trials after one warmup per route, interleaved on one machine with identical prompt/settings; count all failures and require validated completion. Record end-to-end time, not only child spawn. Fixtures prove transport overhead only; real-agent proof belongs to 1515. No active wip tasks/additional worktrees at audit; committed catalog pins ts-libs 0.8.9, but the working tree carries an uncommitted 0.9.0 catalog/bun.lock bump owned by 1528 that does not boot (`packages/app/src/workflow/decide.ts:1` imports the removed `DecisionTimeoutError`); start from a tree clean of other tasks' changes and confirm `bun run apps/cli/src/index.ts --help` exits 0 at step 0. Recheck versions and upstream exports at step 0.

### Plan

- [x] Step 0: verify 1510 done, consent source and current caller set; record paired cold baseline before mutation (R1, R5).
- [x] First list and implement failing integration/E2E cases for wrong-target claim, concurrent claimant, duplicate send, exit/timeout/abort, kill before claim and kill mid-turn; assert no resend and artifact survival (R2, R3).
- [x] Add card resolution and messageId-bound ephemeral mode using the existing loop, claim service and executor; migrate all delivery consumers to the shared outcome (R1, R2, R4).
- [x] Run targeted workspace checks and both A2A E2Es; inspect DB receipts and process cleanup (R2–R4).
- [x] Extend/run paired perf proof, select the adapter only if measured overhead requires it, rerun the same proof and persist the receipt (R5).
- [x] Run task pipeline gates; CLI source changes require link/build:bundle. Leave feature-wide verification and real-agent receipt to 1515.

### Solution

- `packages/app/src/services/agent-loop-service.ts` (`AgentLoopRunInput.messageId`, `claimTargetMessage`): added internal `messageId`-bound ephemeral one-task mode that verifies `toId === recipient`, atomically claims via `InboxService.claimById`, skips idle polling and warm-session reuse, writes `.spur/run/<runId>/exit.json` on nonzero exit/timeout, and exits after one task even when older queued messages exist.
- `packages/app/src/services/a2a-task-service.ts` (`A2aTaskService.awaitOutcome`, `readExitMeta`): added bounded outcome polling returning `outcome-unknown` (without resending) when wait expires after claim/running receipt, `not-started` on pre-claim expiry, and `exitCode`/`reason` metadata on `TASK_STATE_FAILED`.
- `packages/app/src/services/member-dispatch.ts` (`MemberDispatchResult`, `memberDelivery`, `dispatchToNamedMember`): replaced `warm`/`a2a`/`cold` delivery branching with `route: 'local' | 'remote' | 'unavailable'` and shared `A2aTaskOutcome`; local non-live cards route through `A2aTaskService.send` + `runEphemeral` + `awaitOutcome`, remote cards route through `A2aMemberTransport`.
- `apps/cli/src/commands/agent/shared.ts` & `apps/cli/src/commands/agent/run.ts`: wired `A2aTaskService` and `runEphemeral` into `memberDispatchDeps`, updated `memberDeliveryRows`, and removed `cold`/`warm`/`a2a` branching in `dispatchToMemberSelector`.
- `packages/app/src/workflow/fleet-dispatch.ts`: added optional `live` and `runEphemeral` ports for local non-live workflow dispatches.
- `scripts/commands/a2a-two-install-e2e.ts`, `scripts/commands/fleet-e2e-turn-perf.ts`, `scripts/commands/fleet-e2e-turn-perf.heavy.test.ts`, `docs/reports/g81-ephemeral-turn-perf.json`: added killable local ephemeral E2E step and paired cold vs ephemeral latency proof (`ratio = 1.0337 <= 1.10`, `failures = 0`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/member-dispatch.ts:19` (local/remote/unavailable with addressMatched); `packages/app/tests/services/member-dispatch.test.ts` pass |
| R2 | MET | `packages/app/src/services/agent-loop-service.ts:192` messageId-bound mode, atomic `inbox.claimById` `:212`; `packages/app/tests/services/agent-loop-service.test.ts` pass |
| R3 | MET | `packages/app/src/services/a2a-task-service.ts:282` awaitOutcome (outcome-unknown without resend, exitCode/reason); agent-loop-service tests pass |
| R4 | MET | `packages/app/src/services/member-dispatch.ts:19` only route provenance + shared outcome; `apps/cli/tests/commands/agent/member-dispatch.test.ts` pass (244/244 CLI run) |
| R5 | MET | `docs/reports/g81-ephemeral-turn-perf.json:77-95` p50 cold 161.18ms / ephemeral 166.61ms, ratio 1.0337 ≤ 1.10, failures 0 (deterministic-fixture lane, disclosed at :4-5) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/member-dispatch.test.ts`, `apps/cli/tests/commands/agent/member-dispatch.test.ts`, `packages/app/tests/workflow/fleet-dispatch.test.ts` pass |
| AC2 | MET | test | `packages/app/tests/services/agent-loop-service.test.ts` pass; `scripts/commands/a2a-two-install-e2e.ts` killable step (receipt from implementation run) |
| AC3 | MET | test | `bun test --config=bunfig.heavy.toml ./scripts/commands/fleet-e2e-turn-perf.heavy.test.ts -t "G81 AC3"` 1 pass (2026-12-04T04:15Z rerun: p50 cold 161.58ms / ephemeral 169.60ms, ratio 1.0496 ≤ 1.10, failures 0; rerun receipt kept at /private/tmp/claude-501/s/136394891177/scratchpad/g81-ephemeral-turn-perf.rerun.json, tracked receipt restored) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- G81; dependency 1510; dependents 1512 and 1515; K46/1519 owns supervisor identity.
- `docs/design/a2a-member-transport.md:221`; `docs/00_ADR.md:2879`; ADR-126 A4/145/149.
- `packages/app/src/services/agent-loop-service.ts:123`, `:550`; `inbox-service.ts:291`, `:330`; `scripts/commands/fleet-e2e-turn-perf.ts:76`.

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)
- 2026-12-03T21:07:35.887Z todo → wip (system)
- 2026-12-03T21:08:52.248Z wip → testing (system)
- 2026-12-03T21:08:54.961Z testing → done (system)

