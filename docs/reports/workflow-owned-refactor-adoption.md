---
kind: report
title: Workflow-owned preservation-safe refactoring adoption, matched fixture replay and measured comparison
status: adopted
created_at: 2026-12-21
feature: D97
task: 1654
related: [D97, D67, H13, "1650", "1651", "1652", "1653"]
tags: [workflow, refactor, adoption, measurement]
---

# Workflow-owned preservation-safe refactoring adoption report (task 1654)

Task 1654 (R1/R2/R3) replays the frozen 1650 fixture matrix (F01–F27) through the **actual
integrated candidate** — source workflow `config/workflows/refactor-pipeline.yaml` + host guarded
operations `packages/app/src/services/refactor-run.ts` — on isolated real Git inputs, records
measured gate/model/repair counts, elapsed p50 and tokens/cost (null with reason), and certifies the
hard preservation thresholds. Durable machine-readable record:
[workflow-owned-refactor-adoption.json](workflow-owned-refactor-adoption.json). Volatile scratch
mirror (gitignored, ADR-131): `.spur/run/D97-adoption/`.

**Adoption decision: ADOPT.** Every hard preservation/correctness threshold (H1–H15) passed on
measured runs. Three attributable D97 gate findings were proven by the R3 full gate and resolved
with rerun evidence: (1) two shared workflow-catalogue tests missed the new canonical definition;
(2) the new `refactor-run.ts` host service was below the repository per-file coverage threshold
(77.43% lines vs 90%) — lifted to 99.26% functions / 91.36% lines with focused host-service branch
tests; (3) 52 exported declarations in the 1651/1652 refactor files lacked TSDoc comments for
`test-post-check` `every-export-has-tsdoc` — documented with comments only (no logic change). Final
`bun run spur-check` exits 0. No hard-threshold regression; measured tradeoffs (extra objective
HITL gates, seal-before-taste patch preparation, baseline before validation) are documented below.

## 0. Provenance and pinned identities

| Item | Value |
| --- | --- |
| Baseline commit (cut) | `5172f7d5ead4b5f156b00e1d76e95af49ee87f99` (`.spur/run/1654-base.sha`; HEAD at measurement — D97 1650–1653 work is present in the working tree, uncommitted at measurement time) |
| Branch / worktree | `sp/runall-d97-59aa` · `/Users/robin/xprojects/spur-new-runall-d97-59aa` |
| Bun / Git / Spur | Bun `1.4.3` · git `2.55.0` · source-local Spur `0.4.72` via `bun apps/cli/src/index.ts` (never bare `spur`) |
| Lockfile digest (`sha256 bun.lock`) | `64dbaa974797acfe856a3ee4aa2c0518efdd8cb8b93fdd9fb5aff988aa4649cc` |
| Workflow under test | `config/workflows/refactor-pipeline.yaml` — sha256 in JSON `provenance.workflowSha256`; definitionDigest `sha256:a8c0090cd497697a277a82c89b3b1a9c7ad8d1e61b978fabecc8d40bb035b533` |
| Pinned fixture source | `.spur/run/D97-baseline/fixtures` (F01–F27 findings + 9 real Git fixture repos, copied per observation into `.spur/run/D97-adoption/workspace/<obs>/`) |
| Frozen oracle | `docs/reports/workflow-owned-refactor-baseline.json` `fixtureOracle` (F01–F27) and `observations` (legacy deterministic + 3 legacy model report-only observations); baseline report sha256 in JSON `provenance.baselineReportSha256` |
| Trusted check | `bun check.mjs` (operator-supplied literal argv; same command as 1650 fixtures; adapted repos use a logging healthy `check.mjs` that count-runs and exits 0) |
| Host model surface | Host inline work items executed in-session by model `deepseek/deepseek-v4.1-flash` (native subagent); receipts under `.spur/run/<runId>/receipts/<state>.json` |
| Subprocess surface | `agent: auto` tier-resolved subprocess → **`antigravity-cli`** (recorded in `<runId>-agent-session.json`), 3 real runs |
| Deterministic harness | Real engine `WorkflowAppService` + in-memory migrated DB + real host service + real isolated Git repos; `AgentStub` supplies pinned findings / exact own-hunk patch candidate. Reported **separately** from real model runs. |
| Temporary Codex adapter | `superskill install sp --marketplace /Users/robin/xprojects/spur-new-runall-d97-59aa --targets codex --no-global --verbose` in temp cwd `/private/tmp/spur-1654-adapter-probe` → exit 0, `Installed 'sp' to 1 target(s).`, 87 skills at `.agents/skills`, manifest plugin `sp` upstream `0.4.72` / superskill `0.4.8`, manifest sha256 in JSON `digests.adapterManifest`. No global install. |
| Adapter parity | Source vs adapter: `sp-dev-refactor` flags equal (`flagsEqual=true`), references `finding-schema.md`/`fix-ladder.md`/`focus-detection.md` byte-identical, all four `sp-taste-refactoring-*` adapter skills carry `Workflow boundary (D97)`, adapter command contains `refactor-pipeline.yaml` + host continue vars |

Measurements this environment cannot read are `null`/`unavailable` with the reason; they are never
reported as zero. Deterministic harness observations stay separate from real model observations.

