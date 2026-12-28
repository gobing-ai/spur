---
schema_version: 1
name: Route implementation from one layered policy
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T22:26:24.714Z"
feature_id: B22
priority: P2
tags:
  - routing
  - policy
estimate_hours: 8

dependencies: ["1734", "1735"]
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

- [ ] R1. Accept an optional `agent.routing` block with the keys and defaults in section 4; merge global then project per key.
- [ ] R2. Reject unknown stages, complexities, tiers and keys at load, naming the key and its accepted values.
- [ ] R3. Resolve a stage's tier with one pure function, in this order: explicit pin, routing policy, role tier, stage seed.
- [ ] R4. With the block absent or `enabled: false`, elect the same executors and fallback order as before.
- [ ] R5. Before `precheck` pins the coder, read the task's priority and complexity and pin at the routed tier; derive the ladder from that floor.
- [ ] R6. Never write `agent.routing` from availability updates.

### Acceptance Criteria

- [ ] AC1 — one layered policy decides stage tiers (req: R1; R3)
- [ ] AC2 — absent policy keeps current routing (req: R4)
- [ ] AC3 — invalid policy is rejected at load (req: R2)
- [ ] AC4 — availability updates never change the policy (req: R6)
- [ ] AC5 — implementation tier follows complexity (req: R3; R5)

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

1. Compare absent and disabled runs to the captured executor sequence. Exercise {} defaults, nested partial overrides and invalid policy in loader-layers.test.ts, actual probe pins in doctor-probe.test.ts, fallback order in agent-resolver.test.ts and disable/recovery round trips in executor-availability.test.ts.
2. Write failing checks for layered merge, invalid keys and the three complexities.
3. Record today's elections without a policy as the comparison baseline.
4. Add the schema, JSON schema and config example.
5. Add `resolveStageTier` and connect the probe, `agent.run` and the ladder.
6. Check that a quota disable and recovery leave the block unchanged.
7. Update ADR-166 references and satellite status, then run `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
