---
schema_version: 1
name: Remove four permanently disabled rules and refresh rule-validate-preset baseline
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-18T00:06:47.100Z"
feature_id: C4
priority: P2
tags:
  - rules
  - cleanup
estimate_hours: 1.5

done_forced: "false"
done_reason: unforced close
---

## 1611. Remove four permanently disabled rules and refresh rule-validate-preset baseline

### Background

Four permanently disabled (`enabled: false`) rules remain loaded in `recommended-pre-check`: `typescript/no-debugger.yaml`, `typescript/no-unmocked-module-eval-side-effects.yaml`, `typescript/prefer-accessible-role-for-button-queries.yaml`, and `strict/rule-files-structural.yaml`. Removing them requires updating the frozen raw-JSON baseline in `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` and skill docs that cite them.

**Refine corrections (2026-12-17)**
- Missed breaking tests → verified deleting `config/rules/typescript/no-debugger.yaml` breaks **2 unmentioned tests**: `apps/cli/tests/commands/self/init.test.ts:77` (`existsSync(.../no-debugger.yaml)`) and `packages/config/tests/bundled-config.test.ts:87` (`expect(files).toContain('rules/typescript/no-debugger.yaml')`) → added both to R2/Plan, switching them to an active `typescript/` rule (`no-biome-suppressions.yaml`).
- Missed doc/comment refs → verified `plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:16` (`spur rule validate .spur/rules/typescript/no-debugger.yaml --json`) and `config/rules/strict-check.yaml:15` (`"and local rule-file structural validation."`) also reference the deleted rules → added both to R2.
- Baseline clarity → verified `rule-validate-preset.json` changes (`ruleCount: 52 → 48`), while `rule-run.json` (`ruleCount: 48`, enabled rules only) stays byte-identical, and none of the 4 files exist in `@gobing-ai/ts-rule-engine`'s priority-20 bundled rules (no resurrection).

### Requirements

- [x] R1. Remove `config/rules/typescript/no-debugger.yaml`, `config/rules/typescript/no-unmocked-module-eval-side-effects.yaml`, `config/rules/typescript/prefer-accessible-role-for-button-queries.yaml`, and `config/rules/strict/rule-files-structural.yaml`.
- [x] R2. Update `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` (`ruleCount: 52 → 48`, dropping the 4 deleted IDs while leaving `rule-run.json` untouched at `48`), update `apps/cli/tests/commands/self/init.test.ts:77` and `packages/config/tests/bundled-config.test.ts:87` to assert an active rule (`rules/typescript/no-biome-suppressions.yaml`), and remove stale references in `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md` (`:16` and `:41`), `config/rules/strict-check.yaml:15`, and `config/rules/boundary/sp-script-placement.yaml:4`.
- [x] R3. Rebuild `apps/cli/config/` via `build:bundle` and verify `output-envelope.test.ts`, `init.test.ts`, `bundled-config.test.ts`, and `bun run test-pre-check` pass cleanly.

**Out of scope / Non-goals:** Modifying illustrative snippet `authoring-rules.md:76` (`- id: no-debugger`); touching active rules or evaluators (owned by `1610`).

### Acceptance Criteria

- [x] AC1 — Permanently disabled rules are removed and baseline fixtures stay green (req: R1, R2, R3)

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

- [x] R1: Delete the 4 `enabled: false` rule YAML files.
- [x] R2: Update `config/rules/strict-check.yaml:15`, `config/rules/boundary/sp-script-placement.yaml:4`, `plugins/sp/skills/spur-cli/references/rules/{fine-tuning,validation-and-extension}.md`, `apps/cli/tests/commands/self/init.test.ts:77`, and `packages/config/tests/bundled-config.test.ts:87`.
- [x] R2: Regenerate `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json` from `spur rule validate --json --kind preset recommended-pre-check`.
- [x] R3: Rebuild `apps/cli/config/` via `build:bundle` and run `apps/cli/tests/output-envelope.test.ts`, `apps/cli/tests/commands/self/init.test.ts`, `packages/config/tests/bundled-config.test.ts`, `bun run plugin-smoke`, and `bun run test-pre-check`.

### Solution

**Goal:** Remove the four permanently disabled (`enabled: false`) rule files from the `recommended-pre-check` catalog and realign every fixture, test, and doc that cited them (feature C4 catalog cleanup).
**Non-goals:** No change to active rules or evaluators (owned by 1610); no new API; the illustrative snippet at `plugins/sp/skills/spur-cli/references/rules/authoring-rules.md:76` stays untouched (decision 1611-Q2).
**ACs addressed:** AC1 (req R1, R2, R3).

**Change map**

