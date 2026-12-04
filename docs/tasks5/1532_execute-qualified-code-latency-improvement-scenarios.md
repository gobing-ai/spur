---
schema_version: 1
name: Execute qualified code latency improvement scenarios
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.860Z
updated_at: "2026-12-04T18:48:31.487Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531"]
---

## 1532. Execute qualified code latency improvement scenarios

### Background

Implements: R2 — Run code latency experiments from a reusable profile. Depends on Resolve and persist qualified improvement profiles. Own the code-latency profile, self-contained adapter assets, actual callable/benchmark binding and scenario E2E evidence. Keep shared resolver behavior with its owner and preserve the existing state machine. Premises: packages/app/src/workflow/actions/measured-improvement.ts:761 refuses failing baselines; config/workflows/measured-improvement.yaml:27 initializes the existing experiment; plugins/sp/skills/measured-improvement/references/best-practices.md:21 requires repeated baseline evidence. Rubric: E8 D1 L2 C0 R1 = 12; one cohesive scenario adapter with its own real-process verification.

### Requirements

- [ ] R1. Run code latency experiments from a reusable profile: execute actual candidate code on declared representative cases, preserve hard correctness, report reproducible latency units and variation, qualify the bad control, and retain only meaningful gains that pass final validation.

### Acceptance Criteria

- [ ] AC1 — Run code latency experiments from a reusable profile (req: R1)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use docs/design/goal-first-measured-improvement.md sections 3–6 and the resolver contract from the predecessor. Provide the bundled versioned code-latency profile and a protected self-contained adapter that wraps a compatible benchmark or callable fixture binding. Pin cases, expected outputs, warmup/sampling/aggregation policy and gain thresholds in prepared evidence; report missing semantics instead of guessing. Use existing score/passed argv protocol and minimize direction; never equate test-pass count with latency. Bundle adapter content for installed CLI use, without source-checkout imports or new dependencies. Preserve the engine's calibration, attempt limits, source snapshots and final evaluator. Rejected alternative: a second timing/optimization loop.

### Plan

1. Write E2E failure cases and representative callable/benchmark fixtures first: wrong outputs, absent bindings, noisy/unqualified measurements, bad control, ties, regressions and changed final cases.
2. Implement the code-latency profile and portable adapter with explicit warmup, sampling, units, aggregation and correctness checks.
3. Materialize/hash protected adapter and fixture inputs through the resolver and execute through the existing workflow.
4. Prove baseline/control/candidate/final behavior in real processes, unchanged source and installed-bundle asset availability; retain a repeatable measurement artifact.
5. Run required checks and review; document applicability and unsupported benchmark bindings without broad performance claims.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
