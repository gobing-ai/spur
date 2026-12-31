---
schema_version: 1
id: "B23"
name: "Stage routing trial and default decision"
status: backlog
priority: P2
tags: []
created_at: "2026-12-30T03:54:00.443Z"
updated_at: "2026-12-31T01:24:36.832Z"
---

# B23: Stage routing trial and default decision

## Goal

Decide from real, comparable runs whether the stage-based model routing policy (B22) lowers cost per accepted task without lowering completion, so it becomes the default only on evidence the operator accepts.

## Scope

**In:**

- An operator-approved list of 6–10 open, real tasks, the effective `agent.routing` policy snapshot and a comparable baseline cohort, all frozen before any run.
- A preflight check that selected executors have exact token/session telemetry and that baseline matches and price sources are available before quota is spent.
- Running the approved tasks with `agent.routing` enabled and `--agent auto`, retaining every run ID, retry, repair and quota climb.
- A dated report under `docs/reports/` with per-run provenance, cohort denominators, completion, repairs, climbs, exact usage coverage, cost per accepted task and sample limits.
- The operator's explicit accept, adjust or stop decision and the handoff needed if the policy is accepted as the default.

**Out:**

- Changes to the routing policy's behavior, which B22 owns.
- Synthetic tasks, estimated token usage, or money figures without a recorded price source.
- Making the policy the default before the operator accepts the report.

**Start condition:** at least six suitable open tasks exist that no other session is running and the measurement preflight passes.

### Pilot and decision rules

Use Spur or one authorized downstream project managed with Spur. Match routed tasks to historical tasks from the same project by work type, priority, complexity and nearest estimated effort. Never pool projects. Aim for ten tasks (three simple, four normal, three complex) when the natural workload permits. Freeze an acceptable elapsed-time limit with the operator before execution. Report operator interventions alongside repairs and escalations.

Calculate savings as 100 × (baseline cost per accepted task − routed cost per accepted task) / baseline cost per accepted task. Apply the first matching rule.

| Condition | Recommendation |
| --- | --- |
| Fewer than six attempts, incomplete evidence, zero accepted tasks in either group or zero baseline cost | Inconclusive. Retain opt-in. |
| Lower completion or elapsed time beyond the agreed limit | Retain opt-in and review the policy. |
| Savings ≥ 20% | Recommend adoption for operator approval. |
| Savings ≥ 10% and < 20% | Retain opt-in and propose a separately approved extension. |
| Savings < 10%, including a cost increase | Retain opt-in. Reject adoption if cost increased. |

These are pilot decision thresholds. They do not establish statistical significance or authorize a default change.

### Reassessment and retirement

Review readiness at each substantial development batch. After two such batches without a viable trial, ask the operator whether default adoption remains a goal. If measurement remains unreliable and further investigation is unjustified, record an inconclusive outcome. If the operator abandons default adoption, cancel B23 and its outstanding task with a recorded rationale. Neither elapsed time nor a missed batch automatically closes the feature. B23 does not block releases.

## Acceptance Criteria

```gherkin
Feature: Stage routing trial and default decision

  @core
  Scenario: R1 — a real trial precedes the default
    Given 6 to 10 real tasks attempted under the policy and a comparable baseline
    When the trial report is produced
    Then it compares cost per accepted task, completion rate, elapsed time, repairs and climbs, and the policy stays opt-in until the operator accepts it

  @core
  Scenario: R2 — the trial is frozen before quota is spent
    Given a new cohort has at least six suitable open tasks
    When the trial is approved
    Then the task list, policy/config digest, baseline run IDs, matching rules, quota budget and price source are recorded before any routed run starts

  @core
  Scenario: R3 — incomplete measurement is inconclusive
    Given a routed or baseline run lacks exact usage, a price source or a valid baseline match
    When the report is calculated
    Then the missing evidence is disclosed and no cost-based default recommendation is made

  @core
  Scenario: R4 — every attempt is accounted for
    Given the approved trial runs
    When the report is produced
    Then every attempted task, retry, failed run, repair, escalation and climb is counted with reproducible run IDs

  @core
  Scenario: R5 — the operator decides the default
    Given the report includes both cohort results and its limits
    When the operator accepts, adjusts or stops the policy
    Then that decision and any follow-up policy change are recorded, and the shipped default remains unchanged until acceptance
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1742 | Run the routing trial and report the result | blocked |
<!-- END AUTO-GENERATED -->

## Notes

B22's stub-based proof establishes routing mechanics but cannot establish real quality, rework or cost. The previous approved cohort is invalid because most tasks ran outside the policy; only task 1722 completed under routing and its usage is incomplete. Keep B23 backlog/blocked until a fresh cohort and quota approval exist. A `measured` trace status alone is insufficient for the cost decision when attribution is estimated, so the report must require exact usage, a recorded price source and valid baseline matches. Six to ten tasks provide directional pilot evidence and must be labeled with their limits. An accepted decision needs an explicit follow-up handoff for changing the default.

## History
