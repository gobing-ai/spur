---
schema_version: 1
name: Execute qualified structured prompt improvement scenarios
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.861Z
updated_at: "2026-12-04T18:48:31.886Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531"]
---

## 1533. Execute qualified structured prompt improvement scenarios

### Background

Implements: R3 — Run structured prompt experiments from a reusable profile. Depends on Resolve and persist qualified improvement profiles. Own the structured-prompt profile, candidate-content execution binding, task-output grader, protected assets and scenario E2E evidence. It can be reviewed independently of the code-latency adapter; shared-tree parallel writes remain forbidden. Premises: plugins/sp/skills/measured-improvement/SKILL.md:140 requires actual outputs rather than wording heuristics; packages/app/src/workflow/actions/measured-improvement.ts:674 uses the shared normalization/evaluation boundary; plugins/sp/skills/measured-improvement/references/best-practices.md:32 discusses final-case access limitations. Rubric: E8 D1 L2 C0 R1 = 12; one cohesive provider-independent evaluator scenario.

### Requirements

- [ ] R1. Run structured prompt experiments from a reusable profile: deliver actual candidate prompt bytes to a configured execution binding, score actual outputs against fixed expected cases, enforce hard output constraints and final validation, record executor/rubric/settings identity and report unavailable execution without fabricated scores.

### Acceptance Criteria

- [ ] AC1 — Run structured prompt experiments from a reusable profile (req: R1)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use docs/design/goal-first-measured-improvement.md section 6 and predecessor resolver identities. A self-contained adapter consumes fixed tuning/final cases, prompt targets and pinned execution/model settings; a configured binding executes the candidate using existing executor/argv ownership. The grader returns a finite declared task-accuracy fraction plus hard structural correctness, not prompt-text heuristics. Preserve candidate identity through the request and prove the installed baseline is never scored accidentally. Use deterministic provider stubs to prove wiring and a live supported binding only when available; label evidence accurately. No stored model credentials, new provider platform or hardcoded model. Rejected alternative: treating static lint or a judge's unexplained opinion as task success.

### Plan

1. Write failure-first E2E cases for candidate-byte identity, wrong/malformed outputs, missing executor/model settings, timeout, injected candidate instructions, bad control, final regression and unknown spend.
2. Implement the profile, portable adapter and actual-output grader over fixed declared cases using the existing execution protocol.
3. Bind and hash rubric/cases/settings/adapter with the resolver and execute through the unchanged bounded engine.
4. Prove generated requests contain the candidate and that hard correctness blocks a better scalar score; retain repeatable fixture receipts and disclose live-executor availability.
5. Run required task checks and review; document supported binding protocol and limits without claiming fixture proof as model-quality gain.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