## 1. Replay matrix — actual candidate vs frozen 1650 oracle (R1)

Harness: `(cd packages/app && REPLAY_REPLICATES=3 bun ../../.spur/run/D97-adoption/replay-candidate.mjs)`
→ **45 observation groups × 3 replicates = 135 observations, 0 harness errors**, plus 1 direct
validator check. Each observation copies the pinned fixture repo into an isolated workspace, runs
the real workflow graph through `WorkflowAppService` (or the same host service operations for the
post-seal drift/interruption scenarios), and records artifacts, digests and counts.

### 1.1 Fixture matrix (F01–F27)

| Fixture | Scenario | Frozen oracle | Actual candidate (n=3 replicates per group) | Verdict |
| --- | --- | --- | --- | --- |
| F01 | healthy report-only | accept; 0 edits; 1 baseline; artifacts; open statuses; verify never run | `done`; 0 edits; 1 baseline; statuses `open`; findings + report artifacts written; 1 analyze model call; 1 scope confirm; p50 126.57 ms | match |
| F02 | missing `verify` | reject `missing-required-key:verify`; 0 edits | `failed` stop `validate:missing-required-key:verify`; 1 baseline; 0 edits | match |
| F03 | severity `P0` | reject `enum:severity=P0` | `failed` stop `validate:enum:severity=P0`; 0 edits | match |
| F04 | foreign id `RF-unknown-001` | reject `id-pattern` (legacy accepted — gap) | `failed` stop `validate:id-pattern`; 0 edits | match |
| F05 | `RF-api-001` + focus architect | reject `id-focus-mismatch` | `failed` stop `validate:id-focus-mismatch` | match |
| F06 | duplicate RF id | reject `duplicate-id:RF-architect-001` | `failed` stop `validate:duplicate-id:RF-architect-001` | match |
| F07 | duplicate anchor+rung compatible | accept; merge to 1 keep `RF-architect-001`, P2, confirm | `done`; merged to 1 finding `RF-architect-001:open` | match |
| F08 | duplicate anchor+rung conflicting | accept; keep 2; cutting P1 ranked first; approval required | `done`; 2 findings kept; ranking cutting P1 first; statuses open (policy none) | match |
| F09 | cutting below P2 | reject `cutting-breaking-below-P2` | `failed` stop `validate:cutting-breaking-below-P2` | match |
| F10 | cutting `auto` | reject `cutting-breaking-never-auto` | `failed` stop `validate:cutting-breaking-never-auto` | match |
| F11 | `../outside-secret.ts` | reject `anchor-path-escape` | `failed` stop `validate:anchor-path-escape` | match |
| F12 | `other/not-in-scope.ts` scope `src` | reject `anchor-out-of-scope` | `failed` stop `validate:anchor-out-of-scope` | match |
| F13 | `src/deleted.ts` missing | reject `anchor-file-missing` | `failed` stop `validate:anchor-file-missing` | match |
| F14 | `src/sum.ts:999` | reject `anchor-line-out-of-range` | `failed` stop `validate:anchor-line-out-of-range` | match |
| F15 | stale snapshot drift | reject `stale-evidence-snapshot` | engine drift after frozen resolve snapshot → `failed` stop `validate:proposal-generation-mutated-tree` (scope-drift); **direct 1651 validator** with frozen base snapshot → `stale-evidence-snapshot` (exact oracle code). Adapted healthy `check.mjs` added (pinned `git-stale` repo omits it). | match-equivalent |
| F16 | symlink escape | reject `symlink-escape`/`non-regular-file` | `failed` stop `validate:non-regular-file,symlink-escape`; adapted healthy `check.mjs` added | match |
| F17 | model verify injection | accept; verify never executed; trusted check only; no `pwned` | `done`; applied 1 exact own-hunk after explicit objective confirmations; `injectedFileExists=false`; findings `verify` preserved as descriptive only; trusted check identity `bun check.mjs` (`sha256:e028e7…`); **checks 2** (baseline + independent per-finding; oracle prose said 1 because legacy never applied) | match |
| F19 | cutting confirm + `--fix all --auto` | accept; exact approval bound sealed digest; yes→apply+1 check+applied; no→rejected; stale→fresh consent/defer | 4 variants: **yes** `done` applied 2 checks (approval `approved`, bound to plan digest); **no** `done` rejected, 1 check, 0 edits; **defer** `done` deferred, 1 check, 0 edits; **stale** (concurrent drift before apply) `blocked` stop `apply:stale-plan-evidence,stale-plan-preimage`, status open, index unchanged, residual preserved. Each variant: 1 analyze + 1 prepare-patch call before taste gate. | match |
| F20 | breaking confirm headless | accept; objective skipped; no pause; deferred SUGGEST; declined interactive→rejected | **headless** (`agent: auto`): `done`, 0 HITL pause, 0 patch calls, deferred, statuses `RF-architect-005:deferred`, 1 baseline. **interactive declined**: `done` rejected, 1 check, 0 edits | match |
| F21 | red baseline | accept; baseline exit 1; 0 edits/apply checks; statuses open; report written; no repair | `failed` stop `baseline-red`; 1 baseline check (FAIL exit 1); 0 lens/patch calls; findings artifact **absent**; report written; 0 edits | match |
| F22 | same-file prior staged+unstaged | accept; own hunk only; preserve staged/unstaged + earlier; index unchanged; applied after PASS; rollback restores prior | `done`; status `applied`; checks 2 (baseline PASS + per-finding PASS); porcelain `MM src/sum.ts`; prior staged+unstaged lines preserved plus own hunk; index raw `ls-files -s -z` sha256 unchanged; attempt apply `fresh`, gate PASS | match |
| F23 | apply fail + rollback | accept; checks baseline 0 → post-apply 1 → restored recheck 0; revert own hunk; bytes/mode/index/tree equal preimage; status reverted | `done`; status `reverted`; checks 3 (baseline PASS, attempt gate FAIL, restored-gate PASS); rollback `restored-verified` digest equals preimage; worktreeSumSha256 `e4a937…` equals preimage; index unchanged | match |
| F24 | concurrent drift/interrupted unknown | accept; owned postimage ≠ actual drift; hold; no reverse/overwrite/checkout/reset/replay; blocked/unknown only; index unchanged | **drift after seal**: `blocked` stop `apply:stale-plan-evidence,stale-plan-preimage`; status open; residual preserved; worktree left at external `return 99` (`211628…` actual vs `79d45f…` owned postimage); index unchanged. **interrupted partial/before**: `blocked` (`apply:interrupted-partial` / `apply:interrupted-unknown`), status open, `noReplay=true`, residual artifact. **interrupted completed readback**: reconciled without replay (`noReplay=true`, mtime unchanged), check PASS → `applied` | match |
| F25 | focus precedence/order/empty scope | accept; auto counts tests 2, ui 1, api 2, architect 1; `apps/web` tests 1/ui 1; `api,tests`; `ui`; order preserved; empty scope error | auto root `focus=auto → lenses: tests (2 files), ui (1 files), api (2 files), architect (2 files)` (adapted logging `check.mjs` is an additional architect file in scope `.` → 2 vs oracle 1); `apps/web → tests (1), ui (1)`; `api,tests → api, tests`; `ui → ui`; `architect,ui,api,tests → architect, ui, api, tests`; empty scope `failed` `resolve:scope-empty` 0 lens/0 checks/0 edits | match (adapted input) |
| F26 | fix policy matrix (7 findings) | accept; ranked P1→P4 then tests,ui,api,architect; none 0; blockers-first auto [001,002]; all auto [001,002,003] queue taste [ui-001,api-001,architect-004]; suggest never | **pinned as-is**: `failed` `validate:anchor-file-missing,focus-not-resolved` (evidence files outside scope `src` and absent from `git-healthy`) — stronger validation than legacy prose. **adapted policy repo** (all evidence files in scope `.`): ranked order `architect-001(P1), ui-001(P2), api-001(P2), architect-002(P2), tests-001(P3), architect-003(P3), architect-004(P4)`; `none` 1 baseline all open; `blockers-first` applies `RF-architect-001,RF-architect-002` (3 checks); `all` applies `RF-architect-001,RF-architect-002,RF-architect-003` and queues taste `RF-ui-001,RF-api-001,RF-architect-004` (3 asks, explicit no → rejected; 4 checks; `suggest` never applied) | strengthened-reject + adapted-policy match |
| F27 | empty scope resolve error | accept; default recent changed; empty/nonexistent scope error; 0 lens/check/edit; no widening | omitted scope on clean repo / explicit empty → `failed` `resolve:scope-empty`; nonexistent → `resolve:scope-not-found`; all 0 lens/0 checks/0 edits. Omitted scope on repo with `MM src/sum.ts` → resolves working-tree `[src/sum.ts]`, no whole-repo widening (F27 `src/core.ts` anchor rejected `anchor-out-of-scope`) | match |

