---
schema_version: 1
name: Refine dev-refactor command and focused taste-lens/repair skills
status: done
template: feature-impl
created_at: 2026-12-20T18:17:08.374Z
updated_at: "2026-12-21T04:36:41.279Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1652"]
done_forced: "false"
done_reason: unforced close
---

## 1653. Refine dev-refactor command and focused taste-lens/repair skills

### Background

Feature D97 R4; depends on 1652 graph and transitive 1637. plugins/sp/commands/dev-refactor.md:15-31 exposes description, scope, focus, fix, check, agent, auto; code-refactoring/SKILL.md:61-145 owns prose graph. Four native lens skills each define Spur contract (taste-refactoring-api:349, architect:486, tests:497, ui:305). docs/design/dev-refactor-command.md:140-167 preserves native output/principles and thin command. D67 not landed.

**Refine corrections (2026-12-20)**
- Freeze current command flag/selector and default focus/scope semantics, explicit comma order and actual host/subprocess/headless behavior; no extra public flags.
- Semantic skill returns native findings/proposed patch only; workflow owns deterministic merge/gate/approval/apply/rollback and report; no recursive dispatch or separate gate owner.
- Preserve other taste lens consumers and native principles, model verify text report-only, actual approved patch/receipt. Align original command design authority when activation lands.

### Requirements

- [x] R1. Route dev-refactor existing public flags and actual scope/focus/policy, inline default and explicit auto/named executor through refactor-pipeline.yaml; preserve objective auto, headless confirm defer, report-only and exact existing artifact/report compatibility. No new public flag/verb.
- [x] R2. Refine backing code-refactoring and four taste skill Spur contracts and focused patch proposal work item, retaining native lens principles, preserved-behavior inventory, rubric mapping and existing other callers. Clear machine-readable findings and scoped proposal evidence; never execute model verify command or edit live tree from proposal stage; workflow owns gating, approval/apply/rollback.
- [x] R3. Update owning design/command/reference and adapter contracts, prove actual source/temporary installed command parity, no recursive dispatch or broad grants; validate plugin/bundle and publish evidence to 1654.

### Acceptance Criteria

- [x] AC1 — Refactor skills and entry point preserve flexibility and evidence (req: R1, R2, R3)

Verification: actual command/adapter and existing lens path parity matrix, observed artifacts and gate/approval order.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:55.692Z

- New flags? No; preserve existing description, scope, focus, fix, check, agent, auto.
- Lens role? Semantic review and scoped proposal, deterministic workflow alone owns live apply/rollback.

### Design

- Targets plugins/sp/commands/dev-refactor.md, plugins/sp/skills/code-refactoring/SKILL.md and references/{finding-schema,fix-ladder,focus-detection}.md, all four taste-refactoring-*/SKILL.md Spur contract sections (preserve native principles/output), existing related flag glossary/dev-operations and docs/design/dev-refactor-command.md owner; supersede old prose orchestration only when landed graph owns it, link workflow-owned-refactor.md. Use existing host run/continue and explicit auto/named runner selection; retain wrapper tool grants or narrowly align required CLI, no global install/no handwritten generated adapters.
- Preserve description; scope recent/default or explicit path; focus auto ordered globs/single/comma-list; fix none, blockers-first auto P1/P2, all auto then confirm; trusted --check or configured project gate; --auto skips objective only, explicit host yes for confirm/cutting/breaking, headless defer. Workflow report existing bare finds schema/path and markdown summary plus actual receipts. Lens work item scope/description, native findings, preserved behavior inventory; no source mutation, semantic classifications grounded in actual evidence. Focused proposal work item emits exact patch/content in scratch with declared scope/preimage and evidence, no live writes, verify field descriptive. Workflow validates plan, authorizes apply and runs independent gate/rollback; no duplicate full check or model self-certification. Preserve other dev-simplify and code-review lens behavior by additive Spur contract, no global skill role drift.
- Proof scripts/commands/command-contract.test.ts, plugins/sp/tests/{command-flag-parity,skill-structure,bootstrap-budget}.test.ts, 1651 schema and 1652 graph fixtures, actual source and temporary Codex adapter via superskill --no-global. Test scope/focus variants/description, alias/executor, report-only, all confirm, headless defer, red baseline, approval and rollback, preserved artifact schema and existing direct taste consumers. Validate command, workflow bundle and plugin smoke. 1654 consumes real adapter identity and compatibility manifest.

