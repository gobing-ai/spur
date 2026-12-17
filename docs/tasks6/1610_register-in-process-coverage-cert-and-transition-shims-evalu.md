---
schema_version: 1
name: Register in-process coverage-cert and transition-shims evaluators in RuleService
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-17T23:12:27.922Z"
feature_id: C4
priority: P1
tags:
  - rules
  - perf
estimate_hours: 3

---

## 1610. Register in-process coverage-cert and transition-shims evaluators in RuleService

### Background

config/rules/quality/coverage-cert.yaml and config/rules/boundary/transition-shims.yaml use exit-code + sh -c to spawn a nested `bun run apps/cli/src/index.ts rule ...` process inside an already-running `spur rule run`, and package.json test-post-check runs check-coverage-cert twice (once directly and once via recommended-post-check). Both checkCoverageCert and checkShims already live in packages/app/src/rules/ and ts-rule-engine@0.9.5 exposes RuleEngine.registerEvaluator().

### Requirements

- [ ] R1. Register custom in-process evaluators `coverage-cert` and `transition-shims` on `RuleEngine` inside `packages/app/src/services/rule-service.ts`, delegating to `packages/app/src/rules/coverage-certification.ts` and `packages/app/src/rules/transition-shims.ts` and emitting structured `RuleFinding` records.
- [ ] R2. Switch `config/rules/quality/coverage-cert.yaml` and `config/rules/boundary/transition-shims.yaml` from `type: exit-code` shell scripts to `type: coverage-cert` and `type: transition-shims` (preserving missing-artifact SKIP semantics for downstream projects).
- [ ] R3. Order `coverage-cert` before `coverage-gate` in `config/rules/recommended-post-check.yaml`, remove the redundant `rule check-coverage-cert &&` prefix from `package.json` `test-post-check`, update `packages/app/tests/rules/coverage-certification.test.ts:562`, and keep standalone hidden CLI verbs working.

### Acceptance Criteria

- [ ] AC1 — Coverage certification and transition shims evaluate in-process without child CLI spawns (req: R1, R2)
- [ ] AC2 — Post-test check runs coverage certification once before coverage gate (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Wire `engine.registerEvaluator('coverage-cert', ...)` and `engine.registerEvaluator('transition-shims', ...)` in one helper called whenever `RuleService` creates a `RuleEngine`.
- **Benefits:** Eliminates nested Bun+CLI boot overhead, removes the `[ -f scripts/spur-dev.ts ]` shell branch hack, and emits real structured findings into `rule_eval_runs`.
- **Verification:** `packages/app/tests/rules/`, `apps/cli/tests/commands/rule/`, `bun run test-pre-check`, and `bun run test-post-check`.

### Plan

- [ ] Add unit tests for the new in-process `coverage-cert` and `transition-shims` evaluators (pass, fail, missing-artifact skip).
- [ ] Implement and register both evaluators in `packages/app/src/services/rule-service.ts`.
- [ ] Update `coverage-cert.yaml`, `transition-shims.yaml`, `recommended-post-check.yaml`, `package.json`, and `coverage-certification.test.ts`.
- [ ] Rebuild `apps/cli/config/` and verify `test-pre-check`, `test-post-check`, and standalone CLI verbs.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
