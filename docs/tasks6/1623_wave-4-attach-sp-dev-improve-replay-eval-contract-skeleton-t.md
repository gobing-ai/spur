---
schema_version: 1
name: "Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.530Z
updated_at: "2026-12-18T21:27:31.048Z"
feature_id: I628
priority: P2
tags:
  - self-improvement
  - measured-improvement
  - wave-4

dependencies: ["1622"]
---

## 1623. Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks

### Background

Spur already ships explicit measured improvement experiments (/sp:dev-improve / measured-improvement.yaml, I63/I64) and stratified holdout fixtures (config/templates/pipeline-eval/, I621), but accepted Tier-2 skill/rule/workflow proposals filed by improvement-review file-task arrive as plain intake tasks disconnected from replay evaluation.

Depends on Wave 3 (verifier-grounded failure clusters supply concrete failing run IDs for replay tuning cases). Covers feature I628 scenario: R8.

### Requirements

- [ ] R1. When ImprovementReviewService.fileTask creates an intake task covering one or more accepted Tier-2 actions targeting skill, rule, or workflow surfaces, generate a structured Measured Improvement Contract (Starter) block in the task body.
- [ ] R2. Pre-populate the contract skeleton with the accepted action's targetPath, failing run IDs / evidence refs as tuning cases, config/templates/pipeline-eval/ holdout fixture references, and metric direction derived from expectedDelta.
- [ ] R3. Validate that the generated skeleton conforms to the measured-improvement contract schema (or documents required operator-bound evaluator fields explicitly) and never auto-executes /sp:dev-improve or measured-improvement.yaml.
- [ ] R4. Keep non-skill/rule/workflow Tier-2 tasks (e.g. plain code bugs without eval bindings) concise without bogus contract boilerplate.

### Acceptance Criteria

- [ ] AC1 — Accepted Tier-2 skill, rule, and workflow tasks include a /sp:dev-improve replay-eval contract skeleton

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Chosen approach: Add a pure contract-skeleton builder in packages/app/src/services/improvement-review-contract-handoff.ts invoked by ImprovementReviewService.fileTask only when accepted uncovered complex actions include targetSurface in ('skill', 'rule', 'workflow'). Reuse existing measured-improvement schema types from packages/app/src/workflow/improvement/contract.ts.
- Rejected alternatives: Auto-launching measured-improvement.yaml from file-task (violates I63 explicit-activation contract and Option A human approval); reviving retired GEPA ratchet runner (violates I626 retirement).
- Invariants: Task creation remains CLI-gated (spur task create); explicit operator invocation of /sp:dev-improve is required; existing improvement-review-cli-e2e.heavy.test.ts contracts remain green.
- Key surfaces: packages/app/src/services/improvement-review.ts, packages/app/src/services/improvement-review-contract-handoff.ts, packages/app/tests/services/improvement-review.test.ts, docs/design/improvement-review.md, docs/design/closed-loop-self-improvement.md.

### Plan

1. Write failing tests in packages/app/tests/services/improvement-review.test.ts verifying starter contract skeleton generation for accepted skill/rule/workflow actions, omission for ordinary code-only actions, and schema validity.
2. Implement improvement-review-contract-handoff.ts and integrate it into ImprovementReviewService.fileTask.
3. Update docs/design/improvement-review.md and docs/design/closed-loop-self-improvement.md to document the Tier-2 replay-eval handoff.
4. Run packages/app + apps/cli improvement-review E2E tests, lint, typecheck, and bundle verification.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
