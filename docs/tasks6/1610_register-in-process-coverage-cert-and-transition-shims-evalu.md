---
schema_version: 1
name: Register in-process coverage-cert and transition-shims evaluators in RuleService
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-17T23:35:21.230Z"
feature_id: C4
priority: P1
tags:
  - rules
  - perf
estimate_hours: 3

dependencies: ["1611"]
---

## 1610. Register in-process coverage-cert and transition-shims evaluators in RuleService

### Background

`config/rules/quality/coverage-cert.yaml` and `config/rules/boundary/transition-shims.yaml` use `exit-code` + `sh -c` to spawn a nested `bun run apps/cli/src/index.ts rule ...` process inside an already-running `spur rule run`, and `package.json` `test-post-check` runs `check-coverage-cert` twice (once directly and once via `recommended-post-check`). Both `validateCoverageCertification` and `checkShims` already live in `packages/app/src/rules/` and `@gobing-ai/ts-rule-engine@0.9.5` exposes `RuleEngine.registerEvaluator()`.

**Refine corrections (2026-12-17)**
- Function & type names → verified `packages/app/src/rules/coverage-certification.ts:289` exports `validateCoverageCertification(cwd)` (NOT `checkCoverageCert`), and `@gobing-ai/ts-rule-engine/dist/types.d.ts:114-157` exports `RuleEvaluator`, `RuleContext`, `ConstraintFinding`, `createFinding` (NOT `EvaluationContext` / `RuleFinding`).
- Fail-closed & stop-before-`coverage-gate` contract → verified `package.json:77`'s leading `rule check-coverage-cert &&` currently enforces **fail-closed on missing `.coverage/coverage-certification.json`** AND **aborts before `coverage-gate`** (`coverage-certification.ts:285-287,297-303`), whereas `coverage-cert.yaml:21` skips when missing for downstream repos. Simply deleting `rule check-coverage-cert &&` while skipping missing markers would let Spur's own `test-post-check` silently skip on a missing certification → add `skipIfMissing` (default `true` in `coverage-cert.yaml`) overridden to fail-closed when `SPUR_REQUIRE_COVERAGE_CERT=1` (registered in `@gobing-ai/spur-config` per `env-var-hygiene`), AND pass `--stop-on-first error` in `package.json:77` `test-post-check`.
- `recommended-post-check.yaml` ordering → verified `loader.js:172-177` already sorts `quality/` files alphabetically (`coverage-cert` before `coverage-gate`); listing explicit `extends: [quality/coverage-cert, quality/coverage-gate, quality/tsdoc-exports]` documents and locks this order explicitly.
- `no-direct-fs-io` boundary (`config/rules/strict/runtime-boundaries.yaml:68-103`) → `rule-service.ts` is NOT exempted; existence probes in the new evaluators MUST use `context.fileSystem` (never `node:fs`).
- T3 design sync → `docs/design/downstream-tooling-absorption.md:70` currently says promoting `coverage-cert`/`transition-shims` to native evaluator types is deferred → update that line in this task.
- Dependencies → added `dependencies: ["1611"]` so `1611`'s `rule-validate-preset.json` and `apps/cli/config/` bundle update lands cleanly first.
- Env constant location → re-audit (2026-12-17, batch refine): `packages/config/src/env-vars.ts` does not exist; `SPUR_ENV_VARS` is declared at `packages/config/src/index.ts:14` and `getEnvVar` is re-exported there (`index.ts:1566`). Design file targets corrected; no scope/estimate change.

### Requirements

- [ ] R1. Register custom in-process `RuleEvaluator` implementations for `coverage-cert` and `transition-shims` via `RuleEngine.registerEvaluator()` inside `packages/app/src/services/rule-service.ts` (using a shared `createRuleEngine` helper), delegating to `validateCoverageCertification` (`packages/app/src/rules/coverage-certification.ts:289`) and `checkShims` (`packages/app/src/rules/transition-shims.ts:208`) and emitting structured `ConstraintFinding` records via `createFinding`.
- [ ] R2. Switch `config/rules/quality/coverage-cert.yaml` and `config/rules/boundary/transition-shims.yaml` from `type: exit-code` shell wrappers to `type: coverage-cert` and `type: transition-shims`, preserving downstream missing-artifact SKIP via `context.fileSystem.exists(...)` (never `node:fs`) while allowing `SPUR_REQUIRE_COVERAGE_CERT=1` (declared in `packages/config`) to enforce fail-closed on missing certification.
- [ ] R3. Pin order explicitly in `config/rules/recommended-post-check.yaml` (`quality/coverage-cert`, `quality/coverage-gate`, `quality/tsdoc-exports`), update `package.json:77` `test-post-check` to `SPUR_REQUIRE_COVERAGE_CERT=1 bun run apps/cli/src/index.ts rule run --preset recommended-post-check --fail-on warning --stop-on-first error --no-logo`, update `packages/app/tests/rules/coverage-certification.test.ts:553-564` and `docs/design/downstream-tooling-absorption.md:70`, keep standalone hidden CLI verbs (`check-coverage-cert`, `check-shims`) working, and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Modifying `@gobing-ai/ts-rule-engine` upstream; removing hidden CLI verbs `spur rule check-coverage-cert`, `check-shims`, or `certify-coverage`; altering `rule-validate-preset.json` or `rule-run.json` (verified byte-unchanged).

### Acceptance Criteria

- [ ] AC1 — Coverage certification and transition shims evaluate in-process without child CLI spawns (req: R1, R2)
- [ ] AC2 — Post-test check runs coverage certification once before coverage gate (req: R3)