### Plan

- [x] 1. Load landed 1652 graph/1651 contract, confirm existing command/taste caller parity and author regression fixtures (R1/R2). Existing 1651/1652 fixtures, command/flag parity and skill-structure suites were reused as the regression matrix; no new fixture file was required for the prose/wrapper refinement.
- [x] 2. Route thin wrapper, update focused semantic skill and native lens contracts with exact findings/proposal input/output (R1/R2).
- [x] 3. Reconcile owner docs, glossary and command/skill validators; real source/temporary installed adapter and caller tests (R2/R3).
- [x] 4. Validate bundle/plugin and publish compatibility evidence/adapter identity to 1654 (R3).

### Solution

Goal: route the existing `/sp:dev-refactor` public flags and semantics through `refactor-pipeline.yaml` and refine the backing coordinator, references and four taste `## Spur contract` sections to a semantic review + scoped scratch-proposal role while the workflow alone owns deterministic validation, gates, approval, apply/check/rollback and report; reconcile owning docs and prove source/temporary peripheral adapter parity. AC: AC1 — Refactor skills and entry point preserve flexibility and evidence (req: R1, R2, R3).

Non-goals: no new public flag or verb; no change to `refactor-pipeline.yaml`, the 1651 validator or 1652 host service; no tool-grant expansion; no global plugin install or hand-edited generated adapters; no taste-lens principle/rubric rewrite; no full project gate.

**Change map**

| Site | Change |
| --- | --- |
| `plugins/sp/commands/dev-refactor.md:34` | Implementation now documents the workflow-owned loop: existing flags/defaults unchanged, `refactor-pipeline.yaml` on host executor by default (`--agent inline`), `--agent auto|name` subprocess, flag→var map, host receipt/continue loop, preserved artifact paths/shape and D97 design ownership; `Skill(sp:code-refactoring)` remains the backing work-item skill. |
| `plugins/sp/skills/code-refactoring/SKILL.md:26` | Coordinator rewritten to workflow-backed contract: workflow loop/execution surface, `analyze` (native lens findings + preserved-behavior inventory → bare candidate array) and `prepare-patch` (exact scoped scratch proposal) work items, workflow-enforced policy, five stop rules and host artifact list; conflicting prose orchestration removed. |
| `plugins/sp/skills/code-refactoring/references/finding-schema.md:45` | Declares the host validator authoritative (schema/IDs/anchors/scope/staleness/merge/ranking/eligibility, host-owned statuses, `verify` descriptive never trusted); documents canonical anchor-set merge key/ranking; legacy `bun -e` snippet demoted to diagnostic reference. |
| `plugins/sp/skills/code-refactoring/references/fix-ladder.md:34` | Rungs/hard rules retained; policy table clarifies `none` still runs one trusted baseline; apply section replaced with workflow-owned sealed-plan apply, one independent trusted check, verified own-hunk rollback + restored-tree recheck, drift/unknown hold and no file-level checkout/reset. |
| `plugins/sp/skills/code-refactoring/references/focus-detection.md:3` | Authority/ownership updated to the workflow resolve state freezing lens set/order and reporting before the analyze work item; model may not add/remove lenses or reclassify files. |
| `plugins/sp/skills/taste-refactoring-api/SKILL.md:349` | Additive `## Spur contract`: workflow-owned D97 boundary (semantic review + scoped proposal only, scratch `{findingId, edits}` with scope/preimage/evidence, `verify` descriptive, no live writes/gate/recursion/receipt claims); native principles, mapping, inventory, severity map and stop rules preserved; body 20,020 B ≤ 20,050 B budget. |
| `plugins/sp/skills/taste-refactoring-architect/SKILL.md:486` | Additive `## Spur contract`: same workflow boundary compressed within baseline; native ladder/mapping/inventory/severity rules preserved; body 20,374 B ≤ 20,381 B baseline. |
| `plugins/sp/skills/taste-refactoring-tests/SKILL.md:497` | Additive `## Spur contract`: same workflow boundary within baseline; native T-ladder/Confidence Contract/severity rules preserved; body 21,103 B ≤ 21,127 B baseline. |
| `plugins/sp/skills/taste-refactoring-ui/SKILL.md:305` | Additive `## Spur contract`: same workflow boundary; native passes/mapping/inventory/severity rules preserved; body 18,593 B ≤ 20,050 B budget. |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:289` | `--check` entry reconciled to the refactor workflow's one trusted baseline (even report-only) + one independent trusted check per applied finding and never-executed model `verify`; `:470` `--fix` entry reconciled to `none`/`blockers-first`/`all` (auto then host-approved confirm queue, `suggest` never, headless defers) — declaring-command parentheticals unchanged. |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:91` | Operation-map row 17 backing names `refactor-pipeline` host executor + `sp:code-refactoring` work items (arg-hint flags byte-identical); `:613` §17 inputs keep defaults and fix the old `operator` vocabulary drift to actual `auto`/`confirm`/`suggest` policy, baseline, per-finding check/rollback and artifacts. |
| `plugins/sp/README.md:150` | Command row and `:340` skill row describe the workflow-owned refactor surface and coordinator work items. |
| `docs/design/dev-refactor-command.md:32` | Design authority reconciled to thin command + `refactor-pipeline.yaml` ownership (activation status, state diagram, D97 vars/execution surface, trusted `--check` default wording, host validator boundary, workflow apply loop, decision-never HITL + sealed approval, D97 lens refined boundary, expanded host artifacts, 7 invariants). |
| `docs/design/workflow-owned-refactor.md:25` | Status set active with activation state (1651–1653 landed, 1654 adoption pending); §4 records shipped command/skill/reference/doc integration and 1654 handoff. |
| `docs/03_ARCHITECTURE.md:253` | Workflow section records shipped D97 refactor pipeline (host service + validator + command work items) and removes D97 from the planned list. |
| `docs/04_DESIGN.md:39` | Design index row moves D97 to shipped with baseline link; `:292` §1.3.3 links both surface and workflow-owned design.

