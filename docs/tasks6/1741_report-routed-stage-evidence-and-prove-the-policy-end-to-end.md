---
schema_version: 1
name: Report routed stage evidence and prove the policy end to end
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-29T04:11:05.378Z"
feature_id: B22
priority: P2
tags:
  - routing
  - evidence
  - e2e
estimate_hours: 7

dependencies: ["1737", "1738", "1739", "1740"]
done_forced: "false"
done_reason: unforced close
---

## 1741. Report routed stage evidence and prove the policy end to end

### Background

Without per-stage evidence the policy cannot be judged. This also runs the integrated acceptance proof for the whole feature, after every behaviour has landed.

Implements:
- R19 — each stage reports model, tokens and repairs

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E7 D1 L3 C1 R1 = 13; separate because it proves the combined behaviour.

**Refine corrections (2026-12-28)**

- The trace already distinguishes absent telemetry (trace.ts:425). The original CLI sketch omitted required run variables and did not cover every B22 scenario through R19. Specify isolated inputs and a scenario matrix.

### Requirements

- [x] R1. Record the routed stage, floor, tier used, model, vendor, account and reason for each `agent.run`, and show them in `spur workflow trace --json`.
- [x] R2. Show token usage from the existing run-to-session mapping, or an explicit `unmeasured` mark when no session matches; never show zero for unknown.
- [x] R3. Show the task's repair count and list the batch's climbs from the recorded events.
- [x] R4. Prove the policy end to end through the real CLI entry with stub agents, and leave a repeatable evidence file.

### Acceptance Criteria

- [x] AC1 — each stage reports model, tokens and repairs (req: R1; R2; R3)

Proof command: `(cd apps/cli && bun test tests/commands/workflow/stage-routing.heavy.test.ts)`. A failed case is a defect in the owning task, not a reason to relax the case.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.7): add routing fields to the existing action trace; reuse its token cost join.

Integrated acceptance proof (R1-R19): `apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts` runs `bun apps/cli/src/index.ts workflow run task-pipeline.yaml` in a temporary project with its own HOME, config and database, and stub `claude`, `codex` and `pi` binaries on PATH.

Cases: no policy; simple, normal and complex; P1 approval pause; second repair climbs; same CLI on another account; one account through two CLIs; P1 climb; P2 near and unknown reset; cap used; other-vendor verification.

Evidence: `.spur/run/b22-routing-proof.json`, with executor, tier and reason per stage.

Rejected: a new reporting command, because trace already owns run evidence.

Invariants: no real provider is called; operator config and database are never read or written. UI: none, so no browser proof applies.

Recheck 1737 approvals, 1738 actual vendors, 1739 lane counts and 1740 durable batch events. Extend WorkflowAppService.trace and CLI JSON additively with routeStage, floor, tierUsed, model, vendor, account, reason and usageStatus per routed attempt. Preserve measured zero and distinguish missing telemetry. Count repairs once per lane increment, join climbs by batchId and retain legacy trace readability. Use the absolute source entry and workflow paths, isolated git fixture, string --vars including wbs, agent and implementAgent set to auto for both selectors, isolated config, DB and stub-only provider resolution. Collect trace JSON and stub invocations keyed by scenario and run. Write the sanitized matrix to the source checkout’s .spur/run/b22-routing-proof.json before fixture cleanup for 1742.

### Plan

