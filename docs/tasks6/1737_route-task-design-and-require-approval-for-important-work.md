---
schema_version: 1
name: Route task design and require approval for important work
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T23:16:34.098Z"
feature_id: B22
priority: P2
tags:
  - routing
  - pipeline
  - approval
estimate_hours: 8

dependencies: ["1736"]
done_forced: "false"
done_reason: unforced close
---

## 1737. Route task design and require approval for important work

### Background

The task pipeline goes from precheck straight to coding, so important work can start from an unapproved design and nothing routes design to a strong model.

Implements:
- R5 — design tier follows scope
- R9 — design approval precedes important coding
- R10 — lower-priority designs proceed automatically

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E8 D1 L2 C1 R2 = 14; forced by risk, because it changes the main pipeline.

**Refine corrections (2026-12-28)**

- The transition at task-pipeline.yaml:982 runs the full precheck before coding. A missing Design must reach planning first. A rejected design also needs to bypass the completed-design shortcut. Run full validation after planning and bind approval to the reviewed digest.

### Requirements

- [x] R1. Add a `design` state between `precheck` and `implement`, active only when the policy is enabled; run it at the task design tier, and skip it on initial entry when the task arrives with a completed Design.
- [x] R2. Route the `system-design` stage of `idea-pipeline.yaml` at the feature design tier.
- [x] R3. Add a `design-approval` state that pauses when the task's priority is in `design.approve` and no approval matches the current planning digest.
- [x] R4. Do not let `profile=auto`, evidence or a model answer this gate; ask again when the design changes.
- [x] R5. Continue without a pause for other priorities once the design passes `spur task check`.

### Acceptance Criteria

- [x] AC1 — design tier follows scope (req: R1; R2)
- [x] AC2 — design approval precedes important coding (req: R3; R4)
- [x] AC3 — lower-priority designs proceed automatically (req: R5)

Focused checks: the `packages/app/tests/workflow/task-pipeline-*.test.ts` suites and `idea-pipeline-definition.test.ts`. A P1 run under `profile=auto` must still pause.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.3): two states in `config/workflows/task-pipeline.yaml`. The design state writes Design, Plan and complexity through `spur task update`. Approval is `.spur/run/<wbs>-design-approval.json`, bound with `computePlanningDigest` (`packages/app/src/services/task-readiness.ts`).

Reason: the digest already identifies the approved planning content.

Rejected: a frontmatter approval flag, because it stays set after the design changes.

Invariants: with no policy, the pipeline takes the same path as today; a rejected design returns to `design` with the feedback, bounded like the idea pipeline; shell and guard size caps (ADR-115) hold; `config/` is the source and bundled copies are generated.

After design completes, the coder pin is resolved with the recorded complexity.

Recheck 1736 routeStage and coder floor. On enabled dispatched runs keep initial safety checks, defer the final task check --precheck and definitive coder election until planning finishes. Use the task checker’s Design completeness rule. Route a missing or rejected Design to planner with scope task and carry rejection feedback through the idea workflow retry bound. Re-read complexity and run the full precheck before coding, including on the completed path. Keep approval independent of the Design skip. Bind the host decision to {wbs,digest} computed before the pause, re-read on resume and immediately before implement, atomically persist only matching explicit approval. Missing, malformed or stale records ask again. A rejection invalidates the record. Keep feature approval semantics and route only system-design with scope feature. Hand both design dispatches to 1740 and 1741.

### Plan