**Evidence**

Narrow tests (fresh, this run): `bun run scripts/commands/validate-commands.ts --json` → `{"violations":[],"fileCount":40}` exit 0; `(cd scripts && bun test commands/command-contract.test.ts commands/flag-contract-parity.test.ts)` → 103 pass / 0 fail, 907 expect(), 2 files; `(cd plugins/sp && bun test tests/command-flag-parity.test.ts tests/skill-structure.test.ts tests/bootstrap-budget.test.ts tests/runtime-requires.test.ts)` → 224 pass / 0 fail, 1569 expect(), 4 files; `(cd plugins/sp && bun test tests/roles.test.ts)` → 20 pass / 0 fail; `(cd scripts && bun test commands/executor-selection-contract.test.ts)` → 16 pass / 0 fail; `(cd packages/app && bun test tests/services/refactor-findings.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/refactor-pipeline.test.ts)` → 56 pass / 0 fail, 682 expect(), 4 files (preserved 1651 schema parity + 1652 report-only/red-baseline/approval/rollback fixtures).

Parity matrix: source command flags `--agent,--auto,--check,--fix,--focus,--scope` == temporary Codex adapter `sp-dev-refactor/SKILL.md` flags (`flagsEqual=true`), source argument-hint preserved, adapter contains `refactor-pipeline.yaml`/host vars/`spur workflow continue`; `sp-code-refactoring/references/{finding-schema,fix-ladder,focus-detection}.md` byte-identical in adapter; all four `sp-taste-refactoring-*/SKILL.md` carry `Workflow boundary (D97)`; direct taste callers untouched (native bodies preserved modulo the Spur contract section and superskill frontmatter/link transform). Adapter identity: `superskill install sp --marketplace /Users/robin/xprojects/spur-new-runall-d97-59aa --targets codex --no-global --verbose` in temp cwd `/tmp/spur-1653-adapter-lHx2d6` → exit 0, `Installed 'sp' to 1 target(s).`, codex 87 skills at `.agents/skills`, stamp plugin `sp` upstream `0.4.72` / superskill `0.4.8`, no global install.

Workflow/bundle validation: `bun apps/cli/src/index.ts workflow validate config/workflows/refactor-pipeline.yaml --json` → `{"ok":true,"valid":true,"name":"refactor-pipeline","warnings":0,"errors":[]}`; `bun apps/cli/src/index.ts workflow cost --budget config/pipeline-budgets.json --json` → PASS (10 pipelines, 0 violations); `bun run bundle:config` → `apps/cli/config: ok` exit 0; `bun run plugin-smoke` → `plugin-install-smoke PASS — plugin surface is standalone and installs clean`.

