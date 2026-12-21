---
schema_version: 1
name: Certify preservation guarantees and refactor workflow performance
status: done
template: feature-impl
created_at: 2026-12-20T18:17:08.375Z
updated_at: "2026-12-21T03:40:42.056Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1653"]
done_forced: "false"
done_reason: unforced close
---

## 1654. Certify preservation guarantees and refactor workflow performance

### Background

Feature D97 R5; depends on 1653 plus 1652/1651/1650/1637. Current workflow eval drives YAML with fixture WBS (packages/app/src/workflow/pipeline-eval.ts:885-902), so direct legacy command comparison requires real matched isolated Git runs. Config/pipeline-budgets.json:4 records stage/cost semantics; existing project gates manifest supplies actual commands.

**Refine corrections (2026-12-20)**
- Pin baseline/candidate fixture and source/adapter identities, actual model/check counts and elapsed/cost with unavailable values explicit; no theoretical speedup.
- Hard preservation oracle includes exact approval, no model verify execution, source/index/scope drift, same-file prior staged/unstaged and earlier applied edits, verified rollback/recheck and interrupted unknown status. No duplicate unchanged gate except purposeful rollback restoration proof where current digest changed.
- Feature-wide receipt follows task completion; task-local gate and adoption evidence belong here, no circular completion dependency.

### Requirements

- [x] R1. Replay 1650 pinned fixture matrix via actual integrated source workflow/installed adapter, equivalent isolated real Git inputs, check command, model/executor and recorded identities; record actual gate/model/repair counts, outcomes, elapsed and available tokens/cost and artifact digests.
- [x] R2. Require no false applied/reverted/green, no unapproved or out-of-scope source changes, no test weakening, no prior edit/index loss, no model verify execution, no duplicate unchanged check, one baseline, independent per applied change and verified restored tree after rollback. Compare measured p50/sample counts and cost, resolve regressions or document adoption decision.
- [x] R3. Execute actual workflow host/subprocess, source/temporary adapter, validate/dry-run and budget, task-local lint/type/test/rules/bundle/build and applicable CF gates; publish paired report and design/budget decision; feature-wide verification after task close. No release/global plugin install.

### Acceptance Criteria

- [x] AC1 — Refactoring reliability and cost are proven against matched fixtures (req: R1, R2, R3)

Verification: paired machine-readable evidence, actual Git content/index and approval/check/rollback receipts, observed performance and full owning task gate.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:22:00.695Z

- Is speedup guaranteed? Measure; correctness and preservation mandatory.
- Feature-wide verification? After 1654 done, task-local gate owns this task.

### Design

- Use docs/reports/workflow-owned-refactor-baseline.md plus .spur/run/D97-baseline/ fixtures and expected outcomes; landed 1651 schema/1652 graph/1653 adapter evidence. Real isolated Git fixture, exact before/after working tree and index snapshot, controlled check exit independent of model, actual engine/host/subprocess and temporary installed Codex invocation. Cases report-only/red baseline, focus globs and explicit scope, malformed/duplicate conflicting findings, out-of-scope symlink/line, model verify injection, no-prompt auto vs explicit taste yes/reject/headless defer, stale approvals after earlier finding, successful apply, failed check same file prior staged/unstaged and earlier finding, rollback conflict and restored gate red, process interruption before/after mutation, external drift, source-writing check and blocked residual. Assert actual file modes/content/index and report statuses, no mock of guard under test. Unsupported change deferred truthfully.
- Compare actual legacy and candidate direct/host runs with pinned fixture source and adapter/model/config, deterministic expected outputs separately from real model runs. At least three matched healthy observations per available surface, sample/p50, actual full baseline/per-finding/restoration gate count, targeted probes and model calls, elapsed and tokens/cost nullable. Required restoration proof is distinct check of restored current tree, not redundant blind gate. Hard correctness thresholds mandatory; explain measured regression or fix and remeasure.
- Adoption report docs/reports/workflow-owned-refactor-adoption.md and .spur/run/D97-adoption/ machine-readable results, raw trace/digests/repro commands. Validate workflow/dry-run, actual E2E, bun run validate-commands, plugin-smoke, bun run --filter @gobing-ai/spur build:bundle, bun run spur-check, bun run build and applicable test-cf. Existing workflow cost --workflow refactor-pipeline --json and budget when populated; justify model query/budget changes under ADR-115. Feature completion owns spur feature check D97 --verify after task closes. No external writes/global adapter release.

