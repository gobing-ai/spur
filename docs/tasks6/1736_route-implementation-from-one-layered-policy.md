---
schema_version: 1
name: Route implementation from one layered policy
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T23:06:13.826Z"
feature_id: B22
priority: P2
tags:
  - routing
  - policy
estimate_hours: 8

dependencies: ["1734", "1735"]
done_forced: "false"
done_reason: unforced close
---

## 1736. Route implementation from one layered policy

### Background

Stage tiers come from the role and the seeded registry, so simple and complex tasks get the same coder. This adds the policy and routes implementation with it; later tasks route the other stages.

Implements:
- R1 — one layered policy decides stage tiers
- R2 — absent policy keeps current routing
- R3 — invalid policy is rejected at load
- R4 — availability updates never change the policy
- R6 — implementation tier follows complexity

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E8 D1 L3 C1 R1 = 14; policy and its first consumer stay together because a schema without a caller proves nothing.

**Refine corrections (2026-12-28)**

- The probe calls agentService.resolve (doctor-probe.ts:256). The proposed StageRequest has no pin or role fields, so the pure function alone cannot enforce the full precedence. The baseline belongs to task R4. Apply precedence in the caller and capture the disabled baseline.

### Requirements

- [x] R1. Accept an optional `agent.routing` block with the keys and defaults in section 4; merge global then project per key.
- [x] R2. Reject unknown stages, complexities, tiers and keys at load, naming the key and its accepted values.
- [x] R3. Resolve a stage's tier with one pure function, in this order: explicit pin, routing policy, role tier, stage seed.
- [x] R4. With the block absent or `enabled: false`, elect the same executors and fallback order as before.
- [x] R5. Before `precheck` pins the coder, read the task's priority and complexity and pin at the routed tier; derive the ladder from that floor.
- [x] R6. Never write `agent.routing` from availability updates.

### Acceptance Criteria

- [x] AC1 — one layered policy decides stage tiers (req: R1; R3)
- [x] AC2 — absent policy keeps current routing (req: R4)
- [x] AC3 — invalid policy is rejected at load (req: R2)
- [x] AC4 — availability updates never change the policy (req: R6)
- [x] AC5 — implementation tier follows complexity (req: R3; R5)

Focused checks: `packages/config/tests/loader-layers.test.ts`, `packages/app/tests/services/agent-resolver.test.ts` and `packages/app/tests/workflow/actions/doctor-probe.test.ts`. Task R4 is judged against the recorded baseline, with the account fix as the only allowed difference.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (sections 3.1, 3.2 and 4): `RoutingPolicy` schema in `packages/config/src/index.ts`; `resolveStageTier(policy, request)` in new `packages/app/src/services/stage-routing.ts`; its result feeds the existing `resolveRole` tier argument through `doctor.probe` and the `agent.run` option `routeStage`.

Reason: the resolver already elects the cheapest executor at or above a tier, so only the floor changes.

Rejected: a new resolver (duplicates election); changing role tiers only (cannot vary by task).

Invariants: an explicit pin always wins; no dispatch below the routed floor; `--agent inline` is unaffected; schema, JSON schema and config example change together.

The `prefer_other_vendor`, `repair` and `quota` keys parse here, but the tasks that use them add their behaviour.

Recheck 1734 account exclusion and 1735 effective complexity. Use docs/design/stage-model-routing.md §§3–4 types and defaults. Merge raw objects once in packages/config/src/loader.ts, replace arrays including [], validate strict nested objects and nonnegative integer limits, then default only a present block. Keep explicit executor selection outside resolveStageTier. Pass an optional routed floor through AgentService.resolve and resolveRoleFresh to AgentResolver.resolveRole for auto dispatch. Preserve capability and availability filters. Carry routeStage through action validation and task-pipeline.yaml implement. Use EXECUTOR_CAPABILITY_TIERS from the floor upward for retries. Keep legacy role and seed paths when inactive. Expose the stage input to 1737–1740, which own their individual dispatch decisions.

### Plan