Public-surface probe: flag parity above (`flagsEqual=true`, validate-commands 40 commands pass 5 gates) plus bounded end-to-end probe in throwaway Git project `/tmp/spur-1653-probe-xUNaMs`: `bun apps/cli/src/index.ts workflow run config/workflows/refactor-pipeline.yaml --run-id probe-1653 --vars '{"scope":"src","focus":"auto","fixPolicy":"none","mode":"headless","checkCommand":"bun check.mjs","auto":"false","executor":"host"}' --json` → paused at `analyze` with focus line `focus=auto → lenses: architect (1 files)`, expectFile `/tmp/spur-1653-probe-xUNaMs/.spur/run/probe-1653-refactor-findings.candidate.json`, baseline PASS (exit 0); wrote `[]` findings + host receipt and ran `workflow continue probe-1653 --answer-text /tmp/spur-1653-probe-xUNaMs/.spur/run/probe-1653/receipts/analyze.json --json` → `status: "done"`, `finalState: "done"`, transitionsTaken 6; artifacts `/tmp/spur-1653-probe-xUNaMs/.spur/run/probe-1653-refactor-findings.json` (`[]`) and `-refactor-report.md` (Scope directory `src` 1 files, focus report, baseline PASS, findings 0, applied 0); no source edit (`src/sum.ts` unchanged, report-only).

Changed-path static self-check: `bun apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` → `All 49 rules passed — no violations found.` exit 0; `bun apps/cli/src/index.ts task gate 1653 light` → `light gate PASS (33 changed files; checks: 8, skipped: 0, unbound: 0; receipt: .spur/run/1653-check-receipt.json; log: .spur/run/1653-light-gate.log)` exit 0. `script-contract-check` not-run (no plugin script touched); paired-script parity test not-applicable (`package.json` unchanged).

1654 handoff: use adapter identity above (temp Codex `--no-global`, plugin `sp` upstream 0.4.72, superskill 0.4.8) and the source/local CLI + adapter parity matrix; 1654 still owns matched fixture replay, measured model/check counts, elapsed p50, token/cost (null where unavailable), adoption report and full task gate.

#### Remediation (review attempt 1, 2026-12-21)

Contract fix after review finding P2 (`--auto` contradiction): task 1653 R1 requires `--auto` to skip objective gates only while confirm/cutting/breaking taste findings pause for an explicit host yes; only headless / `--agent auto|name` subprocess runs defer them. `packages/app/src/services/refactor-run.ts` now gates taste deferral on `ledger.mode === 'headless'` only (select/seal/approve/apply; receipt reasons renamed `host-approval-required-headless` / `approval-not-authorized-headless`), so an interactive `--auto` run reaches the host `approve` gate and records the explicit host answer bound to the sealed plan; auto-eligible findings still apply with the objective gates skipped. `config/workflows/refactor-pipeline.yaml` aligns state descriptions/header with headless-only deferral, interpolates `${vars.description}` plus the backing skill/schema/fix-ladder pointer and the validated findings artifact path (`.spur/run/${vars.__runId}-refactor-findings.json`, declared as a prepare-patch `inputs:` artifact) into both the `analyze` and `prepare-patch` work items, and stays under the 1000-char prompt cap (analyze 603, prepare-patch 727; the same two medium non-blocking `agent-run-chars` warnings).

Docs reconciled to one truthful contract: `plugins/sp/commands/dev-refactor.md` (omitted `--check` wrapper-bound rule: wrapper passes the bound configured project gate literal — `qualityGateCmd` or source-local `spur self exec check`; unbound passes nothing and resolve stops `trusted-check-missing`; red baseline writes the report only, findings artifact absent; both artifacts reserved for the green report-only path), `plugins/sp/skills/code-refactoring/SKILL.md` (same `--check`/red-baseline/analysis-first wording; analyze/prepare-patch work-item inputs name description + skill/schema pointers + validated findings artifact; host seals preimage/evidence; stop-rule heading drops "verbatim"), `plugins/sp/skills/code-refactoring/references/fix-ladder.md`, `plugins/sp/skills/spur-dev/references/dev-operations.md` §17, `plugins/sp/skills/spur-dev/references/flag-glossary.md` (`--check`, `--fix` semantics and `--auto` taste pause), `docs/design/dev-refactor-command.md` (§3 wrapper rule, §7 HITL matrix self-contradiction removed — interactive `--auto` pauses, headless defers, §10 green vs red-baseline artifacts), `docs/design/workflow-owned-refactor.md` (§3 trusted check/red baseline/`--auto` pause).

