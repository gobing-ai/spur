---
schema_version: 1
name: Deliver goal-first improvement entry with readiness and UX proof
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.862Z
updated_at: "2026-12-04T18:48:32.988Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531", "1532", "1533"]
---

## 1534. Deliver goal-first improvement entry with readiness and UX proof

### Background

Implements: R4 — Prepare and execute a qualified goal without a contract; R5 — Preserve explicit contracts custom evaluators and replay; R6 — Prove preparation readiness and user effort honestly. Depends on all three earlier slices. Own the thin command/skill goal/profile grammar, deterministic preparation action and workflow routing, concise summaries, compatibility integration, readiness outcomes and repeatable user-flow dogfood. These belong together because they share one user-entry/state-machine review context. Premises: plugins/sp/commands/dev-improve.md:34 delegates to the skill; config/workflows/measured-improvement.yaml:12 currently requires a contractPath; packages/app/src/workflow/actions/measured-improvement.ts:761 enforces passing baseline; plugins/sp/skills/measured-improvement/references/contract-guide.md:9 separates intent from executable contract fields. Rubric: E8 D1 L3 C1 R1 = 14; one cohesive entry-point deliverable, not separate command/docs/testing chores.

### Requirements

- [ ] R1. Prepare and execute a qualified goal without a contract using managed artifacts, a concise resolved summary and the existing bounded workflow without routine confirmation for unambiguous authorized intent.
- [ ] R2. Preserve explicit contracts custom evaluators and replay: keep JSON/YAML and custom argv semantics, reject conflicting input modes and frozen drift, preserve source and separate normal adoption gates.
- [ ] R3. Prove preparation readiness and user effort honestly: request only consequential missing facts, disclose unavailable/invalid/repair-required outcomes, start no candidate before qualification and no hidden extra model calls, and record reduced manual work against fixed manual-contract fixtures.

### Acceptance Criteria

- [ ] AC1 — Prepare and execute a qualified goal without a contract (req: R1)
- [ ] AC2 — Preserve explicit contracts custom evaluators and replay (req: R2)
- [ ] AC3 — Prove preparation readiness and user effort honestly (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use docs/design/goal-first-measured-improvement.md sections 4–7. Extend the existing thin command and fat skill with mutually exclusive positional goal, --profile and --contract semantic modes plus optional --target bindings. Preserve existing executor/resume/dry-run behavior and private edit-stage routing. Existing workflow vars carry typed preparation data into the application action; do not interpolate executable content or duplicate the experiment graph. Keep contract-only callers backward compatible. A managed prepared contract becomes engine input, while baseline/control execution remains visible and admitted through existing bounds. A failing baseline reports repair-required; unmeasurable goals produce needs-input/unavailable rather than invented scoring. Current host goal framing is not described as free model inference. No new public spur verb, hidden scheduler, SIM trial writes or automatic adoption. Rejected alternatives: mandatory yes/no at every invocation and silent default merging into explicit contracts.

### Plan

1. Author representative user-flow E2E/dogfood fixtures and failure matrix before production integration: goal/profile/JSON/YAML/custom contract, host/configured executor, conflicting modes, absent evaluator, ambiguity, baseline failure, dry-run and interrupted replay.
2. Wire goal/profile framing, managed artifact routing and typed preparation into the existing skill/command/workflow; keep deterministic resolution in the application service.
3. Show target, measurement/unit, correctness, evaluator/cases, limits, warnings and artifact path; ask only consequential missing information and preserve authorized scope.
4. Exercise real engine/evaluator flows for both profiles and custom argv, inspect request/candidate identity, final validation and unchanged source, and confirm no hidden subprocesses during pure preparation.
5. Compare fixed goal fixtures against manual contract preparation: record zero hand-authored contracts and zero mandatory confirmations when evidence is unambiguous, actual actions/questions and reproducible identities.
6. Run task/feature gates, capability validation and installation smoke; update command flags/glossary, skill references/schema, owning design/current architecture where facts changed and init surfaces as applicable. Retain an auditable report separating fixture proof from live model quality or cost claims.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
