---
schema_version: 1
name: Upgrade syntax-matching rg rules to sg AST or forbidden-import evaluators
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-17T23:12:27.991Z"
feature_id: C4
priority: P2
tags:
  - rules
  - quality
estimate_hours: 3

---

## 1612. Upgrade syntax-matching rg rules to sg AST or forbidden-import evaluators

### Background

Several rules in config/rules/ use ripgrep regexes to match TypeScript syntax constructs (sp-plugin-standalone, dao-boundary, no-module-scope-import-calls, no-leaky-module-mocks, no-syscall-emulation-in-boundary-mock, check-cli-surface), which can false-positive on comments/strings or miss call shapes (e.g. non-template calls). @gobing-ai/ts-rule-engine@0.9.5 provides native `sg` (ast-grep) and `forbidden-import` evaluators.

### Requirements

- [ ] R1. Migrate `sp-plugin-standalone.yaml` to `forbidden-import` (with `import type` awareness where appropriate) and migrate syntax-level `rg` rules (`dao-boundary.yaml`, `no-module-scope-import-calls.yaml`, `no-leaky-module-mocks.yaml`, `check-cli-surface.yaml`) to `sg` where ast-grep patterns provide strictly higher precision.
- [ ] R2. Add regression tests proving each migrated rule ignores forbidden tokens inside comments/strings and still flags real violations.
- [ ] R3. Rebuild `apps/cli/config/` and verify `bun run test-pre-check` stays green with zero new false positives.

### Acceptance Criteria

- [ ] AC1 — Syntax-level rules use AST or import evaluators instead of fragile regexes (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Evaluate each candidate rule individually; keep `rg` only where `sg` cannot express the check cleanly (document why in the YAML header).
- **Verification:** Dedicated evaluator regression tests under `packages/app/tests/rules/` + full `bun run test-pre-check`.

### Plan

- [ ] Write failing/passing fixture tests (comment/string negatives + real positives) for each target rule.
- [ ] Convert eligible rules to `sg` / `forbidden-import`.
- [ ] Rebuild `apps/cli/config/` and run `test-pre-check` + rule test suites.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