Regression fixtures (`packages/app/tests/workflow/refactor-pipeline.test.ts`): interactive `--auto` taste pause with explicit host yes applying and no-yes deferring (replaces the old auto-defer assertion); `--auto` auto-eligible apply + taste gate asked for confirm findings; headless defer report reason `host-approval-required-headless`; non-empty-description fixture asserting description, `sp:code-refactoring`, `references/finding-schema.md`, `references/fix-ladder.md` and the validated findings artifact path reach both work-item prompts under `agent: auto`; omitted-check bound-literal baseline vs unbound empty `checkCommand` failing closed with `resolve:trusted-check-missing`/zero checks/zero edits.

Remediation checks: `(cd packages/app && bun test tests/workflow/refactor-pipeline.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/services/refactor-findings.test.ts)` → 58 pass / 0 fail, 721 expect() across 4 files; `bun test plugins/sp/tests/command-flag-parity.test.ts plugins/sp/tests/skill-structure.test.ts plugins/sp/tests/bootstrap-budget.test.ts scripts/commands/command-contract.test.ts` → 283 pass / 0 fail, 2393 expect() across 4 files; `bun apps/cli/src/index.ts workflow validate config/workflows/refactor-pipeline.yaml --json` → ok/valid, 2 medium non-blocking `agent-run-chars` warns (same advisory count as before); `bun apps/cli/src/index.ts workflow cost --budget config/pipeline-budgets.json --json` → PASS (10 pipelines, 0 violations); `bun run scripts/commands/validate-commands.ts --json` → `{"violations":[],"fileCount":40}`; `bun run bundle:config` → ok, `apps/cli/config/workflows/refactor-pipeline.yaml` byte-identical to source; `bunx biome check` on changed files → clean; `bun run --filter @gobing-ai/spur-app typecheck` → exit 0. Full `self exec lint` was not re-run after the earlier foreground invocation exceeded the run deadline; `gate:format-lint:changed`/`gate:typecheck:packages/app` were PASS on the prior attempt and narrow biome + app typecheck are clean on this diff.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/builtins.test.ts tests/workflow/refactor-pipeline.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |
| R2 | MET | plugins/sp/skills/code-refactoring/SKILL.md:74, plugins/sp/skills/code-refactoring/SKILL.md:94, plugins/sp/skills/taste-refactoring-api/SKILL.md:376, plugins/sp/skills/taste-refactoring-architect/SKILL.md:509, plugins/sp/skills/taste-refactoring-tests/SKILL.md:520, plugins/sp/skills/taste-refactoring-ui/SKILL.md:331, packages/app/src/services/refactor-findings.ts:1013, packages/app/src/services/refactor-run.ts:1135 |
| R3 | MET | bunx biome check config/pipeline-budgets.json config/workflows/refactor-pipeline.yaml docs/reports/workflow-owned-refactor-baseline.json packages/app/src/services/refactor-findings.ts packages/app/src/services/refactor-run.ts packages/app/src/workflow/actions/refactor-pipeline.ts packages/app/src/workflow/builtins.ts packages/app/tests/services/refactor-findings.test.ts packages/app/tests/services/refactor-run.test.ts packages/app/tests/workflow/actions/refactor-pipeline.test.ts packages/app/tests/workflow/refactor-pipeline.test.ts (PASS), bun run test-pre-check (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), cd packages/app && bun run typecheck (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/builtins.test.ts tests/workflow/refactor-pipeline.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS), bunx biome check config/pipeline-budgets.json config/workflows/refactor-pipeline.yaml docs/reports/workflow-owned-refactor-baseline.json packages/app/src/services/refactor-findings.ts packages/app/src/services/refactor-run.ts packages/app/src/workflow/actions/refactor-pipeline.ts packages/app/src/workflow/builtins.ts packages/app/tests/services/refactor-findings.test.ts packages/app/tests/services/refactor-run.test.ts packages/app/tests/workflow/actions/refactor-pipeline.test.ts packages/app/tests/workflow/refactor-pipeline.test.ts (PASS), bun run test-pre-check (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), cd packages/app && bun run typecheck (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1653

**Scope:** task 1653 surfaces — `plugins/sp/commands/dev-refactor.md`, `plugins/sp/skills/code-refactoring/SKILL.md` + `references/{finding-schema,fix-ladder,focus-detection}.md`, the four `plugins/sp/skills/taste-refactoring-{api,architect,tests,ui}/SKILL.md` `## Spur contract` sections, `plugins/sp/skills/spur-dev/references/{flag-glossary,dev-operations}.md`, `plugins/sp/README.md`, `docs/design/{dev-refactor-command,workflow-owned-refactor}.md`, `docs/{03_ARCHITECTURE,04_DESIGN}.md`, remediated `config/workflows/refactor-pipeline.yaml`, `packages/app/src/services/refactor-run.ts`, `packages/app/tests/workflow/refactor-pipeline.test.ts`, and task 1653 Plan/Solution (1650–1652 deliverables checked as context only).
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Outcome:** PASS — every attempt-1 P2/P3 finding was verified resolved from the actual source, docs and tests; R1–R3 and AC1 are MET.
**Evidence:** attempt-bound manifest `.spur/run/6b3cd13e-2226-4169-9739-66e8ddcdde15-review-evidence.json` (captured 2026-12-21T02:00:49Z, treeDigest `3e5ea90c5ccebe8a20b55fee11d826f08303b12c`; current tree unchanged since capture): all 8 gates PASS (`gate:format-lint:changed`, `gate:rules:pre`, `gate:typecheck:apps/cli`, `gate:typecheck:apps/server`, `gate:typecheck:packages/app`, `gate:test:packages/app`, `gate:test:plugins/sp`, `gate:test:scripts`). Fresh this attempt: `(cd packages/app && bun test --timeout 20000 tests/workflow/refactor-pipeline.test.ts)` → 31 pass / 0 fail, 398 expect(); `bun test plugins/sp/tests/command-flag-parity.test.ts plugins/sp/tests/skill-structure.test.ts plugins/sp/tests/bootstrap-budget.test.ts scripts/commands/command-contract.test.ts scripts/commands/flag-contract-parity.test.ts plugins/sp/tests/roles.test.ts` → 343 pass / 0 fail, 2574 expect() across 6 files; `bun run scripts/commands/validate-commands.ts --json` → `{"violations":[],"fileCount":40}` exit 0; `bun apps/cli/src/index.ts workflow validate config/workflows/refactor-pipeline.yaml --json` → `ok: true, valid: true`, two non-blocking medium `agent-run-chars` warnings (analyze 603, prepare-patch 727); `bun apps/cli/src/index.ts workflow cost --budget config/pipeline-budgets.json --json` → PASS (10 pipelines, 0 violations); `bun run bundle:config` → `apps/cli/config: ok`; `bun run plugin-smoke` → `plugin-install-smoke PASS`.

**Attempt-1 remediation verification (from source, not the report):**
- P2 `--auto` contradiction RESOLVED — host defers taste only for headless runs (`packages/app/src/services/refactor-run.ts:1135-1148`, `:1301-1307`, `:1356-1365`, `:1510-1516`; `packages/app/src/services/refactor-findings.ts:972` skips only objective gates); fixtures assert interactive `--auto` pauses for explicit host yes (applied) and no-yes (deferred) (`packages/app/tests/workflow/refactor-pipeline.test.ts:569-631`, `:723-762`), and headless defer (`:527-565`); docs align (`plugins/sp/commands/dev-refactor.md:23`, `:49-50`, `plugins/sp/skills/code-refactoring/SKILL.md:52`, `:70-72`, `:119-121`, `docs/design/dev-refactor-command.md:147-159`, `plugins/sp/skills/spur-dev/references/dev-operations.md:619`, `plugins/sp/skills/spur-dev/references/flag-glossary.md:154`, `config/workflows/refactor-pipeline.yaml:20-22`).
- P2 description/work-item briefing RESOLVED — `config/workflows/refactor-pipeline.yaml:149-155` analyze prompt interpolates `${vars.description}` plus `sp:code-refactoring` / `references/finding-schema.md`; `:255-267` prepare-patch prompt interpolates `${vars.description}`, the validated findings artifact path and `references/fix-ladder.md` and declares the findings artifact as an `inputs:` artifact; the `agent: auto` fixture asserts all of it reaches both prompts (`packages/app/tests/workflow/refactor-pipeline.test.ts:1062-1086`); skill wording matches (`plugins/sp/skills/code-refactoring/SKILL.md:74-78`, `:94-98`).
- P3 red-baseline artifacts RESOLVED — docs now state report-only on red baseline, findings artifact absent, both artifacts only on green (`plugins/sp/commands/dev-refactor.md:58-61`, `plugins/sp/skills/code-refactoring/SKILL.md:40-42`, `:113-118`, `:147-148`, `plugins/sp/skills/code-refactoring/references/fix-ladder.md:30`, `:60-61`, `docs/design/dev-refactor-command.md:196-197`, `docs/design/workflow-owned-refactor.md:46`, `plugins/sp/skills/spur-dev/references/dev-operations.md:619`).
- P3 omitted `--check` RESOLVED — wrapper bound-gate rule specified (`plugins/sp/commands/dev-refactor.md:52-57`, `plugins/sp/skills/code-refactoring/SKILL.md:51`, `:58-60`, `docs/design/dev-refactor-command.md:80-86`, `plugins/sp/skills/spur-dev/references/dev-operations.md:616`, `plugins/sp/skills/spur-dev/references/flag-glossary.md:290-295`); bound-literal and unbound fail-closed fixtures added (`packages/app/tests/workflow/refactor-pipeline.test.ts:1094-1135`).
- Prior P4 wording fixes also landed: stop-rule heading no longer claims "verbatim" (`plugins/sp/skills/code-refactoring/SKILL.md:123`), prepare-patch says the host seals preimage/evidence (`plugins/sp/skills/code-refactoring/SKILL.md:100-103`).

##### Findings (ranked)

| # | Priority | Severity | Dimension | File | Finding | Recommendation | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | P4 (advisory) | advisory | evidence | `docs/tasks6/1653_refine-dev-refactor-command-and-focused-taste-lens-repair-sk.md:102` | The temporary Codex adapter parity matrix and identity are recorded only in the task Solution text; the temporary adapter directory is no longer present, so adapter parity is not independently re-inspectable (source command/flag parity re-verified fresh via command-flag-parity/skill-structure tests and validate-commands). | Regenerate the temporary adapter / matched fixture replay in task 1654 (as the handoff assigns) or persist the parity matrix as a durable artifact. | ACCEPTED | prose |
| 2 | P4 (advisory) | advisory | usability | `plugins/sp/commands/dev-refactor.md:52` | Omitted `--check` bound-gate resolution (`qualityGateCmd` else `${spurBin:-spur} self exec check`, unbound `trusted-check-missing`) is prose executed by the invoking agent; the host validates the passed `checkCommand` and fails closed on empty (fixtures at `packages/app/tests/workflow/refactor-pipeline.test.ts:1094-1135`). | Keep the documented wrapper rule; confirm the real bound literal in task 1654's adoption run. | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | Flags routed through `refactor-pipeline.yaml` with no new flag: `plugins/sp/commands/dev-refactor.md:34-57`, `plugins/sp/skills/code-refactoring/SKILL.md:55-72`, `config/workflows/refactor-pipeline.yaml:44-98`; executor/mode selection `packages/app/src/services/refactor-run.ts:294-301`; objective-only `--auto` with interactive taste pause `packages/app/src/services/refactor-run.ts:1135-1147`, `:1301-1307`, `:1356-1365`, `:1510-1516`, `packages/app/src/services/refactor-findings.ts:972`, fixtures `packages/app/tests/workflow/refactor-pipeline.test.ts:569-631`, `:723-762`; headless defer `:527-565`; report-only `:376-418`; red baseline `:419-452`; artifacts `packages/app/src/services/refactor-run.ts:411-424`, `:2512`. `gate:test:packages/app` PASS, `gate:test:plugins/sp` PASS, `gate:test:scripts` PASS. |
| R2 | MET | Analyze/prepare-patch work items and semantic-only boundary `plugins/sp/skills/code-refactoring/SKILL.md:74-109`, workflow policy/stop rules `:111-133`; host validation/merge boundary `plugins/sp/skills/code-refactoring/references/finding-schema.md:45-57`; apply/check/rollback ladder `plugins/sp/skills/code-refactoring/references/fix-ladder.md:34-62`; focus freeze `plugins/sp/skills/code-refactoring/references/focus-detection.md:3-7`; four additive taste Spur contracts preserving native principles/inventory/mapping `plugins/sp/skills/taste-refactoring-api/SKILL.md:349-384`, `plugins/sp/skills/taste-refactoring-architect/SKILL.md:486-516`, `plugins/sp/skills/taste-refactoring-tests/SKILL.md:497-527`, `plugins/sp/skills/taste-refactoring-ui/SKILL.md:305-339`; model `verify` is descriptive only and never authoritative/executed `packages/app/src/services/refactor-findings.ts:720`, `:1013`; untrusted author tree mutation stops blocked `packages/app/tests/workflow/refactor-pipeline.test.ts:951`; workflow-owned seal/apply/check/rollback `packages/app/src/services/refactor-run.ts:1173`, `:1453`, `:1809`, `:1933`. `gate:test:plugins/sp` PASS, `gate:test:packages/app` PASS, `gate:typecheck:packages/app` PASS. |
| R3 | MET | Owner docs reconciled to the landed contract: `plugins/sp/README.md:150`, `:340`, `docs/03_ARCHITECTURE.md:253`, `docs/04_DESIGN.md:39`, `:292`, `docs/design/dev-refactor-command.md:73-86`, `:145-159`, `:188-218`, `docs/design/workflow-owned-refactor.md:25-31`, `:60-69`, `plugins/sp/skills/spur-dev/references/dev-operations.md:91`, `:613-619`, `:616`, `plugins/sp/skills/spur-dev/references/flag-glossary.md:283-299`, `:466-482`; fresh validation: validate-commands `{"violations":[],"fileCount":40}`, command/skill parity 343 pass / 0 fail (6 files), workflow validate `ok: true, valid: true`, workflow cost PASS, `bun run bundle:config` ok, `bun run plugin-smoke` PASS; no recursive dispatch / no broad grant (`plugins/sp/commands/dev-refactor.md:6` allowed-tools, `plugins/sp/skills/code-refactoring/SKILL.md:89-92`); adapter identity/parity matrix and 1654 handoff recorded at `docs/tasks6/1653_refine-dev-refactor-command-and-focused-taste-lens-repair-sk.md:102` (evidence gap: temp adapter not retained, P4 #1). `gate:test:plugins/sp` PASS, `gate:test:scripts` PASS, `gate:format-lint:changed` PASS, `gate:typecheck:apps/cli` PASS, `gate:typecheck:apps/server` PASS, `gate:typecheck:packages/app` PASS, `gate:rules:pre` PASS. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Refactor skills and entry point preserve flexibility and evidence (req: R1, R2, R3) | MET | command | `gate:test:packages/app` PASS, `gate:test:plugins/sp` PASS, `gate:test:scripts` PASS, `gate:format-lint:changed` PASS, `gate:rules:pre` PASS, `gate:typecheck:apps/cli` PASS, `gate:typecheck:apps/server` PASS, `gate:typecheck:packages/app` PASS; fresh narrow runs PASS (refactor-pipeline 31 pass, parity/skill/smoke 343 pass, validate-commands 0 violations/40, workflow validate valid, workflow cost PASS, bundle ok, plugin-smoke PASS). Flexibility and evidence verified in fixtures for report-only/red-baseline (`packages/app/tests/workflow/refactor-pipeline.test.ts:376-418`, `:419-452`), interactive `--auto` taste pause and headless defer (`:569-631`, `:527-565`), description/validated-artifact work-item briefing under `agent: auto` (`:1062-1086`), bound/unbound `--check` (`:1094-1135`); R2 static-ref anchors include `plugins/sp/skills/code-refactoring/SKILL.md:74`, `:94` and the four taste boundaries. |

**Next:** proceed to approval/done; task 1654 consumes the adapter identity and compatibility matrix for matched fixture replay and adoption evidence.

Verdict: PASS

### References

- Feature: D97

### History

- 2026-12-21T00:50:25.924Z todo → wip (system)
- 2026-12-21T02:09:09.994Z wip → testing (system)
- 2026-12-21T02:09:11.089Z testing → done (system)