### Plan

- [x] 1. Consume pinned 1650 baseline and actual 1653 adapter/graph proof, confirm fixture/identity parity (R1) — consumed docs/reports/workflow-owned-refactor-baseline.{md,json} F01–F27 oracle + fixture repos, landed 1651/1652/1653 source; regenerated the temporary Codex adapter (`superskill install sp --marketplace <worktree> --targets codex --no-global`, temp cwd `/private/tmp/spur-1654-adapter-probe`): 87 skills, manifest plugin `sp` upstream 0.4.72 / superskill 0.4.8, source↔adapter flags equal, references byte-identical, four taste skills carry Workflow boundary (D97); pinned workflow identity `sha256:a8c0090c…3533`.
- [x] 2. Execute paired actual model and controlled deterministic Git/engine fixtures; collect raw results and metrics (R1/R2) — deterministic engine+real-host-ops replay: 45 groups × 3 replicates = 135 observations, 0 harness errors, 27/27 fixtures mapped actual-vs-oracle (overall p50 103.59 ms; accept group 172.20 ms, reject 88.21 ms, baseline-red/resolve 35.95 ms); real host-executor CLI E2E 9 observations on isolated Git fixture repos (F01×3 p50 1028.57 ms, F22×3 p50 1131.08 ms, F23 rollback 1168.83 ms, F21 red 348.05 ms, F19 cutting yes 1479.52 ms); real subprocess `agent: auto` runs ×3 (`antigravity-cli`, p50 80026 ms, 2 validated findings each, report-only done); tokens/cost `null` with reason on every surface.
- [x] 3. Resolve attributable defects and rerun affected cases; document adoption decision, hard thresholds and measured tradeoffs (R2) — all H1–H15 hard preservation/gate thresholds PASS; three attributable D97 gate findings proven by full spur-check fixed and rerun: (a) two stale workflow-catalogue tests (`replay-matrix.test.ts:80`, `migrated-gates.test.ts:73`) → targeted 8 pass / 0 fail; (b) `refactor-run.ts` per-file coverage 77.43% lines → new focused host-service branch tests (`tests/services/refactor-run-branches.test.ts`, 11 tests, 192 expect()) → 99.26% funcs / 91.36% lines; (c) 52 exported declarations missing TSDoc (`test-post-check` every-export-has-tsdoc) → doc comments only (39 + 13); adoption decision ADOPT with measured tradeoffs documented; ADR-115 budget decision: modelQueries stays 2, wallClockMs/tokenCostUsd stay null.
- [x] 4. Run workflow, plugin, bundle/build and task-local gates, publish adoption report and feature completion handoff (R3) — workflow validate PASS; dry-run exit 1 dynamic-guard limit recorded; workflow cost/budget PASS; validate-commands PASS (40 commands); plugin-smoke PASS; build:bundle PASS; build PASS (rerun after fixes exit 0); test-cf PASS (1 file / 1 test); final `bun run spur-check` exit 0 (lint+typecheck PASS; 14956 pass / 0 fail, 71298 expect(), 1046 files, 159.08 s; coverage refactor-run.ts 99.26%/91.36%, refactor-findings.ts 92.86%/91.89%; test-post-check 3 rules PASS, 169.65 s total; one interim run hit unrelated host-load flake in feature-transition.test.ts, isolated rerun 21 pass / 0 fail and next full run exit 0); rule pre-check "All 49 rules passed"; durable report pair `docs/reports/workflow-owned-refactor-adoption.{md,json}` + scratch `.spur/run/D97-adoption/` published; feature-wide `spur feature check D97 --verify` deferred to batch after task close.

### Solution