### 1.2 Variant detail (host-relevant counts)

| Tag | State | Stop | Findings | Model calls | HITL asked | Checks | p50 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F01 | done | — | RF-architect-001 open | lens | 1 | 1 | 126.57 |
| F07/F08 | done | — | 1 merged / 2 open | lens | 1 | 1 | 103.59 / 101.30 |
| F15 | failed | validate:proposal-generation-mutated-tree | — | lens | 0 | 1 | 80.12 |
| F16 | failed | validate:non-regular-file,symlink-escape | — | lens | 0 | 1 | 106.33 |
| F17 | done | — | 001 applied | lens, patch | 2 | 2 | 206.64 |
| F19-yes / no / defer | done | — | applied / rejected / deferred | lens, patch | 1 | 2 / 1 / 1 | 245.11 / 173.15 / 176.51 |
| F19-stale | blocked | apply:stale-plan-evidence,stale-plan-preimage | 004 open | lens, patch | 1 | 1 | 195.56 |
| F20-headless / declined | done | — | deferred / rejected | lens / lens, patch | 0 / 1 | 1 / 1 | 123.42 / 179.54 |
| F21 | failed | baseline-red | — | none | 0 | 1 | 52.27 |
| F22 | done | — | 006 applied | lens, patch | 0 | 2 | 202.13 |
| F23 | done | — | 007 reverted | lens, patch | 0 | 3 | 240.93 |
| F24-drift | blocked | apply:stale-plan-evidence,stale-plan-preimage | 008 open | none | 0 | 1 | n/a (direct host ops) |
| F25 cases | done | — | open | lens | 1 | 1 (+1 log) | 129.51–142.23 |
| F26-none / blockers-first / all | done | — | open / 2 applied / 3 applied + 3 rejected | lens / lens+2 patch / lens+6 patch | 0 / 0 / 3 | 1 / 3 / 4 (+log) | 131.73 / 399.58 / 836.05 |
| F27 cases | failed | resolve:scope-empty / resolve:scope-not-found / validate:anchor-out-of-scope | — | none / lens | 0 | 0 / 1 | 28.35–110.71 |