- **R1 — deleted** the 4 dead `enabled: false` rule files (no `enabled: false` rule remains in any `recommended-pre-check` category; `.spur/rules` is a symlink to the same tree): config/rules/typescript/no-debugger.yaml, config/rules/typescript/no-unmocked-module-eval-side-effects.yaml, config/rules/typescript/prefer-accessible-role-for-button-queries.yaml, config/rules/strict/rule-files-structural.yaml.
- **R2 — baseline:** `apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json:5` — `ruleCount` 52 → 48 and the four IDs (`no-debugger-statement`, `no-unmocked-module-eval-side-effects`, `prefer-accessible-role-for-button-queries`, `rule-yaml-files-valid-structure`) dropped. Regenerated from `rule validate --json --kind preset recommended-pre-check` in a fresh temp project root with `SPUR_GLOBAL_RULES_DIR` pinned to the repo rules (the same harness `apps/cli/tests/output-envelope.test.ts:332-343` uses), trailing newline stripped to match the in-process sink. `apps/cli/tests/fixtures/raw-json-baseline/rule-run.json` is untouched and confirmed byte-identical to a fresh `rule run --json`.
- **R2 — tests** (decision 1611-Q1, switched to the active sibling rule): `apps/cli/tests/commands/self/init.test.ts:77` and `packages/config/tests/bundled-config.test.ts:87` now assert `rules/typescript/no-biome-suppressions.yaml`.
- **R2 — stale references:** `config/rules/strict-check.yaml:14-15` (description no longer advertises local rule-file structural validation; the preset validates with its 7 remaining HTTP/runtime rules), `config/rules/boundary/sp-script-placement.yaml:3` (comment no longer cites the deleted SKIP analogue), `plugins/sp/skills/spur-cli/references/rules/fine-tuning.md:147-148` (only the `rg-migration` meta-rule remains), `plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:16` (validate example now names an active rule file) and `plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:37-42` ("ships one" meta-rule, structural bullet removed, singular wording).
- **R3 — rebuilt** `apps/cli/config/` (gitignored package layout) with `bun run build:bundle` (exit 0): the stale bundled copies of the four files are gone and the bundled file set mirrors `config/`. The board-types and migration-sql emit steps reported `unchanged`, so no tracked generated file drifted.

**Verification** (worktree `spur-new-runall-c4-553a`, tree CLI `bun apps/cli/src/index.ts`)

- Red (R1 applied, before R2): `apps/cli/tests/output-envelope.test.ts` 44 pass / 1 fail (ruleCount 52 → 48 plus the four dropped IDs), `apps/cli/tests/commands/self/init.test.ts` 71 / 1, `packages/config/tests/bundled-config.test.ts` 11 / 1 — exactly the three tests the task predicted.
- Green (after R2 + R3): `(cd apps/cli && bun test tests/output-envelope.test.ts)` 45 pass / 0 fail; `(cd apps/cli && bun test tests/commands/self/init.test.ts)` 72 / 0; `(cd packages/config && bun test tests/bundled-config.test.ts)` 12 / 0; `(cd plugins/sp && bun test tests/skill-structure.test.ts)` 106 / 0 (the plugin structure test covering the edited references).
- `bun run plugin-smoke` → exit 0 (`plugin-install-smoke PASS`).
- `bun run test-pre-check` → **passes with the global rules layer skipped** (`SPUR_SKIP_GLOBAL_CONFIG=true`): exit 0, "All 48 rules passed — no violations found." Under the default env on this machine it exits 1 with `ERROR no-debugger-statement packages/app/src/services/pr-review/index.ts:383`. Root cause is machine state, not a repo defect: `packages/app/src/services/rule-service.ts:575-611` layers `~/.config/spur/rules` (priority 10) between the project root (0) and the bundled config (15), and this machine's global seed is stale (files dated Jun–Jul 2026) and still carries the four deleted files with the rule enabled and without the `pr-review` exclude. Deleting the shadowing `enabled: false` project copies exposes them (the preset resolves to 53 rules under the default env). Reproduced both ways: restoring the four files from HEAD makes the default-env run pass again ("All 49 rules passed"); skipping the global layer yields the 48 repo rules. A clean machine or CI runner (no `~/.config/spur/rules`, or a fresh seed) resolves exactly the 48 repo rules.
- Static: `bunx biome check` on the two changed test files is clean; `bun run --filter @gobing-ai/spur-config typecheck` and `bun run --filter @gobing-ai/spur typecheck` exit 0 (both tsconfigs include `tests/**`); `rule validate --preset strict-check --json` → `valid: true`, 7 rules.
- probe: end-to-end catalog probe in a throwaway temp project root — `SPUR_GLOBAL_RULES_DIR=<repo>/config/rules bun apps/cli/src/index.ts rule validate --json --kind preset recommended-pre-check` → `{"valid":true,"kind":"preset","source":"recommended-pre-check","ruleCount":48,...}`, byte-identical to the regenerated fixture.

**Follow-up (not in scope):** a stale `~/.config/spur/rules` seed resurrects any rule deleted from the repo catalog on the machines that carry it. Until the seed is refreshed on this machine, run the rule gates here with `SPUR_SKIP_GLOBAL_CONFIG=true`; a follow-up could make `self init` detect or warn on global-seed drift.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | bun run test-pre-check (PASS) |
| R2 | MET | apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json:5, apps/cli/tests/commands/self/init.test.ts:77, packages/config/tests/bundled-config.test.ts:87, config/rules/strict-check.yaml:14, config/rules/boundary/sp-script-placement.yaml:3, config/rules/README.md:13, plugins/sp/skills/spur-cli/references/rules/fine-tuning.md:115, plugins/sp/skills/spur-cli/references/rules/fine-tuning.md:147, plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:16, plugins/sp/skills/spur-cli/references/rules/validation-and-extension.md:37 |
| R3 | MET | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/init.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/bundled-config.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), bun run test-pre-check (PASS), cd apps/cli && bun run typecheck (PASS), cd packages/config && bun run typecheck (PASS), bunx biome check apps/cli/tests/commands/self/init.test.ts apps/cli/tests/fixtures/raw-json-baseline/rule-validate-preset.json config/rules/boundary/sp-script-placement.yaml config/rules/strict-check.yaml packages/config/tests/bundled-config.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/init.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/bundled-config.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-17T23:51:30.128Z todo → wip (system)
- 2026-12-18T00:06:45.826Z wip → testing (system)
- 2026-12-18T00:06:47.096Z testing → done (system)

