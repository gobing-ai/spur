---
schema_version: 1
name: Run the routing trial and report the result
status: blocked
template: standard
created_at: 2026-12-28T22:04:20.163Z
updated_at: "2026-12-30T03:54:37.211Z"
feature_id: B23
priority: P2
tags:
  - routing
  - trial
estimate_hours: 4

dependencies: ["1741"]
---

## 1742. Run the routing trial and report the result

### Background

The policy may cost more than it saves if weaker coders cause rework. A trial on real tasks decides whether it becomes the default.

Implements:
- R1 — a real trial precedes the default

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E4 D1 L1 C1 R1 = 8; separate because it spends real quota and ends in an operator decision.

**Refine corrections (2026-12-28)**

- A lower cost per accepted task cannot be inferred from missing usage or unmatched tasks. B23 R1 requires a real approved comparison. Freeze matching and measurement rules before execution.

### Requirements

- [ ] R1. Get the operator's approval for the task list and the policy values before any run.
- [ ] R2. Run 6 to 10 real tasks with the policy and `--agent auto`, and select a comparable baseline by size, priority and complexity.
- [ ] R3. Report cost per accepted task, completion rate, repairs, climbs and unmeasured stages for both groups, with the sample's limits.
- [ ] R4. Keep the policy opt-in until the operator accepts the report; change no shipped default in this task.

### Acceptance Criteria

- [ ] AC1 — a real trial precedes the default (req: R1; R2; R3; R4)

The report must list the run IDs so that every figure can be reproduced.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T04:13:45.935Z

- Approved 2026-12-29: the 6-task cohort (1722, 1743, 1744, 1745, 1746, 1747), the shipped default `agent.routing` policy snapshot, without-replacement baseline matching and the frozen measurement rules in `.spur/run/1742-question.md`. Execution with `--agent auto` is deferred to a separate scheduled session; no shipped default changes until the operator accepts the report. Transcript: `.spur/run/1742-escalation.md`.

#### Q&A entry — 2026-12-30T03:54:18.829Z

- Moved from B22 to B23 and returned to backlog on 2026-12-29 at the operator's request. The approved list (1722 and 1748–1752) can no longer be used: 1748–1752 are being built in another session without the routing policy.
- 1722 is the only routed task completed: `done` on its third attempt (runs `9630faca-3a26-4cec-a489-af8bf566787d`, `187d64cb-3608-415e-a4a9-b3d12581ecc7`, `bc4571a8-9873-4ff6-b81f-62181bc3c9a9`). All three attempts count toward its cost.
- Resuming needs a new list of 6–10 open tasks and the operator's approval of that list and its quota spend. The approved policy values, manifest and run logs are kept locally in `.spur/run/trial-1742/`.

### Design

Approach: use existing history analytics and the trace evidence; write `docs/reports/<date>-stage-routing-trial.md`.

Decision rule: for complete comparable measurements recommend the default only if completion is not lower than the baseline and cost per accepted task is lower. Otherwise recommend specific policy changes.

Rejected: synthetic tasks, because they do not show real rework.

Invariants: abandoned and failed runs count in the cost; tokens are reported per model and are not converted to money unless a price source is recorded; missing usage is stated, not estimated.

`mutationPolicy: none` for source code: the report is the deliverable. Execution budget: 10 routed tasks.

Recheck 1741 trace fields and proof matrix. Freeze the approved cohort, policy snapshot, price source and baseline run IDs before spending quota. Match one historical task per routed task by priority, complexity and nearest estimate in hours without replacement. Disclose defaults and missing matches. Define accepted as verified done. Count all approved attempted tasks once, include every retry in total cost and divide by accepted count. Completion is accepted divided by attempted. Report repairs, quota climbs and unmeasured stages separately for each cohort. With missing prices, incomplete usage, unmatched comparisons or zero accepted tasks mark the cost decision inconclusive and retain opt-in. Approval and acceptance belong to the operator.

### Plan

- [ ] Once at least six suitable open tasks exist, propose the task list, baseline and policy values, then ask the operator. (The 2026-12-29 approval covered a list that can no longer be used; see Q&A.)
- [ ] Run the approved tasks and keep their run IDs.
- [ ] In the dated report include per-run trace references, model totals, cohort denominators, exclusions and calculations. Recompute both groups from the listed IDs and check the decision rule before requesting acceptance. Stop at ten routed tasks and disclose any shortfall below six.
- [ ] Ask the operator to accept, adjust or stop, and record the answer.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T04:12:29.330Z todo → wip (system)
- 2026-12-30T03:54:37.211Z wip → blocked (system)