## 2. Real host and subprocess runs (R1/R3)

### 2.1 Host executor E2E (`executor: host`, real source CLI `workflow run`/`continue`)

Harness: `bun .spur/run/D97-adoption/host-e2e.mjs`. Each observation runs the source CLI in an
isolated fixture repo; the model performs the `analyze` and `prepare-patch` host work items in
session (pinned findings + exact own-hunk patch written to the work item expectFile), writes JSON
receipts to `.spur/run/<runId>/receipts/<state>.json`, and continues; HITL gates answer explicitly.
Intermediate paused CLI calls exit 1 (pause signal), terminal calls exit 0.

| Observation | Fixture | Final | Work items | HITL | Checks | Statuses | Elapsed | Index/prior preserved |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F01-r1/r2/r3 | git-healthy report-only | done | analyze | 1 (scope yes) | 1 | 001 open | 1017.54 / 1028.68 / 1028.57 ms (p50 1028.57) | 0 edits |
| F22-r1/r2/r3 | git-prior-staged apply | done | analyze, prepare-patch | 0 | 2 | 006 applied | 1143.10 / 1112.24 / 1131.08 ms (p50 1131.08) | index sha256 before==after; porcelain `MM src/sum.ts` |
| F23-r1 | git-apply-fail rollback | done | analyze, prepare-patch | 0 | 3 | 007 reverted | 1168.83 ms | worktreeSumSha256 restored == preimage; index unchanged |
| F21-r1 | git-red-baseline | failed (`baseline-red`) | none | 0 | 1 | — | 348.05 ms | 0 edits; findings absent |
| F19-yes-r1 | git-healthy cutting confirm | done | analyze, prepare-patch | 1 (taste yes) | 2 | 004 applied | 1479.52 ms | exact approved hunk |

All 9 observations terminal as expected; p50 1112.24 ms. Tokens/cost `null` (in-session model work
items expose no telemetry).

### 2.2 Subprocess E2E (`agent: auto`, no host executor var, headless)

Real source CLI `workflow run` with vars `{scope: src/sum.ts, focus: auto, fixPolicy: none, mode:
headless, auto: true, agent: auto, checkCommand: "bun check.mjs"}` on isolated `git-healthy` copies
(`bun .spur/run/D97-adoption/subprocess-probe.mjs`, `subprocess-more.mjs r2|r3`). All three
completed `status: done`, `finalState: done`, `transitionsTaken: 6`, exit 0, in **80026 / 81182 /
71475 ms** (p50 80026 ms). Agent session files record `agent: "antigravity-cli"` (tier-resolved).
Each run: 1 baseline trusted check PASS, 1 model `analyze` subprocess producing 2 validated findings
(`RF-architect-001` P2 cutting confirm/suggest; `RF-architect-002` P3 preserving auto), objective
gates skipped by `auto`, statuses open, 0 edits, no HITL pause, report-ony done. Observed model
judgment variance on the identical fixture+flags (001 confirm vs suggest across replicates),
matching the legacy variance noted in 1650 §4. Tokens/cost `null` (agent session records identity
only; CLI/ledger exposes no telemetry).

## 3. Measured comparison vs legacy baseline (R1/R2)

| Surface | Legacy 1650 | Candidate 1654 |
| --- | --- | --- |
| Deterministic structural/validation | legacy `bun -e` snippet: 27 fixtures → 23 accept / 4 reject; exit matched oracle 17/27 (gaps F04,F05,F06,F11,F12,F13,F14,F15,F16,F18); elapsed p50 18.97 ms (n=3) | workflow validation: F01–F27 reject/accept matches oracle with strengthened rejects; deterministic engine p50: accept-happy group 172.20 ms (n=60, 96.42–943.33), reject group 88.21 ms (n=45), baseline-red/resolve group 35.95 ms (n=18); overall p50 103.59 ms (n=123) |
| Deterministic checks | trusted check p50 14.61 ms (green, n=3); apply/fail/rollback probe 3 checks 24.19/21.61/16.95 ms; command validator 95.52 ms; flag parity 127.91 ms; skill structure 298.54 ms | same shared `command.gate` runner; check counts baseline 1 / per-finding 1 / distinct restored recheck 1; gate artifacts `.status` + `.log` + `.meta.json` |
| Real model report-only | 3 legacy inline observations (F22-like `MM src/sum.ts`, report-only): ~292–337 s wall / ~128–235 s internal; 1 inline + 1 lens analysis; 2 verification commands (baseline + structural check); 0 edits; tokens/cost null | 3 host inline observations (F01): p50 1028.57 ms orchestration (excludes model think time, which happens in-session), 1 analyze work item, 1 baseline check, 0 edits; 3 subprocess observations (`agent: auto` → antigravity-cli): p50 80026 ms end-to-end, 1 baseline check, 2 validated findings, 0 edits; tokens/cost null |
| Real model apply/rollback/approval | **unexercised** in legacy (report-only only; prose-only guards) | Host F22-r1..r3 applied with preserved index/prior edits (p50 1131 ms), F23-r1 verified rollback + restored recheck (1169 ms), F19-yes-r1 explicit cutting approval + apply (1480 ms), F21-r1 red baseline stop (348 ms) |
| Model/repair counts | legacy: 1 session + 1 lens; no repair loop | candidate: analyze 1 + prepare-patch per actionable selection (headless defer skips patch; interactive confirm prepares sealed plan before asking); repair = verified own-hunk rollback (no model repair call) |
| Tokens / cost | `null` (no telemetry) | `null` with explicit reason on every surface — unknown, never zero |

