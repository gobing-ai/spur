---
schema_version: 1
name: Raise the repair tier after one same-tier attempt
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-28T22:26:30.446Z"
feature_id: B22
priority: P2
tags:
  - routing
  - repair
estimate_hours: 4

dependencies: ["1736"]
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

- [ ] R1. Count repairs as the sum of the gate-lane and review-lane attempts.
- [ ] R2. Keep the coder's tier for the first `repair.same_tier` repairs, then use the higher of that tier and `repair.then`.
- [ ] R3. When a repair needs a higher tier, replace the pin and start a fresh session that receives the gate log and findings.
- [ ] R4. Keep an explicit coder pin and the existing attempt limits unchanged.

### Acceptance Criteria

- [ ] AC1 — repair climbs after one same-tier attempt (req: R1; R2; R3; R4)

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

1. In task-pipeline-gate-bounds-and-lint-retry.test.ts verify counter order and caps. In packages/app/tests/workflow/actions/agent-run.test.ts assert tiers, pin persistence, evidence and session behavior for mixed lanes, same_tier zero, explicit pins and an already stronger coder.
2. Write a failing pipeline check: capable-1 coder, two failed gates, expected tiers capable-1 then capable-2.
3. Add a mixed-lane check: one gate repair, then one review repair.
4. Implement the floor comparison and fresh-session handoff.
5. Run the pipeline and `agent.run` suites, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