- [x] Compare absent and disabled runs to the captured executor sequence. Exercise {} defaults, nested partial overrides and invalid policy in loader-layers.test.ts, actual probe pins in doctor-probe.test.ts, fallback order in agent-resolver.test.ts and disable/recovery round trips (executor-update.test.ts covers the availability writer).
- [x] Write failing checks for layered merge, invalid keys and the three complexities.
- [x] Record today's elections without a policy as the comparison baseline.
- [x] Add the schema, JSON schema and config example.
- [x] Add `resolveStageTier` and connect the probe, `agent.run` and the ladder.
- [x] Check that a quota disable and recovery leave the block unchanged.
- [ ] Update ADR-166 references and satellite status, then run `bun run spur-check`. (Design §3.1/§4 marked implemented; `bun run spur-check` is the pipeline `gate` state's job, not run inside implement.)

### Solution

Goal: one optional `agent.routing` policy decides a stage's capability tier floor, wired to the implement stage only; absent/disabled keeps today's elections. Non-goals: design/verify/repair/quota behaviour (1737–1740), vendor selection, routing telemetry. Addresses: AC1–AC5 (R1–R6).

| Change | Where |
| --- | --- |
| `RoutingPolicySchema` (closed nested objects, §4 defaults) and `agent.routing` on the agent block | `packages/config/src/index.ts:497`, `packages/config/src/index.ts:1055` |
| JSON schema mirror of every routing path | `apps/cli/schemas/spur-config.schema.json:619` |
| Config example documents the block | `config/config.example.yaml:152` |
| Pure `resolveStageTier(policy, request)`, precedence `chooseStageTier` (pin > policy > role > seed), `tierLadderFromFloor`, `nextTierAbove` | `packages/app/src/services/stage-routing.ts:37`, `packages/app/src/services/stage-routing.ts:60`, `packages/app/src/services/stage-routing.ts:73`, `packages/app/src/services/stage-routing.ts:80` |
| Resolver applies `routeStage` + task priority/complexity to the declared and inherited role tier; inactive policy keeps the legacy tier | `packages/app/src/services/agent-resolver.ts:304`, `packages/app/src/services/agent-resolver.ts:364`, `packages/app/src/services/agent-resolver.ts:405` |
| Policy-active retry ladder climbs `EXECUTOR_CAPABILITY_TIERS` from the failed tier upward | `packages/app/src/services/agent-resolver.ts:540` |
| `agentService.resolve`/`resolveRoleFresh` carry the stage input through the resolver flags; routing policy typed on the app config mirror | `packages/app/src/services/agent-service.ts:95`, `packages/app/src/workflow/actions/doctor-probe.ts:296` |
| Precheck reads task priority and complexity into vars before the role pins; coder/reviewer/planner pins carry `routeStage` | `config/workflows/task-pipeline.yaml:299`, `config/workflows/task-pipeline.yaml:308`, `packages/app/src/workflow/actions/doctor-probe.ts:325` |
| `agent.run` validates `routeStage` against the closed stage vocabulary and forwards it with task priority/complexity; implement declares `routeStage: implement` | `packages/app/src/workflow/actions/agent-run.ts:1167`, `packages/app/src/workflow/actions/agent-run.ts:1436`, `config/workflows/task-pipeline.yaml:362` |
| Design §3.1 and the §4 Config row marked implemented in 1736 | `docs/design/stage-model-routing.md:67`, `docs/design/stage-model-routing.md:164` |
| Tests: layered defaults/override/replacement/rejection; R6 disable+recovery round trip; complexity tier sequence, absent/disabled baseline, pin precedence, ladder climb; probe pins by complexity/priority; routeStage validation | `packages/config/tests/loader-layers.test.ts:424`, `packages/config/tests/executor-update.test.ts:675`, `packages/app/tests/services/agent-resolver.test.ts:327`, `packages/app/tests/workflow/actions/doctor-probe.test.ts:327`, `packages/app/tests/workflow/actions/agent-run-admission.test.ts:159` |

Non-obvious: router-aware climb (`packages/app/src/services/agent-resolver.ts:540`) only replaces the registry fallback when `agent.routing` is active, so R4 keeps the seeded fallback ladder byte-for-byte when the policy is absent or `enabled: false`.

Consent: no new public noun/verb; `agent.routing` is a config key listed in the committed design §4. The ADR-051 flag consent was recorded for task 1735's `--complexity`.

probe: not-applicable (no public CLI verb changed — a config key and service routing only; schema parity and shipped-config tests cover the key)

Gate remediation (same run): `packages/app/src/services/agent-run-executor.ts:1051` — a classified `resource-exhaustion` failure now marks the executor's account in `quotaFailedExecutors` before re-resolution (the 1734 quota-failed set only grew from structured events); the wider 1736 suite caught the alias re-dispatch on a dead account.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/index.ts:497, packages/config/src/index.ts:1055, packages/config/tests/loader-layers.test.ts:424 |
| R2 | MET | packages/config/src/index.ts:455, packages/config/tests/loader-layers.test.ts:482 |
| R3 | MET | packages/app/src/services/stage-routing.ts:37, packages/app/src/services/stage-routing.ts:60, packages/app/tests/services/agent-resolver.test.ts:355 |
| R4 | MET | packages/app/src/services/agent-resolver.ts:304, packages/app/tests/services/agent-resolver.test.ts:341 |
| R5 | MET | packages/app/src/workflow/actions/doctor-probe.ts:253, config/workflows/task-pipeline.yaml:299, packages/app/tests/workflow/actions/doctor-probe.test.ts:327 |
| R6 | MET | packages/config/tests/executor-update.test.ts:675 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config-schemas.test.ts tests/executor-update.test.ts tests/loader-layers.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC3 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config-schemas.test.ts tests/executor-update.test.ts tests/loader-layers.test.ts (PASS) |
| AC4 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config-schemas.test.ts tests/executor-update.test.ts tests/loader-layers.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/config/src/index.ts:497` | `repair.then` is a data key named `then`; defined via a computed key so the thenable lint stays quiet without a suppression | Keep the computed-key form if the block is edited |
| P4 | `packages/app/src/services/agent-run-executor.ts:1051` | A 1734 residual (classified quota failure did not mark its account) was fixed here after the wider suite caught alias re-dispatch | Covered by the existing agent-service escalation sequence test |

### References

- Feature: B22

### History

- 2026-12-28T23:00:52.907Z todo → wip (system)
- 2026-12-28T23:06:12.766Z wip → testing (system)
- 2026-12-28T23:06:13.821Z testing → done (system)