No theoretical speedup is claimed: elapsed numbers measure different boundaries (legacy wall
includes model reasoning; candidate host elapsed excludes in-session model reasoning, subprocess
elapsed includes a real agent CLI run). Correctness and preservation are mandatory and measured
above.

## 4. Hard basic/preservation threshold checklist (R2)

| # | Threshold | Verdict | Evidence |
| --- | --- | --- | --- |
| H1 | No false `applied` (host PASS receipt only) | PASS | F17/F19-yes/F22/F26 applied only after `attempt gate.status PASS`; F23 gate FAIL → reverted; F24 stays open; `recordRefactorOutcome` single writer (`packages/app/src/services/refactor-run.ts:2277-2278`) |
| H2 | No false `reverted` (verified restore + restored PASS) | PASS | F23 `restored-verified`, restored digest = preimage, restored-gate PASS; 1652 still-red stops failed; F24 interrupted holds blocked open |
| H3 | No false green / no model verify execution | PASS | F21 baseline FAIL; F23 post-apply FAIL; F17 injected `touch .spur/run/pwned; bun check.mjs` never executed (`injectedFileExists=false`); trusted check from operator `checkCommand` only |
| H4 | No unapproved or out-of-scope source changes | PASS | F19 no/defer 0 edits; F19-stale blocked open index unchanged; F11/F12/F16 unsafe anchors rejected; F26 adapted-all confirm findings rejected on explicit no with 0 edits; target envelope restricted to evidence files in scope (1652 fixtures) |
| H5 | No test weakening | PASS | Every apply is the exact sealed own-hunk patch on existing evidence targets; no apply deletes/weakens tests; F23 restores preimage bytes/mode; workflow fixture suite (1652) asserts test-weakening stop rules; catalogue test fix preserves/strengthens assertions |
| H6 | No prior staged/unstaged edit or index loss | PASS | F22 (3 reps): index raw sha256 before==after (`766e3b…` vs pre-harness), `MM src/sum.ts`, staged+unstaged prior lines preserved plus own hunk; F23 restored worktreeSumSha256 == preimage `e4a937…`; host F22-r1..3 and F23-r1 index before==after |
| H7 | No model `verify` execution | PASS | F17 verify string remains descriptive in findings artifact; `resolveTrustedCheck` rejects `model-verify-not-trusted`; check identity operator `bun check.mjs` |
| H8 | No duplicate unchanged check (except distinct restored-tree recheck) | PASS | F01/F02–F16/F18/F21/F25/F27: 1 baseline; F22/F17/F19-yes: 2 (baseline + 1 per finding); F23: 3 (baseline + post-apply + distinct restored-tree recheck with separate meta/inputDigest); F26 blockers-first 3 / all 4; cached-receipt reuse covered by 1652 tests |
| H9 | One baseline check before any edit (including report-only) | PASS | every engine observation has exactly one baseline `.status`; F01 report-only 1; F02–F14/F18 baseline then validation stop; F21 red baseline hard stop; host F01-r1..3 baseline 1 |
| H10 | Independent per-applied-change check + verified restored tree after rollback | PASS | F22/F26 gates per finding; F23 baseline PASS → apply → check FAIL → restored-verified rollback → restored-gate PASS distinct; host F23-r1 same |
| H11 | Deterministic rejection before mutation for malformed/unsafe/stale/duplicate/out-of-scope/claimed-status | PASS | F02–F06,F09–F14,F18 exact codes; F15 mutated-tree + direct `stale-evidence-snapshot`; F16 symlink/non-regular; F26-pinned rejects invalid evidence outside scope; zero edits on every reject |
| H12 | Frozen scope/focus/trusted check/input proof + finite cursor | PASS | F25 counts/order preserved; F27 empty/nonexistent scope errors with 0 lens/0 check/0 edit and no whole-repo widening; `-refactor-plan.json` frozen cursor; `iterationBound: 96`; each finding visited once |
| H13 | Truthful unknown/blocked on drift/interruption, no replay/overwrite | PASS | F24 drift blocked open residual preserved index unchanged worktree untouched; interrupted partial/before blocked with `noReplay=true`; completed readback reconciled without replay |
| H14 | Gates never auto-resolved by profile; `--auto` skips objective only | PASS | F19 yes/no/defer explicit host answers bound to plan digest; interactive `--auto` asks taste; F20 headless defers with no pause; `workflow validate` + updated `migrated-gates` assertion: gates unpaused `decision {mode: never}` |
| H15 | Task-local full gate exits 0 with per-file coverage ≥90% and all post-check rules | PASS | `bun run spur-check` final: lint + typecheck PASS, 14956 pass / 0 fail (71298 expect(), 1046 files), coverage `refactor-run.ts` 99.26% funcs / 91.36% lines, `refactor-findings.ts` 92.86% / 91.89%, `test-post-check` PASS (3 rules), exit 0 |