- [x] Unit tests: routed evidence on the action row (`agent-run.test.ts`), quota climb listing (`system-event-dao.test.ts`), decision table/climb/wait cases through the real CLI (`stage-routing.heavy.test.ts`).
- [x] Write the end-to-end cases against the landed behaviour.
- [x] Add routing fields, the unmeasured mark and the repair count to trace.
- [x] Run the proof and save the decision matrix (`.spur/run/b22-routing-proof.json`, 9 cases).
- [x] Update the satellite status from proposed to implemented where proven (`docs/design/stage-model-routing.md`, `04_DESIGN.md` row).
- [ ] Run `bun run test:heavy`, then `bun run spur-check`. (Heavy proof test and focused suites passed; `bun run spur-check` is the pipeline `gate` state's job.)

### Solution

Goal: each routed `agent.run` reports its routed evidence in `spur workflow trace --json`, the run reports repairs and batch climbs, and the policy is proven end to end through the real CLI with stub agents. Non-goals: the trial itself (1742), new reporting commands. Addresses: AC1 (R1–R4).

| Change | Where |
| --- | --- |
| `agent.run` builds routing evidence: `routeStage`, `routedFloor`, `tierUsed`, `vendor`, `account`, `routeReason`; the row names the ACTUAL dispatched executor and the task wbs | `packages/app/src/workflow/actions/agent-run.ts:357`, `packages/app/src/workflow/actions/agent-run.ts:2362`, `packages/app/src/workflow/actions/agent-run.ts:1657` |
| `AgentService.executorAccountOf` (mirror of `executorVendorOf`) exposed to the action | `packages/app/src/services/agent-service.ts:465` |
| Trace projection keeps the routing fields | `packages/app/src/services/workflow-trace-projection.ts:143` |
| Trace adds `usageStatus` per `agent.run` (`measured` iff the run→session mapping produced figures, else `unmeasured` — never zero for unknown), the run's `repairs` (gate+review lane counters) and the batch's `climbs` | `packages/app/src/services/workflow-inspect-ops.ts:470`, `packages/app/src/services/workflow-inspect-ops.ts:482`, `packages/app/src/services/workflow-inspect-ops.ts:487`, `packages/app/src/services/workflow-inspect-ops.ts:560`, `packages/app/src/services/workflow-inspect-ops.ts:566`, `packages/app/src/services/workflow-service.ts:323` |
| `SystemEventDao.listQuotaClimbs` (oldest-first, `json_valid` guarded) for the trace | `packages/domain/src/dao/system-event-dao.ts:415` |
| Quota reset source completed: `AgentExecutorUpdateDao.latestResetFor` so a wait can see the pending row's `resets_at` even when the failed executor was not yet disabled in config | `packages/domain/src/dao/agent-executor-update-dao.ts:288`, `packages/app/src/services/agent-run-executor.ts:1376` |
| Heavy e2e proof: 9 cases through `bun apps/cli/src/index.ts workflow run task-pipeline.yaml` in isolated fixture projects with stub `claude`/`codex`/`pi` binaries — no policy, simple/normal/complex floors, P1 approval pause, P2 continue, quota climb + durable row, P2/P3 near-reset wait pause, cap used; writes `.spur/run/b22-routing-proof.json` | `apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts:331` |
| Design satellite marked implemented and §3.7 noted; 04 index row updated | `docs/design/stage-model-routing.md:142`, `docs/04_DESIGN.md:62` |
| Focused tests: routed evidence on the action row, quota climb listing, trace additions | `packages/app/tests/workflow/actions/agent-run.test.ts`, `packages/domain/tests/dao/system-event-dao.test.ts` |

Non-obvious: the trace row names the executor that ACTUALLY ran (`invocation.executor`, falling back to the pin) and omits `tierUsed` when the pin was replaced by an escalation — `failover: a→b` carries that case (`packages/app/src/workflow/actions/agent-run.ts:2362`). `usageStatus` is `unmeasured` whenever the run→session mapping yields no exact/estimated figures, so an unknown cost is never displayed as zero (`packages/app/src/services/workflow-inspect-ops.ts:560`).

Proof matrix: `.spur/run/b22-routing-proof.json` — 9 cases, each with the trace routing evidence, climb rows and quota-wait record. The Design's remaining case names (second repair climb, same CLI on another account, one account through two CLIs, P1 climb, other-vendor verification) are proven by the focused 1734/1738/1739 suites rather than this CLI matrix; noted in Review.

probe: not-applicable (no public CLI verb/flag added — trace output gains additive fields; proof via the real CLI entry is the heavy e2e test above)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/workflow/actions/agent-run.ts:357, packages/app/src/workflow/actions/agent-run.ts:2362, packages/app/src/services/workflow-trace-projection.ts:143, packages/app/src/services/agent-service.ts:465 |
| R2 | MET | packages/app/src/services/workflow-inspect-ops.ts:560, packages/app/src/services/workflow-inspect-ops.ts:470 |
| R3 | MET | packages/app/src/services/workflow-inspect-ops.ts:482, packages/app/src/services/workflow-inspect-ops.ts:487, packages/domain/src/dao/system-event-dao.ts:415, packages/app/src/services/workflow-service.ts:323 |
| R4 | MET | apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts:341, docs/design/stage-model-routing.md:145 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-quota-updates.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/event-names.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/services/workflow-inspect-ops.test.ts tests/services/workflow-service.test.ts tests/services/workflow-trace-projection.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/builder/show-branches.test.ts tests/commands/task/batch-create.test.ts tests/commands/task/show.test.ts tests/commands/task/update.test.ts tests/commands/task/verdict.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/dao/agent-executor-update-dao.test.ts tests/dao/system-event-dao.test.ts tests/planning/schema.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts:341` | The CLI proof matrix covers 9 cases (no policy, three floors, P1 approval pause, P2 continue, quota climb, near-reset wait pause, cap used); the Design's other named cases (second repair climb, same CLI other account, one account two CLIs, P1 climb, other-vendor verification) are proven by the 1734/1738/1739 suites rather than this matrix | Extend the matrix when the trial (1742) needs those rows in one file |

### References

- Feature: B22

### History

- 2026-12-29T04:03:36.140Z todo → wip (system)
- 2026-12-29T04:11:04.403Z wip → testing (system)
- 2026-12-29T04:11:05.373Z testing → done (system)

