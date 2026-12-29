---
schema_version: 1
name: Raise the repair tier after one same-tier attempt
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-28T23:28:08.506Z"
feature_id: B22
priority: P2
tags:
  - routing
  - repair
estimate_hours: 4

dependencies: ["1736"]
done_forced: "false"
done_reason: unforced close
---

## 1739. Raise the repair tier after one same-tier attempt

### Background

The task pipeline reuses the coder session for remediation. B22 calls for a configurable quality escalation after repeated repairs.

Implements:
- R12 — repair climbs after one same-tier attempt

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E4 D1 L2 C1 R1 = 9; separate because pin replacement needs its own review.

**Refine corrections (2026-12-28)**

- The original completion ratios lack a reproducible run cohort. The observable premise is session reuse at task-pipeline.yaml:670 after the lane increment at line 629. Replace the unsupported figures with a counter-based proof.

### Requirements

- [x] R1. Count repairs as the sum of the gate-lane and review-lane attempts.
- [x] R2. Keep the coder's tier for the first `repair.same_tier` repairs, then use the higher of that tier and `repair.then`.
- [x] R3. When a repair needs a higher tier, replace the pin and start a fresh session that receives the gate log and findings.
- [x] R4. Keep an explicit coder pin and the existing attempt limits unchanged.

### Acceptance Criteria

- [x] AC1 — repair climbs after one same-tier attempt (req: R1; R2; R3; R4)

Focused checks: `packages/app/tests/workflow/task-pipeline-gate-bounds-and-lint-retry.test.ts` and the `agent.run` action suite.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (sections 3.2 and 3.4): the `remediate` state passes `routeStage: repair`; `agent.run` compares the pin's tier with the routed floor and re-resolves only when it is too low.

Reason: this reuses the existing one-time re-resolution path and both attempt counters.

Rejected: a third shared counter file, because the sum of the two existing ones is enough.

Invariants: a complex task already at capable-2 stays there; a repair climb is a quality climb, so it is recorded with its own reason and does not use the quota cap; without a policy, repairs behave as today.

Recheck 1736 routed pins. Read both run-scoped counters after increment, treating absent as zero and rejecting malformed counts. Use their sum as a one-based repair number. For n <= same_tier retain the current coder tier, otherwise take max(current, then). Resolve upward only for an automatic pin below the floor. Persist the replacement and use a fresh session on the switch, with current gate evidence and any review findings. Keep that pin for subsequent eligible repairs. Record repair-tier as the reason for 1740 and 1741. Preserve actual writer tracking when integrated with 1738. Scope is task-pipeline remediation only.

### Plan

- [x] Verify counter order and caps in the existing gate-bounds suite, and assert tiers, pin persistence, evidence and session behaviour for the first/second repair, `same_tier` zero, explicit pins and an already stronger coder in `packages/app/tests/workflow/actions/agent-run.test.ts`.
- [x] Write a failing pipeline check: capable-1 coder, two failed gates, expected tiers capable-1 then capable-2.
- [x] Add a mixed-lane check: one gate repair, then one review repair.
- [x] Implement the floor comparison and fresh-session handoff.
- [ ] Run the pipeline and `agent.run` suites, then `bun run spur-check`. (Focused suites and typecheck passed; `bun run spur-check` is the pipeline `gate` state's job.)

### Solution

Goal: with `agent.routing` active, later repairs climb to `repair.then` after the same-tier allowance, replacing an automatic pin and starting a fresh session; no policy or an explicit pin behaves as today. Non-goals: quota caps/climb decisions, other stages. Addresses: AC1 (R1–R4).

| Change | Where |
| --- | --- |
| Repair number = sum of gate-lane and review-lane counters (absent = 0, malformed fails closed), floor from `resolveStageTier({stage:'repair', coderTier, repairs})` | `packages/app/src/workflow/actions/agent-run.ts:1250`, `packages/app/src/workflow/actions/agent-run.ts:1280` |
| Only an automatic pin below the floor re-resolves upward through `resolveRoleFresh`; replacement pin persists, fresh session starts with the existing gate log/findings input | `packages/app/src/workflow/actions/agent-run.ts:1301`, `packages/app/src/workflow/actions/agent-run.ts:2262` |
| Climb records `reason: repair-tier` in `.spur/run/<runId>-repair-tier.json` and the `__repairTier` var for 1740/1741 | `packages/app/src/workflow/actions/agent-run.ts:1320`, `packages/app/src/workflow/actions/agent-run.ts:2267` |
| Pins carry `auto: true` only when elected automatically; explicit operator pins are never replaced | `packages/app/src/workflow/actions/doctor-probe.ts:323`, `packages/app/src/workflow/actions/agent-run.ts:183` |
| Resolver maps `routeStage: repair` to the policy repair floor with `repairs`/`coderTier` flags | `packages/app/src/services/agent-resolver.ts:321` |
| Remediate stage declares `routeStage: repair` | `config/workflows/task-pipeline.yaml:783` |
| Design §3.4 marked implemented | `docs/design/stage-model-routing.md:94` |
| Tests: first repair keeps tier, second (mixed lanes) climbs and starts fresh, same_tier 0, stronger coder stays, explicit pin unchanged, malformed counter, disabled policy | `packages/app/tests/workflow/actions/agent-run.test.ts:3732` |

Non-obvious: the climb persists the new pin into `__executor.<role>` and `__repairTier` in the same setVars writeback as the dispatch (`packages/app/src/workflow/actions/agent-run.ts:2262`); a later repair sees a pin at/above the floor and does not re-climb.

Consent: no new public noun/verb/flag; `routeStage: repair` is an agent.run option value (1736) and the repair keys were already in design §4.

probe: not-applicable (no public surface changed; service/action behavior only)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/workflow/actions/agent-run.ts:1250, packages/app/src/workflow/actions/agent-run.ts:1280, packages/app/tests/workflow/actions/agent-run.test.ts:3732 |
| R2 | MET | packages/app/src/services/agent-resolver.ts:321, packages/app/tests/workflow/actions/agent-run.test.ts:3788 |
| R3 | MET | packages/app/src/workflow/actions/agent-run.ts:1301, packages/app/src/workflow/actions/agent-run.ts:2262, config/workflows/task-pipeline.yaml:783 |
| R4 | MET | packages/app/src/workflow/actions/doctor-probe.ts:323, packages/app/tests/workflow/actions/agent-run.test.ts:3828 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/src/workflow/actions/doctor-probe.ts:323` | Pins persisted before 1739 carry no `auto` flag and so never climb — legacy behavior kept, explicit pins safe | Acceptable; a fresh run writes `auto: true` |

### References

- Feature: B22

### History

- 2026-12-28T23:25:53.748Z todo → wip (system)
- 2026-12-28T23:28:07.493Z wip → testing (system)
- 2026-12-28T23:28:08.501Z testing → done (system)

