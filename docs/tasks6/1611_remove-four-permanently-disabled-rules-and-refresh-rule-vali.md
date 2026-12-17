---
schema_version: 1
name: Remove four permanently disabled rules and refresh rule-validate-preset baseline
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-17T23:12:27.956Z"
feature_id: C4
priority: P2
tags:
  - rules
  - cleanup
estimate_hours: 1.5

---

## 1611. Remove four permanently disabled rules and refresh rule-validate-preset baseline

### Background

Four permanently disabled (enabled: false) rules remain loaded in recommended-pre-check: no-debugger.yaml, no-unmocked-module-eval-side-effects.yaml, prefer-accessible-role-for-button-queries.yaml, and strict/rule-files-structural.yaml. Removing them requires updating the frozen raw-JSON baseline in apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json and skill docs that cite strict/rule-files-structural.

### Requirements

- [ ] R1. Remove `config/rules/typescript/no-debugger.yaml`, `config/rules/typescript/no-unmocked-module-eval-side-effects.yaml`, `config/rules/typescript/prefer-accessible-role-for-button-queries.yaml`, and `config/rules/strict/rule-files-structural.yaml`.
- [ ] R2. Regenerate `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` and update references to `strict/rule-files-structural` in `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md` and `config/rules/boundary/sp-script-placement.yaml` comment.
- [ ] R3. Rebuild `apps/cli/config/` and verify `output-envelope.test.ts` and `spur rule run --preset recommended-pre-check` pass cleanly.

### Acceptance Criteria

- [ ] AC1 — Permanently disabled rules are removed and baseline fixtures stay green (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Delete only the four `enabled: false` files that are already superseded by Biome (`noDebugger`), `RuleEngine` schema validation on load, or retired historical patterns.
- **Verification:** `apps/cli/tests/output-envelope.test.ts`, `spur rule validate --kind preset recommended-pre-check`, and `bun run test-pre-check`.

### Plan

- [ ] Delete the 4 disabled rule files.
- [ ] Update `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` and rule skill reference docs.
- [ ] Rebuild `apps/cli/config/` and run `output-envelope.test.ts` + `test-pre-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
