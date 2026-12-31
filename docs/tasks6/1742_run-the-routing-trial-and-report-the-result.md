---
schema_version: 1
name: Run the routing trial and report the result
status: blocked
template: standard
created_at: 2026-12-28T22:04:20.163Z
updated_at: "2026-12-31T01:24:36.960Z"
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

- [ ] R1. Get the operator's approval for the new task list, effective policy/config digest, quota budget, matching rules and price source before any run.
- [ ] R2. Run 6 to 10 real tasks with the policy and `--agent auto`, and select one comparable baseline per routed task by size, priority and complexity without replacement.
- [ ] R3. Before spending quota, confirm exact token/session telemetry for the selected executors, valid baseline matches and recorded price coverage. Estimated attribution, missing prices or unmatched comparisons make the cost decision inconclusive.
- [ ] R4. Report cost per accepted task, completion rate, repairs, climbs, retries, failed runs, exact usage coverage and unmeasured stages for both groups, with the pilot's directional limits and reproducible run IDs.
- [ ] R5. Keep the policy opt-in until the operator accepts the report; change no shipped default in this task.
- [ ] R6. Record the operator's accept, adjust or stop decision and the explicit follow-up needed if acceptance changes the default.

### Acceptance Criteria

- [ ] AC1 — a real trial precedes the default (req: R2; R4; R5)
- [ ] AC2 — the trial is frozen before quota is spent (req: R1; R3)
- [ ] AC3 — incomplete measurement is inconclusive (req: R3; R5)
- [ ] AC4 — every attempt is accounted for (req: R2; R4)
- [ ] AC5 — the operator decides the default (req: R5; R6)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T04:13:45.935Z

- Approved 2026-12-29: the 6-task cohort (1722, 1743, 1744, 1745, 1746, 1747), the shipped default `agent.routing` policy snapshot, without-replacement baseline matching and the frozen measurement rules in `.spur/run/1742-question.md`. Execution with `--agent auto` is deferred to a separate scheduled session; no shipped default changes until the operator accepts the report. Transcript: `.spur/run/1742-escalation.md`.

#### Q&A entry — 2026-12-30T03:54:18.829Z

- Moved from B22 to B23 and returned to backlog on 2026-12-29 at the operator's request. The approved list (1722 and 1748–1752) can no longer be used: 1748–1752 are being built in another session without the routing policy.
- 1722 is the only routed task completed: `done` on its third attempt (runs `9630faca-3a26-4cec-a489-af8bf566787d`, `187d64cb-3608-415e-a4a9-b3d12581ecc7`, `bc4571a8-9873-4ff6-b81f-62181bc3c9a9`). All three attempts count toward its cost.
- Resuming needs a new list of 6–10 open tasks and the operator's approval of that list and its quota spend. The approved policy values, manifest and run logs are kept locally in `.spur/run/trial-1742/`.

### Design

Use existing history analytics and workflow trace evidence, then write `docs/reports/<date>-stage-routing-trial.md`. Freeze the cohort, policy/config digest, baseline run IDs, matching rules, quota budget and price source before execution. Require exact usage attribution for the cost comparison, because estimated attribution is insufficient. Count every attempted task and retry in cost, define accepted as verified done, and report repairs and climbs separately. Treat six to ten tasks as directional pilot evidence with explicit limits. If evidence is incomplete or completion is lower, retain opt-in and record the operator's accept, adjust or stop decision plus any default-change follow-up. Synthetic tasks and source-code changes are out of scope.

Match each task without replacement within one authorized project by work type, priority, complexity and nearest estimate in hours. Disclose defaulted values. Recheck task 1741's trace fields and proof matrix. A measured flag alone does not establish complete exact usage. Verify stage ownership, model identity and price coverage, including cache accounting.

For each cohort count every attempted task once. Completion = verified done / attempted. Cost per accepted task = total cost of all attempts (including abandoned and failed attempts) / verified done. Report elapsed time too. Missing usage, missing prices, unmatched tasks or zero accepted tasks make the cost decision inconclusive.

Apply B23’s pilot and decision rules in order. Before spending quota, freeze the project, elapsed-time limit and savings thresholds with the operator. Record operator interventions in both groups. Preserve the ten-task cap and seek separate approval for any extension. At each substantial batch record readiness in the task Q&A. After two missed batches, apply B23’s reassessment and retirement rules.

### Plan

- [ ] Once at least six suitable open tasks exist, run measurement preflight, propose the task list, baseline, policy/config digest, price source and quota budget, then ask the operator for approval. The 2026-12-29 cohort is invalid and cannot be reused.
- [ ] Run the approved tasks serially or in an isolated batch, retain every routed run ID and include retries, failures, repairs and climbs.
- [ ] In the dated report include per-run trace references, exact-usage coverage, model totals, cohort denominators, exclusions, price source and calculations. Recompute both groups from the listed IDs and label the result directional. Stop at ten routed tasks and disclose any shortfall below six.
- [ ] Ask the operator to accept, adjust or stop. Record the answer and any explicit follow-up for changing the shipped default.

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