- [x] Exercise the policy-gated design path in `packages/app/tests/workflow/task-pipeline-design.test.ts` (states, guards, operator-only gate, digest binding, rejection bound) and check feature scope in the same suite.
- [x] Write failing pipeline checks: P1 pauses, P2 continues, no policy keeps the current path, changed design asks again.
- [x] Add the states, guards and approval record.
- [x] Route `system-design` through `routeStage` with feature scope.
- [x] Update the execution reference and the workflow design docs.
- [ ] Run workflow validation, the pipeline suites and `bun run workflow-promotion-check`, then `bun run spur-check`. (Workflow validation, the pipeline suites and promote-check passed; `bun run spur-check` is the pipeline `gate` state's job.)

### Solution

Goal: with `agent.routing` enabled, a missing task Design is planned at the task design tier and important priorities require an operator-approved design before coding; no policy keeps today's path. Non-goals: verify/repair/quota behaviour, feature-pipeline approval changes. Addresses: AC1–AC3 (R1–R5).

| Change | Where |
| --- | --- |
| `design` state between precheck and implement: planner at `routeStage: design`, full `task check --precheck`, priority/complexity re-read, coder re-pin through `doctor.probe` | `config/workflows/task-pipeline.yaml:326` |
| `design-approval` state: pre-pause digest capture, operator-only `hitl.confirm` (`decision.mode: never`), atomic approval record written only for explicit `yes` with a matching re-read digest, rejection invalidation + single-revise counter | `config/workflows/task-pipeline.yaml:377` |
| Policy-gated precheck edges (design / design-approval / legacy implement) and the gate edges (`implement` requires matching digest + `task check --precheck`; `design` retry bounded like the idea pipeline) | `config/workflows/task-pipeline.yaml:1085`, `config/workflows/task-pipeline.yaml:1108`, `config/workflows/task-pipeline.yaml:1130` |
| Routing state vars set by `doctor.probe` (`routingActive`, `designApprove` from the effective policy and task priority) | `packages/app/src/workflow/actions/doctor-probe.ts:145`, `packages/app/src/workflow/actions/doctor-probe.ts:148` |
| `AgentService.routingPolicy()` reads the fresh/constructed `agent.routing` block | `packages/app/src/services/agent-service.ts:444` |
| `routeScope` carried and validated on `agent.run`; resolver maps it to the design scope | `packages/app/src/workflow/actions/agent-run.ts:1172`, `packages/app/src/workflow/actions/agent-run.ts:1443`, `packages/app/src/services/agent-resolver.ts:310` |
| Hidden plumbing op `spur task planning-digest <wbs>` (exposes `computePlanningDigest`; exported from the app index) | `apps/cli/src/commands/task/verdict.ts:331`, `packages/app/src/index.ts:712` |
| idea-pipeline `system-design` routed at `design` / `feature` scope | `config/workflows/idea-pipeline.yaml:360`, `config/workflows/idea-pipeline.yaml:361` |
| Design §3.3 and the execution reference describe the policy-gated states | `docs/design/stage-model-routing.md:87`, `plugins/sp/skills/spur-dev/references/execution-workflow.md:198` |
| Action budget ratchet 64 → 75 with the change record | `packages/app/tests/workflow/pipeline-action-budget.test.ts:76` |
| Tests for the states, guards, operator-only gate, digest binding, rejection bound, feature scope | `packages/app/tests/workflow/task-pipeline-design.test.ts:31` |

Non-obvious: the approval record is written only when the pre-pause digest (`<wbs>-design-digest.txt`) and the freshly recomputed digest still match (`config/workflows/task-pipeline.yaml:412`); a change to the Design between pause and resume therefore leaves no record and asks again, and a `no` removes any record before returning to `design`.

Consent: no new public noun or verb; `spur task planning-digest` is registered `hidden: true` as plumbing (same shape as `task review-evidence`). `agent.routing` config keys were already in the committed design §4.

probe: not-applicable (no public CLI verb changed — hidden plumbing op and workflow/config only; covered by the pipeline and CLI suites)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/task-pipeline.yaml:326, config/workflows/task-pipeline.yaml:1085, packages/app/tests/workflow/task-pipeline-design.test.ts:31 |
| R2 | MET | config/workflows/idea-pipeline.yaml:360, packages/app/tests/workflow/task-pipeline-design.test.ts:78 |
| R3 | MET | config/workflows/task-pipeline.yaml:377, config/workflows/task-pipeline.yaml:1094 |
| R4 | MET | config/workflows/task-pipeline.yaml:400, packages/app/tests/workflow/task-pipeline-design.test.ts:54 |
| R5 | MET | config/workflows/task-pipeline.yaml:336, config/workflows/task-pipeline.yaml:1120, packages/app/tests/workflow/task-pipeline-design.test.ts:72 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/builder/show-branches.test.ts tests/commands/task/batch-create.test.ts tests/commands/task/show.test.ts tests/commands/task/update.test.ts tests/commands/task/verdict.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `config/workflows/task-pipeline.yaml:326` | The design state reuses `/sp:dev-refine $wbs` as the planner pointer, so the operator rejection feedback file is not fed into the retry prompt | Route a dedicated design planner pointer when feedback wiring is added |
| P4 | `config/workflows/task-pipeline.yaml:1130` | The approval→implement guard re-runs `task check --precheck`; a design-only change still passes only after the approved digest matches | Keep the digest + precheck pair together |

### References

- Feature: B22

### History

- 2026-12-28T23:14:11.444Z todo → wip (system)
- 2026-12-28T23:16:33.204Z wip → testing (system)
- 2026-12-28T23:16:34.094Z testing → done (system)

