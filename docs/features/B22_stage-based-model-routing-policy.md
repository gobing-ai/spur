---
schema_version: 1
id: "B22"
name: "Stage-based model routing policy"
status: active
priority: P2
tags: []
created_at: "2026-12-28T21:54:59.699Z"
updated_at: "2026-12-28T22:41:06.755Z"
---

# B22: Stage-based model routing policy

## Goal

One operator-edited `agent.routing` policy decides which capability tier designs, implements, verifies and repairs each piece of work, by scope, complexity and priority, so strong models are spent on design and verification while cheaper models code, and quota exhaustion never silently weakens design or verification.

## Scope

**In:**

- An optional `agent.routing` block in the existing agent configuration, layered global (`~/.config/spur/config.yaml`) then project (`.spur/config.yaml`), and separate from Spur-maintained quota availability. Without it, current behaviour is unchanged.
- Design tier by scope: capable-3 for features, capable-2 for tasks.
- Implementation tier by complexity: simple is standard, normal is capable-1, complex is capable-2.
- Verification in a fresh session at capable-2, or capable-3 for P0/P1, preferring a different vendor from the implementer.
- Operator approval of the design before coding for features and P0/P1 tasks; automatic for the rest.
- Task complexity recorded during design, with a per-task override.
- One same-tier repair, then escalation to capable-2.
- Quota exhaustion: try the same tier first; coding then climbs. P0/P1 climb automatically; P2/P3 wait if the reset is under an hour away, and otherwise, or when the reset time is unknown, climb. Design and verification wait or ask and never downgrade.
- A record of every climb and a per-batch climb cap.
- Quota failover that excludes executors by provider account instead of CLI binary.
- The policy as the source of stage tiers, replacing the hardcoded values for configured stages.
- Per-stage model, token and repair evidence, and a trial on 6–10 real tasks before the policy becomes the default.

**Out:**

- An A2A mesh between agents, a new scheduler, and parallel lanes.
- A learned or model-based router.
- New public `spur` nouns or verbs.
- Making the policy the default before the operator accepts the trial result.

## Acceptance Criteria

```gherkin
Feature: Stage-based model routing policy

  @core
  Scenario: R1 — one layered policy decides stage tiers
    # covers: I1, I2, I12
    Given a global agent.routing policy and a project policy that overrides one stage
    When Spur resolves the tier for each stage in that project
    Then the overridden stage uses the project value and every other stage uses the global value

  @core
  Scenario: R2 — absent policy keeps current routing
    # covers: I2, I12
    Given a configuration without agent.routing
    When each stage is resolved
    Then the elected executor and fallback order match the behaviour before this feature, except that quota failover excludes by provider account

  @core
  Scenario: R3 — invalid policy is rejected at load
    # covers: I2
    Given an agent.routing policy with an unknown stage, complexity or tier
    When the configuration is loaded
    Then loading fails and names the offending key and its accepted values

  @core
  Scenario: R4 — availability updates never change the policy
    # covers: I2
    Given an operator-written agent.routing policy
    When Spur records an executor as quota exhausted and later as recovered
    Then the agent.routing content is unchanged

  @core
  Scenario: R5 — design tier follows scope
    # covers: I3
    Given the policy maps feature design to capable-3 and task design to capable-2
    When a feature design and a task design are dispatched
    Then each is routed at or above its configured tier

  @core
  Scenario: R6 — implementation tier follows complexity
    # covers: I4
    Given simple, normal and complex tasks under the default policy values
    When their implementation is dispatched with automatic executor selection
    Then they are routed from standard, capable-1 and capable-2 respectively

  @core
  Scenario: R7 — verification uses a fresh strong session
    # covers: I5
    Given a P2 task and a P0 task with completed implementation
    When verification is dispatched
    Then each runs in a new session, the P2 task at capable-2 or above and the P0 task at capable-3

  @core
  Scenario: R8 — verification prefers another vendor
    # covers: I5
    Given eligible verifiers from the implementer's vendor and from another vendor
    When verification is dispatched
    Then the other vendor is chosen, and the same vendor is used with a recorded reason only when no other is available

  @core
  Scenario: R9 — design approval precedes important coding
    # covers: I6
    Given a P1 task whose design has no operator approval
    When its pipeline reaches implementation
    Then the run pauses for the operator and starts no coding until the design is approved

  @core
  Scenario: R10 — lower-priority designs proceed automatically
    # covers: I6
    Given a P2 task with a design that passes its checks
    When its pipeline reaches implementation
    Then coding starts without an operator pause

  @core
  Scenario: R11 — design records task complexity
    # covers: I7
    Given a task being designed
    When its design is completed
    Then the task carries one of simple, normal or complex and an operator can override it for that task

  @core
  Scenario: R12 — repair climbs after one same-tier attempt
    # covers: I8
    Given a capable-1 implementation whose quality gate fails twice
    When the pipeline repairs it
    Then the first repair stays at capable-1 and the second runs at capable-2

  @core
  Scenario: R13 — quota exhaustion tries the same tier first
    # covers: I9, I11
    Given an executor whose provider account is exhausted and a same-tier executor on another account using the same CLI
    When the stage is dispatched
    Then the same-tier executor on the other account is used

  @core
  Scenario: R14 — executors on the exhausted account are excluded together
    # covers: I11
    Given two executors that share one exhausted provider account through different CLIs
    When failover selects a replacement
    Then neither executor is selected

  @core
  Scenario: R15 — design and verification never downgrade on quota
    # covers: I9
    Given no available executor at or above the configured design or verification tier
    When that stage is dispatched
    Then the run waits or asks the operator and dispatches nothing at a lower tier

  @core
  Scenario: R16 — important coding climbs automatically on quota
    # covers: I9, I14
    Given a P0 or P1 task with no available executor at its implementation tier
    When implementation is dispatched and the batch climb cap has room
    Then it runs at the next available higher tier without asking the operator

  @core
  Scenario: R17 — lower-priority coding waits only for a near reset
    # covers: I9, I14
    Given a P2 or P3 task with no available executor at its implementation tier
    When the quota reset is known to be under an hour away
    Then the task waits for the reset, while a later or unknown reset lets it climb within the cap

  @core
  Scenario: R18 — climbs are recorded and capped
    # covers: I10
    Given a batch whose climb cap is already used
    When another task needs to climb
    Then it does not climb automatically, and every earlier climb is listed with its task, stage, tiers and reason

  @core
  Scenario: R19 — each stage reports model, tokens and repairs
    # covers: I13
    Given a task completed through the routed pipeline
    When its stage evidence is read
    Then each stage shows its model, token usage or an explicit unmeasured mark, and the task shows its repair count

  @core
  Scenario: R20 — a real trial precedes the default
    # covers: I13
    Given 6 to 10 real tasks completed under the policy and a comparable baseline
    When the trial report is produced
    Then it compares cost per accepted task, completion rate and repairs, and the policy stays opt-in until the operator accepts it
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1734 | Fail over on quota by provider account | testing |
| 1735 | Record task complexity with a per-task override | todo |
| 1738 | Verify on a strong tier with another vendor | todo |
| 1742 | Run the routing trial and report the result | todo |
| 1737 | Route task design and require approval for important work | todo |
| 1740 | Handle exhausted tiers with capped climbs and waits | todo |
| 1741 | Report routed stage evidence and prove the policy end to end | todo |
| 1739 | Raise the repair tier after one same-tier attempt | todo |
| 1736 | Route implementation from one layered policy | todo |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-28T22:41:06.755Z backlog → active (system)