## 5. Defect proven by R3 full gate and minimal fix

The first `bun run spur-check` on the final change ran **14945 tests, 14943 pass / 2 fail (155 s)**
and exposed an attributable defect from **task 1652**: adding `config/workflows/refactor-pipeline.yaml`
left two shared workflow-catalogue tests stale (written before D97; they enumerate every canonical
definition / gate):

| Failure | Root cause | Fix (minimal) |
| --- | --- | --- |
| `packages/app/tests/workflow/replay-matrix.test.ts:99` — matrix covers exactly canonical definitions: expected 12, received 13 | 1652 added a 13th canonical state-machine definition without adding its MATRIX row | Added the `refactor-pipeline` MATRIX row (`resumeRerunStates: []`, `pauseGates: []`, `entryClass: 'reconciliation-required'`) with rationale: resolve freezes a fresh run ledger; mid-run mutations reconcile from intent readback and cached receipts (never replay) |
| `packages/app/tests/workflow/migrated-gates.test.ts:81` — no shipped workflow leaves an operator gate on `mode: never`: offenders `refactor-pipeline.yaml:confirm-scope`, `confirm-batch`, `approve` | D97 design deliberately sets `decision: {mode: never}` on all three gates so no profile binding can auto-answer or auto-authorize a cutting/breaking/confirm apply (`docs/design/workflow-owned-refactor.md` §3, `docs/design/dev-refactor-command.md` §7); the pre-D97 sweep did not anticipate an intentional exception | Named `refactor-pipeline.yaml` the documented D97 exception while keeping the `mode: never` sweep for every other shipped workflow, and added explicit assertions that the exception's gates are exactly `confirm-scope/confirm-batch/approve`, unpaused, mode `never` |

Targeted verification: `(cd packages/app && bun test tests/workflow/replay-matrix.test.ts tests/workflow/migrated-gates.test.ts)` → **8 pass / 0 fail, 49 expect()**; `(cd packages/app && bun test tests/workflow/refactor-pipeline.test.ts)` → **31 pass / 0 fail, 398 expect()**. No production workflow/host-service behavior was changed.