Goal: certify the workflow-owned preservation-safe refactor pipeline (`config/workflows/refactor-pipeline.yaml` + `packages/app/src/services/refactor-run.ts`) against the frozen 1650 F01–F27 fixture matrix on isolated real Git inputs, measure actual gate/model/repair counts and elapsed/cost, verify the hard preservation thresholds, and publish the paired adoption report with the design/budget decision.

Non-goals: no product feature rewrite, no public CLI/verb/flag change, no production workflow/host-service behavior change, no global adapter install or release, no release commit; feature-wide `spur feature check D97 --verify` runs after this task closes.

ACs addressed: AC1 — Refactoring reliability and cost are proven against matched fixtures (req: R1, R2, R3).

**Change map**

| Site | Change |
| --- | --- |
| `docs/reports/workflow-owned-refactor-adoption.md:1` | Durable adoption report: provenance/identities (base SHA, branch, bun, CLI, lockfile digest, workflow digest, host model, subprocess `antigravity-cli`, temporary Codex adapter identity/parity), F01–F27 actual-vs-oracle replay matrix, measured host/subprocess/deterministic counts + elapsed p50 + nullable tokens/cost with reason, H1–H14 hard-threshold checklist with evidence, measured regressions/adoption decision and ADR-115 budget rationale, gate receipts, reproducibility commands. §1.1/§1.2 per-fixture elapsed p50 cells and §3 aggregates match the paired JSON (`fixtureMatrix[].actual[].elapsedP50Ms`); H1 single-writer anchor `packages/app/src/services/refactor-run.ts:2277-2278`; §5 expect counts are the observed 187/595. |
| `docs/reports/workflow-owned-refactor-adoption.json:1` | Machine-readable pair: provenance, 27-fixture replay matrix with per-variant actuals/digests/repo state, 45-tag aggregate metrics, 9 host E2E + 3 subprocess observations, 15 hard thresholds, defect fixes (expect counts corrected to observed 187/595), budget decision, 13 gate receipts, digests, reproducibility. |
| `packages/app/tests/workflow/replay-matrix.test.ts:80` | Added the canonical `refactor-pipeline` MATRIX row (`resumeRerunStates: []`, `pauseGates: []`, `entryClass: 'reconciliation-required'`) with rationale (resolve freezes a fresh run ledger; mid-run mutations reconcile from intent readback, never replay) — attributable 1652 defect proven by full gate (expected 12, received 13). |
| `packages/app/tests/workflow/migrated-gates.test.ts:73` | Named `refactor-pipeline.yaml` the documented D97 exception to the `mode: never` sweep (taste/objective gates deliberately never auto-resolved per D97 design §3/§7) while keeping the sweep for every other shipped workflow and asserting the exception's gates are exactly `confirm-scope`/`confirm-batch`/`approve`, unpaused, mode `never`. |
| `packages/app/tests/services/refactor-run-branches.test.ts:217` | New focused host-service branch coverage test file (11 tests, 187 expect()) exercising real fail-closed/hold/reconciliation paths of `refactor-run.ts`: missing ledger/attempt state, invalid resolve inputs, baseline unresolved/drift/index-unavailable/blocked, validate baseline-not-green/trust-drift/proof-drift/missing/malformed/cache/policy errors, seal/apply/approval/check/rollback tampered-plan/drift/cached-gate/reconciled-readback branches, record/report/next outcome + final-tree-drift. Assertions check real returned route, error codes and persisted state; lifts `refactor-run.ts` per-file coverage 77.43% → 91.36% lines (99.26% functions) with no production logic/threshold/suppression change. |
| `packages/app/tests/services/refactor-adoption-report.test.ts:1` | New deterministic adoption-report parity guard: parses `docs/reports/workflow-owned-refactor-adoption.md` + `.json` and asserts §1.1 F01 p50, every §1.2 variant p50 cell (values/ranges/null), §2 host/subprocess p50 cells and §3 deterministic aggregates/overall p50 equal the JSON record, so markdown drift fails the gate. |
| `packages/app/src/services/refactor-findings.ts:29` | TSDoc doc comments above 39 exported enums/interfaces/types/functions of the 1651 refactor contract surfaced by `test-post-check` `every-export-has-tsdoc`; comments only, no runtime logic change. |
| `packages/app/src/services/refactor-run.ts:63` | TSDoc doc comments above 13 exported types/interfaces of the 1652 host service surfaced by `test-post-check` `every-export-has-tsdoc`; comments only, no runtime logic change. |

