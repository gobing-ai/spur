---
schema_version: 1
name: Remove four permanently disabled rules and refresh rule-validate-preset baseline
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-17T23:29:36.575Z"
feature_id: C4
priority: P2
tags:
  - rules
  - cleanup
estimate_hours: 1.5

---

## 1611. Remove four permanently disabled rules and refresh rule-validate-preset baseline

### Background

Four permanently disabled (`enabled: false`) rules remain loaded in `recommended-pre-check`: `typescript/no-debugger.yaml`, `typescript/no-unmocked-module-eval-side-effects.yaml`, `typescript/prefer-accessible-role-for-button-queries.yaml`, and `strict/rule-files-structural.yaml`. Removing them requires updating the frozen raw-JSON baseline in `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` and skill docs that cite them.

**Refine corrections (2026-12-17)**
- Missed breaking tests → verified deleting `config/rules/typescript/no-debugger.yaml` breaks **2 unmentioned tests**: `apps/cli/tests/commands/self/init.test.ts:77` (`existsSync(.../no-debugger.yaml)`) and `packages/config/tests/bundled-config.test.ts:87` (`expect(files).toContain('rules/typescript/no-debugger.yaml')`) → added both to R2/Plan, switching them to an active `typescript/` rule (`no-biome-suppressions.yaml`).
- Missed doc/comment refs → verified `plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:16` (`spur rule validate .spur/rules/typescript/no-debugger.yaml --json`) and `config/rules/strict-check.yaml:15` (`"and local rule-file structural validation."`) also reference the deleted rules → added both to R2.
- Baseline clarity → verified `rule-validate-preset.json` changes (`ruleCount: 52 → 48`), while `rule-run.json` (`ruleCount: 48`, enabled rules only) stays byte-identical, and none of the 4 files exist in `@gobing-ai/ts-rule-engine`'s priority-20 bundled rules (no resurrection).

### Requirements

- [ ] R1. Remove `config/rules/typescript/no-debugger.yaml`, `config/rules/typescript/no-unmocked-module-eval-side-effects.yaml`, `config/rules/typescript/prefer-accessible-role-for-button-queries.yaml`, and `config/rules/strict/rule-files-structural.yaml`.
- [ ] R2. Update `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` (`ruleCount: 52 → 48`, dropping the 4 deleted IDs while leaving `rule-run.json` untouched at `48`), update `apps/cli/tests/commands/self/init.test.ts:77` and `packages/config/tests/bundled-config.test.ts:87` to assert an active rule (`rules/typescript/no-biome-suppressions.yaml`), and remove stale references in `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md` (`:16` and `:41`), `config/rules/strict-check.yaml:15`, and `config/rules/boundary/sp-script-placement.yaml:4`.
- [ ] R3. Rebuild `apps/cli/config/` via `build:bundle` and verify `output-envelope.test.ts`, `init.test.ts`, `bundled-config.test.ts`, and `bun run test-pre-check` pass cleanly.

**Out of scope / Non-goals:** Modifying illustrative snippet `authoring-rules.md:76` (`- id: no-debugger`); touching active rules or evaluators (owned by `1610`).

### Acceptance Criteria

- [ ] AC1 — Permanently disabled rules are removed and baseline fixtures stay green (req: R1, R2, R3)

### Q&A

- **Closed decision (1611-Q1):** Switch `init.test.ts:77` and `bundled-config.test.ts:87` from `rules/typescript/no-debugger.yaml` to active `rules/typescript/no-biome-suppressions.yaml`.
- **Closed decision (1611-Q2):** Keep `plugins/sp/skills/spur-cli/references/rules/authoring-rules.md:76` unchanged (illustrative YAML example, not a reference to the deleted file).

### Design

- **WHAT / WHY / WHERE:** Delete 4 dead `enabled: false` rule files superseded by Biome (`noDebugger`), `RuleEngine` load-time Zod schema validation, or retired historical patterns, and keep all baseline/init/bundle tests aligned.
- **Frozen names / no new API:** No new public or internal API.
- **Exact baseline diff (`apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json`):** `ruleCount`: `52` → `48`; remove `"no-debugger-statement"`, `"no-unmocked-module-eval-side-effects"`, `"prefer-accessible-role-for-button-queries"`, `"rule-yaml-files-valid-structure"`. Leave `rule-run.json` unchanged (`ruleCount: 48`).
- **Anti-patterns (do NOT implement):** Do NOT hand-edit `rule-validate-preset.json` formatting without verifying byte-exact equality against `apps/cli/tests/output-envelope.test.ts:332-343`; do NOT forget `build:bundle` (stale `apps/cli/config/rules/typescript/no-debugger.yaml` would keep `bundled-config.test.ts` falsely passing).
- **Primary file targets:** `config/rules/typescript/{no-debugger,no-unmocked-module-eval-side-effects,prefer-accessible-role-for-button-queries}.yaml` (delete), `config/rules/strict/rule-files-structural.yaml` (delete), `config/rules/strict-check.yaml`, `config/rules/boundary/sp-script-placement.yaml`, `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json`, `apps/cli/tests/commands/self/init.test.ts`, `packages/config/tests/bundled-config.test.ts`, `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md`, `apps/cli/config/`.
- **Handoff to dependents:** `1610` depends on `1611` so `apps/cli/config/` and `recommended-pre-check` baseline stay cleanly sequenced.

### Plan

- [ ] R1: Delete the 4 `enabled: false` rule YAML files.
- [ ] R2: Update `config/rules/strict-check.yaml:15`, `config/rules/boundary/sp-script-placement.yaml:4`, `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md`, `apps/cli/tests/commands/self/init.test.ts:77`, and `packages/config/tests/bundled-config.test.ts:87`.
- [ ] R2: Regenerate `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` from `spur rule validate --json --kind preset recommended-pre-check`.
- [ ] R3: Rebuild `apps/cli/config/` via `build:bundle` and run `apps/cli/tests/output-envelope.test.ts`, `apps/cli/tests/commands/self/init.test.ts`, `packages/config/tests/bundled-config.test.ts`, `bun run plugin-smoke`, and `bun run test-pre-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