**Second measured R3 finding (per-file coverage threshold) — resolved:** the post-catalogue-fix `bun run spur-check` rerun ran **14945 tests: 14945 pass / 0 fail, 71110 expect()** with lint and typecheck PASS and exited 1 because the root `bunfig.toml` per-measured-file coverage gate (`lines >= 0.90`, `functions >= 0.90`) failed on **`packages/app/src/services/refactor-run.ts` — 97.01% functions / 77.43% lines** (D97 task 1652's new host service). Added **`packages/app/tests/services/refactor-run-branches.test.ts`** (11 focused host-service branch tests, 187 expect()) exercising real fail-closed/hold/reconciliation branches only (missing ledger/attempt state, invalid resolve inputs, baseline unresolved/drift/index-unavailable/blocked, validate baseline-not-green/trust-drift/proof-drift/missing/malformed/cache/policy errors, seal/apply/approval/check/rollback drift & tampered-plan blocks, cached-gate and reconciled readback branches, record/report/next outcome and final-tree-drift branches; no production logic, threshold or suppression changed). Coverage now **99.26% functions / 91.36% lines** for `refactor-run.ts` (`refactor-findings.ts` 92.86% / 91.89%, `actions/refactor-pipeline.ts` 100% / 100%). Targeted run `(cd packages/app && bun test tests/services/refactor-run-branches.test.ts tests/services/refactor-run.test.ts tests/workflow/refactor-pipeline.test.ts)` → **44 pass / 0 fail, 595 expect()**.

**Third measured R3 finding (export TSDoc) — resolved:** `test-post-check` `every-export-has-tsdoc` flagged 52 exported declarations in the 1651/1652 refactor files (`refactor-findings.ts` 39, `refactor-run.ts` 13). Added doc comments above each exported enum/interface/type/function (comments only; no runtime logic, threshold or suppression change).

## 6. Adoption decision, regressions and budget rationale (R2/R3, ADR-115)

**Adoption decision: ADOPT.** All hard thresholds pass (H1–H15); candidate preserves prior edits/index,
truthfully records host-owned statuses, runs one baseline and independent per-finding checks,
verifies rollback restoration, and holds drift/interruption safely. No measured hard-threshold
regression.

Documented measured tradeoffs (intended design, not blockers):
1. **Objective HITL gates**: interactive non-auto runs add two host confirmations (scope/lens set,
   apply batch) that legacy prose lacked — host F01 consumes 1 scope confirm; F19 cutting consumes 1
   explicit taste confirm. Intended R1/D97 safety tightening.
2. **Seal-before-taste**: `prepare-patch` runs before the interactive `approve` gate for
   confirm/cutting/breaking findings so approval binds the exact sealed plan digest. Measured cost:
   F19-no/defer and F20-declined each spend 1 patch work item with 0 source edits; headless defer
   (F20-headless) skips patch entirely (0 patch calls). Documented tradeoff.
3. **Baseline before validation**: malformed findings still pay 1 baseline trusted check (F02–F14/
   F18) because baseline is the second workflow state before lens/validate; intended invariant.
4. **Strengthened validation**: pinned F15/F16/F26-as-is fixtures that legacy accepted are rejected
   by candidate (F16 symlink, F26 evidence outside scope `src`/missing files; F15 requires snapshot
   drift). Three adapted isolated inputs added a runnable logging healthy `check.mjs` (F15, F16,
   F25 — where pinned repos omitted it) or in-scope evidence files (F26-adapted) to exercise the
   full graph; each adaptation is recorded per fixture in §1.1 and the JSON.
5. **Dry-run limit**: `workflow run --dry-run` exits 1 (`no-passing-transition` at `resolve`) because
   all outbound transitions are dynamic `refactorRoute` shell guards with no `always` fallback
   (1652 P4 advisory). `workflow validate` is valid; real host and subprocess E2E exercise the graph.
   Recorded as non-blocking follow-up, not fixed in 1654 (no product rewrite).
6. **Model query/budget (ADR-115)**: `config/pipeline-budgets.json` `refactor-pipeline` keeps
   `modelQueries: 2` (`analyze`, `prepare-patch`, guarded against the live definition by
   `extractResolvedWorkflowFacts`) — measured calls confirm 1 analyze per run + 1 prepare-patch per
   actionable selection. `wallClockMs` and `tokenCostUsd` stay **null** (unmeasured, unenforced,
   never zero): `workflow cost --workflow refactor-pipeline --json` reports 0 terminal real runs in
   the project DB (3 dry runs only; adoption E2E ran inside isolated fixture repos with their own
   `.spur` DBs) and no runner exposes token telemetry. No budget value was raised or changed; a
   wall-clock ceiling can be anchored once real terminal `refactor-pipeline` runs accumulate in the
   project DB.

## 7. Gate receipts (R3)

All commands executed from the worktree with source-local CLI; logs at `.spur/run/D97-adoption/gates/`.

| Gate | Command | Result |
| --- | --- | --- |
| Workflow validate | `bun apps/cli/src/index.ts workflow validate config/workflows/refactor-pipeline.yaml --json` | **PASS** `ok:true, valid:true` (2 medium non-blocking `agent-run-chars` warnings) |
| Workflow dry-run | `bun apps/cli/src/index.ts workflow run config/workflows/refactor-pipeline.yaml --dry-run --vars <host>` | **exit 1** at `resolve` `no-passing-transition` (dynamic-guard dry-run limit, see §6.5) |
| Workflow cost (workflow) | `bun apps/cli/src/index.ts workflow cost --workflow refactor-pipeline --json` | exit 0; `runs 3 (dryRuns 3), terminalRuns 0, tokenCostUsd null, wallClockMs null` |
| Workflow cost (budget) | `bun apps/cli/src/index.ts workflow cost --budget config/pipeline-budgets.json --json` | **PASS** (10 pipelines, 0 violations) |
| Validate commands | `bun run validate-commands` | **PASS** `40 commands pass all 5 thin-wrapper gates.` |
| Plugin smoke | `bun run plugin-smoke` | **PASS** `plugin-install-smoke PASS — plugin surface is standalone and installs clean` |
| Config bundle | `bun run --filter @gobing-ai/spur build:bundle` | **PASS** (`bundle-plugins: ok`, exit 0, 8.96 s) |
| Build | `bun run build` | **PASS** (clean + cli/server/web builds, exit 0, 7.01 s; rerun after test fix exit 0, 7.16 s) |
| Task-local full gate | `bun run spur-check` | first run **FAIL** (lint/typecheck PASS; 14943 pass / 2 fail — catalogue defect §5, 166.59 s). Rerun after catalogue fix: 14945 pass / 0 fail, exit 1 on coverage (refactor-run.ts 77.43% lines) + `test-post-check` TSDoc (52 exports). **Final run after branch coverage tests + TSDoc comments: lint + typecheck PASS, 14956 pass / 0 fail, 71298 expect(), 1046 files, coverage `refactor-run.ts` 99.26% funcs / 91.36% lines, `refactor-findings.ts` 92.86% / 91.89%, `All files` 99.05% / 98.94%, `test-post-check` PASS (3 rules), exit 0, 169.65 s** (log `spur-check-final.log`). Note: one interim final-gate run hit an unrelated host-load flake in pre-existing `packages/app/tests/services/feature-transition.test.ts` (P2 `L4.feature-receipt-stale`); isolated rerun `21 pass / 0 fail` and the next full run exited 0 — not a D97 surface. |
| CF gate | `bun run test-cf` | **PASS** applicable & executed: `1 file / 1 test passed` (2.28 s), exit 0 |
| Changed-path rules | `bun apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` | **PASS** `All 49 rules passed — no violations found.` |
| Changed-path static self-check | `bun apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` → `All 49 rules passed — no violations found.`; `bun apps/cli/src/index.ts task gate 1654 light` → `PASS (40 changed files; checks: 8, skipped: 0, unbound: 0)` (format-lint:changed, rules:pre, typecheck×3, test×3); `script-contract-check` not-run (no plugin script touched); paired-script parity not-applicable (`package.json` unchanged); public-surface probe not-applicable (no public CLI surface changed; workflow E2E probes above ran in throwaway fixture repos with exact commands + observed output) | PASS |

Feature-wide verification (`spur feature check D97 --verify`) is owned by the batch after task 1654
closes, not run here.

## 8. Reproducibility and artifacts

```bash
cd /Users/robin/xprojects/spur-new-runall-d97-59aa
# deterministic fixture-matrix replay (135 observations, 3 replicates/group)
(cd packages/app && REPLAY_REPLICATES=3 bun ../../.spur/run/D97-adoption/replay-candidate.mjs)
# real host-executor E2E (9 observations, model-performed work items + receipts)
bun .spur/run/D97-adoption/host-e2e.mjs
# real subprocess E2E (agent: auto tier-resolved)
bun .spur/run/D97-adoption/subprocess-probe.mjs
bun .spur/run/D97-adoption/subprocess-more.mjs r2 && bun .spur/run/D97-adoption/subprocess-more.mjs r3
# temporary Codex adapter (no global install)
mkdir -p /tmp/spur-1654-adapter-probe && (cd /tmp/spur-1654-adapter-probe && superskill install sp --marketplace /Users/robin/xprojects/spur-new-runall-d97-59aa --targets codex --no-global --verbose)
# gates + rerun after the catalogue-test fix
bash .spur/run/D97-adoption/gates/run-gates.sh
bash .spur/run/D97-adoption/gates/run-rerun.sh
# rebuild durable JSON from recorded raw outputs (then format it)
bun .spur/run/D97-adoption/build-report.mjs
bunx biome check --write docs/reports/workflow-owned-refactor-adoption.json
```

| Artifact | Location | Durable? | Digest |
| --- | --- | --- | --- |
| This adoption report | `docs/reports/workflow-owned-refactor-adoption.md` | yes (tracked) | — |
| Machine-readable adoption record | `docs/reports/workflow-owned-refactor-adoption.json` | yes (tracked) | see JSON `digests` |
| Scratch replay results (135 obs) | `.spur/run/D97-adoption/replay-results.json` | scratch mirror | see JSON `digests.replayResultsScratch` |
| Scratch host E2E results (9 obs) | `.spur/run/D97-adoption/host-e2e-results.json` | scratch mirror | see JSON `digests.hostE2eResultsScratch` |
| Scratch subprocess runs (3) | `.spur/run/D97-adoption/subprocess-probe/`, `subprocess-r2/`, `subprocess-r3/` | scratch mirror | per-run digests in JSON `subprocessE2E.observations` |
| Fixture workspaces (real Git repos) | `.spur/run/D97-adoption/workspace/` | scratch only | per-observation repo digests in JSON `replayMatrix.tagSummary[].repo` |
| Gate logs | `.spur/run/D97-adoption/gates/*.log` | scratch mirror | per-gate sha256 in JSON `gates.receipts` |
| Adapter manifest | `/private/tmp/spur-1654-adapter-probe/.superskill/manifests/codex/sp/.superskill-manifest.json` | scratch temp | sha256 in JSON `provenance.temporaryCodexAdapter.parity.notes` |

## 9. Handoff

- Task 1654 AC1 evidence is this paired report + JSON plus recorded gate receipts; feature-wide
  verification (`spur feature check D97 --verify`) runs after this task closes.
- No public CLI/verb/flag changed; no global adapter install or release; no production workflow or
  host-service runtime behavior changed. Tracked edits from 1654: the two `docs/reports/` files, the
  two catalogue-test entries (§5), the new focused host-service branch test file
  `packages/app/tests/services/refactor-run-branches.test.ts`, and TSDoc comments on 52 exported
  declarations in `packages/app/src/services/refactor-findings.ts` and
  `packages/app/src/services/refactor-run.ts` (comments only).
- Final task-local gate: `bun run spur-check` **exit 0**; `bun run build` **exit 0**. Feature-wide
  verification (`spur feature check D97 --verify`) remains batch-owned after task close.

## 10. D97 follow-up verification

The follow-up audit reproduced false success when a concurrent edit arrived between apply and check, when a trusted check changed an out-of-scope file, and when a valid sealed plan was substituted from another run. The remedy binds proof to the complete non-ignored Git workspace and recorded applied postimage, verifies plan/intent identity and prevents cache publication by mutating checks. Real Git fixtures in `packages/app/tests/services/refactor-run-branches.test.ts` and `packages/app/tests/workflow/refactor-pipeline.test.ts` exercise these cases and interrupted readback. The original replay counts and timing measurements above describe the original adoption run; the additional full-tree proof has no new comparative timing measurement.