**Measured evidence summary**

- Deterministic integrated replay (real engine + real host ops + real isolated Git fixtures, AgentStub): 135 observations / 45 groups, 0 harness errors; 27/27 fixtures actual-vs-oracle recorded; no false applied/reverted/green; prior staged/unstaged + index preserved (F22); verified own-hunk rollback + distinct restored-tree recheck (F23, 3 checks); drift/interruption held blocked/open with residual, never replayed (F24); F17 verify injection never executed (no `pwned`).
- Real host CLI E2E: 9 observations (F01×3 report-only p50 1028.57 ms; F22×3 apply p50 1131.08 ms; F23 rollback 1168.83 ms; F21 red baseline 348.05 ms; F19 explicit cutting yes 1479.52 ms), index/prior edits preserved, receipts under `.spur/run/<runId>/receipts/`.
- Real subprocess E2E: 3 runs with `agent: auto` → `antigravity-cli`, p50 80026 ms, report-only done with 2 validated model findings each.
- Tokens/cost: `null` with explicit reason on every surface (no telemetry exposed; unknown never zero).
- Defects proven and fixed: (a) two stale shared workflow-catalogue tests from 1652 (targeted 8 pass / 0 fail; `refactor-pipeline.test.ts` 31 pass / 0 fail); (b) `refactor-run.ts` per-file coverage below 90% (77.43% lines) fixed with focused branch tests `tests/services/refactor-run-branches.test.ts` → targeted 44 pass / 0 fail, 595 expect(), coverage 99.26% functions / 91.36% lines (`refactor-findings.ts` 92.86% / 91.89%, action 100% / 100%); (c) 52 exported declarations missing TSDoc (`test-post-check` every-export-has-tsdoc) fixed with doc comments only. Report parity guard `(cd packages/app && bun test tests/services/refactor-adoption-report.test.ts)` → 4 pass / 0 fail, 44 expect() (fault injection on a §1.2 p50 cell fails the guard). Final `bun run spur-check` **exit 0**: lint + typecheck PASS, 14956 pass / 0 fail, 71298 expect(), 1046 files, 159.08 s; `test-post-check` 3 rules PASS, total 169.65 s (one interim run hit an unrelated host-load flake in pre-existing `feature-transition.test.ts`; isolated rerun 21 pass / 0 fail and next full run exited 0).
- Gates: workflow validate PASS, workflow dry-run exit 1 (dynamic-guard limit, documented), workflow cost/budget PASS, validate-commands PASS (40), plugin-smoke PASS, `build:bundle` PASS, `bun run build` PASS (exit 0), `test-cf` PASS (1 file / 1 test), rule pre-check "All 49 rules passed", task gate light PASS.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-refactor-adoption.json:55, docs/reports/workflow-owned-refactor-adoption.json:123, docs/reports/workflow-owned-refactor-adoption.json:165, docs/reports/workflow-owned-refactor-adoption.json:4560, docs/reports/workflow-owned-refactor-adoption.json:5342, docs/reports/workflow-owned-refactor-adoption.md:65, docs/reports/workflow-owned-refactor-adoption.md:96, docs/reports/workflow-owned-refactor-adoption.md:101, docs/reports/workflow-owned-refactor-adoption.md:109, docs/reports/workflow-owned-refactor-adoption.md:110, packages/app/tests/services/refactor-adoption-report.test.ts:130, packages/app/tests/services/refactor-adoption-report.test.ts:153, packages/app/tests/services/refactor-adoption-report.test.ts:161, packages/app/tests/services/refactor-adoption-report.test.ts:181 |
| R2 | MET | docs/reports/workflow-owned-refactor-adoption.md:163, docs/reports/workflow-owned-refactor-adoption.md:167, docs/reports/workflow-owned-refactor-adoption.json:6326, docs/reports/workflow-owned-refactor-adoption.json:6418, packages/app/src/services/refactor-run.ts:2278, packages/app/tests/workflow/replay-matrix.test.ts:80, packages/app/tests/workflow/migrated-gates.test.ts:73, packages/app/tests/workflow/migrated-gates.test.ts:79, packages/app/tests/services/refactor-run-branches.test.ts:217 |
| R3 | MET | docs/reports/workflow-owned-refactor-adoption.md:183, docs/reports/workflow-owned-refactor-adoption.md:197, docs/reports/workflow-owned-refactor-adoption.md:237, docs/reports/workflow-owned-refactor-adoption.json:6457, docs/reports/workflow-owned-refactor-adoption.json:6459, docs/reports/workflow-owned-refactor-adoption.json:6495, packages/app/tests/services/refactor-adoption-report.test.ts:1 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-adoption-report.test.ts tests/services/refactor-findings.test.ts tests/services/refactor-run-branches.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/builtins.test.ts tests/workflow/migrated-gates.test.ts tests/workflow/refactor-pipeline.test.ts tests/workflow/replay-matrix.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS), cd packages/app && bun run typecheck (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), bunx biome check config/pipeline-budgets.json config/workflows/refactor-pipeline.yaml docs/reports/workflow-owned-refactor-adoption.json docs/reports/workflow-owned-refactor-baseline.json packages/app/src/services/refactor-findings.ts packages/app/src/services/refactor-run.ts packages/app/src/workflow/actions/refactor-pipeline.ts packages/app/src/workflow/builtins.ts packages/app/tests/services/refactor-adoption-report.test.ts packages/app/tests/services/refactor-findings.test.ts packages/app/tests/services/refactor-run-branches.test.ts packages/app/tests/services/refactor-run.test.ts packages/app/tests/workflow/actions/refactor-pipeline.test.ts packages/app/tests/workflow/migrated-gates.test.ts packages/app/tests/workflow/refactor-pipeline.test.ts packages/app/tests/workflow/replay-matrix.test.ts plugins/sp/.spur/typecheck.tsbuildinfo (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1654

**Scope:** task 1654 surfaces — `docs/reports/workflow-owned-refactor-adoption.md`, `docs/reports/workflow-owned-refactor-adoption.json`, `packages/app/tests/services/refactor-adoption-report.test.ts`, `packages/app/tests/services/refactor-run-branches.test.ts`, `packages/app/tests/workflow/replay-matrix.test.ts`, `packages/app/tests/workflow/migrated-gates.test.ts`, TSDoc comments in `packages/app/src/services/refactor-findings.ts` / `packages/app/src/services/refactor-run.ts`, and task 1654 Plan/Solution/Review; 1650–1653 deliverables treated as context.
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS
**Evidence:** attempt-bound manifest `.spur/run/a6172d7d-9ecd-4b8b-9a6c-2a7a81b7113a-review-evidence.json` (captured 2026-12-21T03:30:24Z, treeDigest `b8672dc20bd8da0753824d1b67bb506babe7da30`): all eight captured gates PASS (`gate:format-lint:changed`, `gate:rules:pre`, `gate:typecheck:apps/cli`, `gate:typecheck:apps/server`, `gate:typecheck:packages/app`, `gate:test:packages/app`, `gate:test:plugins/sp`, `gate:test:scripts`). Fresh this attempt (remediation verification from the actual files/tests, not the remediation report): `(cd packages/app && bun test --timeout 20000 tests/services/refactor-adoption-report.test.ts)` -> 4 pass / 0 fail, 44 expect(); `(cd packages/app && bun test --timeout 20000 tests/services/refactor-run-branches.test.ts)` -> 11 pass / 0 fail, **187 expect()**; `(cd packages/app && bun test --timeout 20000 tests/services/refactor-run-branches.test.ts tests/services/refactor-run.test.ts tests/workflow/refactor-pipeline.test.ts)` -> 44 pass / 0 fail, **595 expect()**; `(cd packages/app && bun test --timeout 20000 tests/workflow/replay-matrix.test.ts tests/workflow/migrated-gates.test.ts)` -> 8 pass / 0 fail, 49 expect(); `(cd packages/app && bun test --timeout 20000 tests/workflow/refactor-pipeline.test.ts)` -> 31 pass / 0 fail, 398 expect(). Parity recomputed independently: median elapsed per tag over all 45 tags from `.spur/run/D97-adoption/replay-results.json` (135 observations) equals `docs/reports/workflow-owned-refactor-adoption.json` `fixtureMatrix[].actual[].elapsedP50Ms` (0 mismatches); MD §1.1 F01 `126.57` (`md:65`), every §1.2 cell (`md:96-110`), §2 host/subprocess p50 (`1028.57`/`1131.08`/`1112.24`/`80026`) and §3 aggregates (`172.20`/`88.21`/`35.95`/`103.59`) all equal the JSON record. Digest reconciliation: workflow sha256 `bf97b774…`, baseline MD `dd8fc090…`, baseline JSON `ae488aee…`, lockfile `64dbaa97…`, `refactor-run.ts` `fe4aec7a…`, `refactor-findings.ts` `5b041a50…`, branch test `6346806b…`, replay scratch `501396c0…`, host scratch `74024abb…` match JSON `digests`; all 13 gate receipt log sha256 hashes match the current log files. H1 anchor verified at `packages/app/src/services/refactor-run.ts:2277-2278` (doc comment then `export async function recordRefactorOutcome(`).

**Attempt-1 remediation verification (from source/tests, not the report):**

| Prior finding | Verified status | Evidence |
| --- | --- | --- |
| P2 (major): MD §1.1/§1.2 per-fixture elapsed-p50 cells contradicted paired JSON | RESOLVED | `docs/reports/workflow-owned-refactor-adoption.md:65` (`126.57`), `:96` (`126.57`), `:101` (`245.11 / 173.15 / 176.51`), `:109` (`836.05`), `:110` (`28.35–110.71`) equal JSON `docs/reports/workflow-owned-refactor-adoption.json:165`, `:965`, `:1093`, `:1127`, `:1161`, `:2196`; independent median recomputation over all 45 tags from `.spur/run/D97-adoption/replay-results.json` gives 0 mismatches. New deterministic parity guard `packages/app/tests/services/refactor-adoption-report.test.ts:129-192` parses MD+JSON and asserts §1.1 F01, all §1.2 cells/range/null, §2 host/subprocess p50s and §3 aggregates; fresh run 4 pass / 0 fail, 44 expect(); included in manifest `gate:test:packages/app` and `gate:format-lint:changed`. |
| P3: MD §5 + JSON defectFixes expect counts 192/600 | RESOLVED | `docs/reports/workflow-owned-refactor-adoption.md:197` now reads `11 focused host-service branch tests, 187 expect()` and `44 pass / 0 fail, 595 expect()`; JSON `docs/reports/workflow-owned-refactor-adoption.json:6457` (`187 expect()`) and `:6459` (`595 expect()`). Fresh runs reproduce exactly 187 and 595 (`packages/app/tests/services/refactor-run-branches.test.ts`, combined 3-file run). |
| P3: H1 anchor `refactor-run.ts:2263+` was off | RESOLVED | `docs/reports/workflow-owned-refactor-adoption.md:167` now cites `packages/app/src/services/refactor-run.ts:2277-2278`; line 2277 is the single-writer doc comment and line 2278 is `export async function recordRefactorOutcome(`. |
| P4: TSDoc "comments only" claim not diff-verifiable (untracked files) | STILL ACCEPTED | `packages/app/src/services/refactor-run.ts:63`; retained as P4 finding #2 below. |

##### Findings (ranked)

| # | Priority | Severity | Dimension | File | Finding | Recommendation | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | P4 (advisory) | advisory | docs/hygiene | `docs/tasks6/1654_certify-preservation-guarantees-and-refactor-workflow-perfor.md:60` | Task Plan step 3's historical note still says "11 tests, 192 expect()" while the corrected durable reports (`docs/reports/workflow-owned-refactor-adoption.md:197`, `docs/reports/workflow-owned-refactor-adoption.json:6457`), the Solution change map and fresh runs show 187. The published deliverables and Solution are correct; only the Plan log note is stale. | Update `192` to `187` in the Plan note on the next task-file edit (no deliverable impact). | ACCEPTED | prose |
| 2 | P4 (advisory) | advisory | documentation/verification | `packages/app/src/services/refactor-run.ts:63` | `refactor-findings.ts` and `refactor-run.ts` remain untracked in this worktree, so the prior "52 exported declarations documented, comments only" claim still cannot be diff-verified against a pre-1654 baseline; current evidence is doc comments above top-level exports, JSON current-file digests (`fe4aec7a…`, `5b041a50…`), `gate:test:packages/app` PASS, and the full-gate `test-post-check` 3-rules PASS log recorded in JSON `gates.receipts`. | Commit/snapshot 1651/1652 sources before comment-only sweeps so the diff is auditable; no code change required now. | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | Deterministic fixture matrix replayed: 27 fixtures (`docs/reports/workflow-owned-refactor-adoption.json:123` `fixtureMatrix`), 45 tags × 3 = 135 observations in `.spur/run/D97-adoption/replay-results.json`, overall p50 103.59 ms (`json:55`), F01 actual p50 126.57 ms (`json:165`), F17 206.64 ms (`json:965`), F19-yes/no/defer 245.11/173.15/176.51 ms (`json:1093/1127/1161`), F26-all 836.05 ms (`json:2196`); real host E2E 9 observations p50 1112.24 ms (`json:4560`), real subprocess E2E 3 `antigravity-cli` runs p50 80026 ms (`json:5342`); tokens/cost null with reason; identities/digests pinned (workflow sha256, baseline md/json, lockfile, adapter manifest `147f0de0…`) match current files; MD §1.1/§1.2 p50 cells (`docs/reports/workflow-owned-refactor-adoption.md:65`, `:96-110`) equal the JSON record (verified by independent median recomputation over all 45 tags, 0 mismatches, and by the new parity guard `packages/app/tests/services/refactor-adoption-report.test.ts:130`, fresh 4 pass / 44 expect); fresh branch 11 pass / 187 expect, combined 44 pass / 595 expect, pipeline 31 pass / 398 expect, catalogue 8 pass / 49 expect. `gate:test:packages/app` PASS. |
| R2 | MET | All 15 hard thresholds H1–H15 PASS (`docs/reports/workflow-owned-refactor-adoption.md:163-181`, H1 `:167`; JSON `hardThresholds` `docs/reports/workflow-owned-refactor-adoption.json:6326`), adoption decision ADOPT (`json:6418`). Preservation: F22 prior staged/unstaged + index preserved; F23 own-hunk rollback + restored digest = preimage + distinct restored-gate PASS (3 checks); F24 drift/interrupted blocked/open `noReplay=true`; F17 `verify` never executed (`injectedFileExists=false`); F19 no/defer 0 edits; F26 per-finding checks with explicit taste rejection; finite cursor `iterationBound: 96`. H1 single-writer anchor corrected and verified: `packages/app/src/services/refactor-run.ts:2277-2278` (`recordRefactorOutcome`); catalogue tests updated (`packages/app/tests/workflow/replay-matrix.test.ts:80`, `packages/app/tests/workflow/migrated-gates.test.ts:73`, `:79`; fresh 8 pass / 49 expect). `gate:test:packages/app` PASS, `gate:typecheck:packages/app` PASS. |
| R3 | MET | Gates executed and receipts reconcile: `workflow validate` ok:true/valid:true receipt (`docs/reports/workflow-owned-refactor-adoption.json:6495`); dry-run exit 1 documented dynamic-guard limit (`md:244`); `workflow cost` runs 3 / terminalRuns 0 / null budgets (`md:245`); budget gate PASS 10 pipelines / 0 violations (`md:246`); validate-commands 40 (`md:247`); plugin-smoke, build:bundle, build (`md:248-250`); final `bun run spur-check` exit 0, lint+typecheck PASS, 14956 pass / 0 fail, 71298 expect(), 1046 files, coverage `refactor-run.ts` 99.26% funcs / 91.36% lines, `refactor-findings.ts` 92.86% / 91.89%, `test-post-check` 3 rules PASS (`md:251`, full-gate log sha matches JSON `gates.receipts`); test-cf 1 file / 1 test (`md:252`); rules 49 pass (`md:253`). Paired report defect-fix counts corrected (`docs/reports/workflow-owned-refactor-adoption.md:183-197`, `docs/reports/workflow-owned-refactor-adoption.json:6457`, `:6459`) and reproducible fresh (187 / 595); new parity guard `packages/app/tests/services/refactor-adoption-report.test.ts:1` is under 1654 scope, included in manifest `gate:test:packages/app` and `gate:format-lint:changed`, and passes fresh (4 pass / 44 expect); ADR-115 budget decision recorded (`json:6481`); feature-wide `spur feature check D97 --verify` deferred to batch after task close. All 13 gate receipt log sha256 hashes match current files. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Refactoring reliability and cost are proven against matched fixtures (req: R1, R2, R3) | MET | command | Manifest `.spur/run/a6172d7d-9ecd-4b8b-9a6c-2a7a81b7113a-review-evidence.json` (treeDigest `b8672dc20bd8da0753824d1b67bb506babe7da30`) gates PASS: `gate:test:packages/app`, `gate:test:plugins/sp`, `gate:test:scripts`, `gate:typecheck:packages/app`, `gate:typecheck:apps/cli`, `gate:typecheck:apps/server`, `gate:format-lint:changed`, `gate:rules:pre`. Durable paired evidence: 135 deterministic observations / 27 fixtures (`docs/reports/workflow-owned-refactor-adoption.json:55`, `:123`), 9 host E2E (`:4560`), 3 subprocess E2E (`:5342`), H1–H15 PASS (`:6326`), ADOPT decision (`:6418`), budget decision (`:6481`), 13 gate receipts (`:6495`...); MD↔JSON parity now holds (`docs/reports/workflow-owned-refactor-adoption.md:65`, `:96-110`, fresh parity guard 4 pass / 44 expect) and expect counts are 187/595 (`docs/reports/workflow-owned-refactor-adoption.md:197`, `json:6457`, `:6459`, fresh reproduced). Fresh this attempt: parity 4 pass / 44 expect, branch 11 pass / 187 expect, combined 44 pass / 595 expect, pipeline 31 pass / 398 expect, catalogue 8 pass / 49 expect. |

##### Evidence gaps (named, not hidden)

- **TSDoc-only claim:** `packages/app/src/services/refactor-findings.ts` and `packages/app/src/services/refactor-run.ts` are untracked, so the comments-only sweep is not diff-auditable against a pre-1654 baseline (P4 #2).
- **Temporary Codex adapter:** identity/parity recorded in JSON and re-verified only against recorded manifest sha256/identity (`147f0de0…`); no fresh end-to-end run through the Codex adapter (real subprocess surface is `agent: auto` → `antigravity-cli`).
- **Full gate this attempt:** `bun run spur-check` and `bun run build` were not re-run (heavyweight, excluded per review instructions); reliance is on the attempt manifest's 8 captured gates on the current treeDigest plus fresh narrow tests and sha256-verified gate receipts/logs.

**Next:** none blocking — all requirements and AC1 are MET on the current tree; attempt-1 P2/P3 findings verified RESOLVED; remaining P4 advisories are ACCEPTED (non-blocking). Proceed to `done` certification.

Verdict: PASS

### References

- Feature: D97

### History

- 2026-12-21T03:03:28.408Z todo → wip (system)
- 2026-12-21T03:40:40.992Z wip → testing (system)
- 2026-12-21T03:40:42.051Z testing → done (system)