### Q&A

- **Closed decision (1610-Q1):** Use `SPUR_REQUIRE_COVERAGE_CERT=1` + `--stop-on-first error` in `package.json:77` `test-post-check` so Spur stays fail-closed on missing certification and aborts before `coverage-gate` in a single `spur rule run` process, while downstream repos retain missing-artifact SKIP.
- **Closed decision (1610-Q2):** Keep `spur rule check-coverage-cert` and `spur rule check-shims` hidden CLI verbs intact for standalone/CI callers.

### Design

- **WHAT / WHY / WHERE:** Replace nested CLI subprocess `exit-code` rules in `config/rules/` with in-process `RuleService` evaluators so `recommended-pre-check` and `recommended-post-check` run with zero child CLI boot tax, zero `[ -f scripts/spur-dev.ts ]` shell hacks, structured findings, and a single `coverage-cert` execution in `test-post-check`.
- **Frozen names & types:**
  - Evaluator types registered on `RuleEngine`: `'coverage-cert'` and `'transition-shims'` (validated by `ConstraintRuleFileSchema` as `z.string().min(1)`).
  - Engine types (`@gobing-ai/ts-rule-engine`): `RuleEvaluator`, `RuleContext`, `ConstraintFinding`, `RuleEvaluationResult`, `createFinding`.
  - Env var constant in `packages/config/src/index.ts:14` (`SPUR_ENV_VARS`): `requireCoverageCert: 'SPUR_REQUIRE_COVERAGE_CERT'` (read via `getEnvVar`, obeying `env-var-hygiene`).
  - Domain functions: `validateCoverageCertification(context.workdir)` (`CERT_RELATIVE_PATH`, `CANONICAL_RECOVERY`) and `checkShims({ cwd: context.workdir, manifest })` (`DEFAULT_SHIM_MANIFEST`).
- **Algorithm / Precedence:**
  1. `coverage-cert` evaluator: check `context.fileSystem.exists(resolve(context.workdir, CERT_RELATIVE_PATH))`. If absent AND `skipIfMissing !== false` AND `getEnvVar(SPUR_ENV_VARS.requireCoverageCert) !== '1'`, return `{ findings: [], fixes: [] }` (downstream SKIP). Otherwise call `await validateCoverageCertification(context.workdir)`; if `!res.ok`, return one `createFinding(rule, `${res.message} (${res.reason}). ${CANONICAL_RECOVERY}`, CERT_RELATIVE_PATH, { code: res.reason })`.
  2. `transition-shims` evaluator: resolve `manifest = config.manifest ?? DEFAULT_SHIM_MANIFEST`; check `context.fileSystem.exists(resolve(context.workdir, manifest))`. If absent, return `{ findings: [], fixes: [] }` (preserving `transition-shims.yaml:21` fast-path SKIP). Otherwise call `checkShims({ cwd: context.workdir, manifest })`; map each `ShimViolation` to `createFinding(rule, v.message, manifest, { code: v.kind })`.
  3. `package.json:77` `test-post-check`: runs single `spur rule run --preset recommended-post-check --fail-on warning --stop-on-first error --no-logo` with `SPUR_REQUIRE_COVERAGE_CERT=1`, preserving both fail-closed-on-missing and abort-before-`coverage-gate`.
- **Anti-patterns (do NOT implement):** Do NOT import `node:fs` in `rule-service.ts` or the new evaluator module (`no-direct-fs-io` error); do NOT read `process.env.SPUR_REQUIRE_COVERAGE_CERT` directly (`env-var-hygiene` error); do NOT omit `--stop-on-first error` in `test-post-check` (would let `coverage-gate` run on uncertified lcov).
- **Primary file targets:** `packages/config/src/index.ts`, `packages/app/src/services/rule-service.ts` (+ helper `packages/app/src/rules/builtin-evaluators.ts`), `config/rules/quality/coverage-cert.yaml`, `config/rules/boundary/transition-shims.yaml`, `config/rules/recommended-post-check.yaml`, `package.json`, `docs/design/downstream-tooling-absorption.md`, `packages/app/tests/rules/coverage-certification.test.ts`, new `packages/app/tests/rules/builtin-evaluators.test.ts`, `apps/cli/config/`.
- **Dependencies:** Depends on `1611` to avoid `apps/cli/config/` bundle conflicts.

### Plan

- [ ] R1/R2: Add `SPUR_REQUIRE_COVERAGE_CERT` to `SPUR_ENV_VARS` in `packages/config`.
- [ ] R1/R2: Write failing tests in `packages/app/tests/rules/builtin-evaluators.test.ts` covering `coverage-cert` (pass, fail, missing-SKIP, missing-fail-closed with `SPUR_REQUIRE_COVERAGE_CERT=1`) and `transition-shims` (pass, unregistered/stale/incomplete findings, missing-manifest SKIP).
- [ ] R1: Implement and register `coverage-cert` and `transition-shims` evaluators in `packages/app/src/services/rule-service.ts` via `createRuleEngine` (`context.fileSystem` only, zero `node:fs`).
- [ ] R2/R3: Update `coverage-cert.yaml`, `transition-shims.yaml`, `recommended-post-check.yaml`, `package.json:77` (`test-post-check`), `packages/app/tests/rules/coverage-certification.test.ts:553-564`, and `docs/design/downstream-tooling-absorption.md:70`.
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `packages/app/tests/rules/`, `apps/cli/tests/commands/rule/`, `apps/cli/tests/output-envelope.test.ts`, `bun run test-pre-check`, and `bun run test-post-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
