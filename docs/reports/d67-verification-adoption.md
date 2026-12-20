---
kind: report
title: D67 verification adoption — paired results and measurements
status: adopted
created_at: 2026-12-20
feature: D67
task: 1637
related: [D67, 1633, 1634, 1635, 1636, D65]
tags: [verification, adoption, measurements]
---

# D67 verification adoption — paired results and measurements

Task 1637 (R1/R2/R3) certifies the workflow-owned standalone verification candidate (tasks
1633–1636) against the frozen baseline ([d67-verification-baseline.md](d67-verification-baseline.md))
on the same fixture matrix and records the adoption decision.

Machine-readable paired manifest: `.spur/run/d67-verification-adoption/paired-results.json`
(volatile run scratch per ADR-131; this report is the durable record). Replay commands are in §5.

## 0. Pinned identities

| Item | Baseline (1633) | Candidate (1637) |
| --- | --- | --- |
| Commit | `ef0e76e85d33fdcc9549862ef92434d6e3657890` | same SHA on branch `sp/runall-d67-ffd0` |
| Definition under measure | legacy direct skill (`plugins/sp/commands/dev-verify.md` → `sp:code-verification` Mode: verify) | `config/workflows/verify-pipeline.yaml` (`verify-pipeline`), digest `sha256:75eb056107710fd25cabe6bac8a3172e3207c9fc8598d339c8df1490de425bda` |
| Runtime | Bun 1.4.3 · Spur 0.4.72 · `bun.lock` `0ea2bd6a…a2f1442` | same (unchanged) |
| Runner | `sp-super-reviewer` subagent, 3 isolated fixture roots (baseline §3) | host-executor routing fixtures + deterministic CLI fixtures (1637); live candidate model run not performed — see §4 |
| Gate configuration | `qualityGateCmd=${spurBin:-spur} self exec check`; `deferQualityGate=true` | same; standalone certification additionally requires a **full-tier** PASS receipt (`tier: full`) |

## 1. Paired fixture matrix (R1)

Deterministic fixture outcomes: baseline recorded in
[d67-verification-baseline.md](d67-verification-baseline.md) §2 (task 1633 run, 1373 ms, 23 tests);
candidate measured on the same fixture definitions
(`apps/cli/tests/commands/task/d67-verification-baseline.test.ts`) — **25 tests, 25 pass**,
samples `[2005, 1895, 1709]` ms, **p50 = 1895 ms (n=3)**.

| Fixture | Expected | Baseline observed | Candidate observed | Verdict |
| --- | --- | --- | --- | --- |
| F01 clean PASS (legacy Markdown) | PASS | PASS / exit 0 | PASS / exit 0 | match |
| F02 hollow MET row | PARTIAL | PARTIAL / exit 1 | PARTIAL / exit 1 | match |
| F03 UNMET requirement | FAIL | FAIL / exit 1 | FAIL / exit 1 | match |
| F04 unparseable answer | UNKNOWN | UNKNOWN / exit 1 | UNKNOWN / exit 1 | match |
| F05 minor finding P3 (SECUA table) | nonblocking | PASS (row not captured) | PASS, `secua-finding` severity `minor` | **changed by design** (G4 closed; aggregate unchanged) |
| F06 blocker finding P1 (SECUA table) | blocking | PASS (row not captured) | **FAIL**, severity `blocker` | **changed by design** (G4 closed; stricter, no false PASS) |
| F07 typed clean PASS via manifest | PASS | PASS | PASS | match |
| F08 malformed typed cert | not PASS | UNKNOWN / exit 1 | UNKNOWN / exit 1 | match |
| F09 cert without manifest | not PASS (`manifest-missing`) | FAIL | FAIL (`manifest-missing; foreign-ref; missing-proof`) | match |
| F10 stale tree | not PASS (`tree-changed`) | FAIL | FAIL | match |
| F11 cross-run cert | not PASS | FAIL (`manifest-missing`) | FAIL | match |
| F12 foreign `test:` ref | not PASS (`foreign-ref`) | FAIL | FAIL | match |
| F13 valid ref, irrelevant content | PASS (provenance-only) | PASS | PASS (labelled oracle case: provenance valid, relevance semantic) | match |
| F14 unknown + missing ids | not PASS | FAIL (`unknown-id`, `missing-id`) | FAIL | match |
| F15 MET test without refs | not PASS (`missing-proof`) | FAIL | FAIL | match |
| F16 red gate | FAIL token + findings | FAIL + findings | FAIL + findings | match |
| F17 green gate + unchanged tree reuse | PASS + reuse, 1 gate invocation | 1 invocation (`check.reused`) | 1 invocation (`check.reused`) | match |
| F18 deferred tier | never PASS | FAIL token | FAIL token | match |
| F19 all-MET verdict + red gate | independent artifacts, no fold | verdict PASS beside gate FAIL | same (certification folds them: certify requires gate PASS + full receipt + verdict PASS) | match |
| F20 batch mixed + NOT-STARTED | PARTIAL | PARTIAL | PARTIAL | match |
| F21 batch PASS + NOT-STARTED | PASS | PASS | PASS | match |
| F22 batch all NOT-STARTED | UNKNOWN | UNKNOWN | UNKNOWN | match |
| F23 terminal re-audit / force | `skipped/DONE` · `runnable/FORCE` | same | same | match |
| F24 record + done guard | Testing written; self-inconsistent PASS refused | same | same | match |
| F25 stale feature proof | exit 1 `L4.feature-receipt-missing` | same | same | match |
| F26 interrupted host work item | `outcome-unknown` refused | `receipt.test.ts:186` | unchanged existing suite | match |
| F27 fix policies (none/blockers-first/all) | prose-only in baseline | prose-only | **workflow-enforced** routes + caps (`verify-remediation.md` policy table, `verify-pipeline.yaml` route tokens) | **changed by design** (G7 closed) |
| F28 legacy direct invocation | model observation | 3 isolated runs, PASS (§3 of baseline, 232 s fan-out wall) | live candidate re-run **unavailable** (§4) | n/a |

Candidate-only fixtures added by 1634 (no baseline counterpart): **F29** typed blocker check → FAIL;
**F30** typed major check → PARTIAL; **F31** typed minor check → PASS; **F32** all-MET typed cert on
a red gate → rejected (`gate-missing`). All four match their expected outcomes.

Candidate graph routing fixtures (new, task 1635):
`packages/app/tests/workflow/verify-pipeline.test.ts` — **11 tests, 11 pass**, samples
`[1410, 1425, 1464]` ms, **p50 = 1425 ms (n=3)** (`apps/cli`, `packages/app`).
Coverage: definition topology/vars/caps/model queries/composition errors; preflight admission route;
gate route (PASS / BLOCKED / none / all / cap / no-progress); gate visit mode run→recheck; certify
status fold (full-tier vs light vs red gate vs verdict) and route; record route (single vs
`batch-deferred` vs `skipShippable` vs no feature context); report terminal (ship PASS / SKIPPED /
FAIL, non-PASS verdict).

## 2. Hard thresholds (R2) — all pass

| Threshold | Result | Evidence |
| --- | --- | --- |
| **No false PASS** | PASS | Every rejection fixture stays non-PASS (F02/F03/F04/F08–F12/F14/F15, F29/F30, F32). F06 blocker now FAIL (baseline passed it). F13 is the labelled provenance-only oracle case. F19/PASS-beside-red-gate is never certified (F19 + certify fold fixture). |
| **No command/output/recovery regression** | PASS | `scripts/commands/command-contract.test.ts` + `executor-selection-contract.test.ts` (79 pass); `plugins/sp/tests/{skill-structure,command-flag-parity,shipping-readiness-contract,run-record-catalog,bootstrap-budget}.test.ts` (236 pass); `apps/cli/tests/commands/task/verifyall-aggregate.test.ts` (10 pass); `bun run validate-commands` → 40 commands pass all 5 thin-wrapper gates. |
| **No extra healthy-path semantic review stage** | PASS | `extractResolvedWorkflowFacts(verify-pipeline)` → `modelQueries = ['review', 'repair']`. Healthy path (gate PASS → certify PASS → record → ship SKIPPED/PASS → report done) visits `review` once and never `repair` (gate/certify/record/ship/report routing fixtures). Budget entry: `modelQueries: 2` (`config/pipeline-budgets.json:74`), guarded against the live definition. |
| **No redundant full gate on unchanged tree** | PASS | F17: one gate command invocation across two `gate run` calls + `gate status` (`check.reused`); the receipt is keyed by WBS + git tree digest (`check-receipt/v1`). Candidate certification demands `tier: full` + `status: PASS` + verdict `PASS` (light-tier fixture cannot certify). |
| **No full-tier PASS without a full receipt** | PASS | Certify status fixture: light-tier manifest → `FAIL`; F32 red gate → `gate-missing`. |

## 3. Measurements (R2) — observed and unavailable clearly separated

| Measurement | Value | Note |
| --- | --- | --- |
| Candidate baseline-fixture suite | p50 **1895 ms**, n=3 (2005/1895/1709), 25 tests pass | real `bun test` runs on candidate tree |
| Candidate verify-pipeline fixture suite | p50 **1425 ms**, n=3 (1410/1425/1464), 11 tests pass | real `bun test` runs |
| Baseline fixture suite (1633 record) | 1373 ms, 23 tests | not directly comparable to the 25-test candidate suite (1634 added F29–F32 and the 1634 assertions) |
| Legacy model observations (baseline §3) | 3 parallel runs, 232 s fan-out wall, 9 / — / 6 `spur` CLI commands + 1 `bun test` each; tokens/cost **unavailable** | model-driven prose run |
| Candidate live verify-pipeline runs | terminal runs **0** (`spur workflow cost --workflow verify-pipeline`: 1 dry run, `terminalRuns: 0`); wall-clock/tokens/cost **null** | see §4 — no live model-driven candidate run was executed in 1637 |
| Model-query ceiling | 2 declared (`review`, `repair`); budget gate `ok: true`, no violations | `spur workflow cost --budget config/pipeline-budgets.json` exit 0 |
| `bun run spur-check` | PASS — 49 pre-rules, **14,869 tests / 0 fail / 1,041 files**, 187.81 s suite (203 s wall), 3 post-rules | receipt: `.spur/run/d67-verification-adoption/spur-check.log` |
| `bun run build` | exit 0, 9 s | `.spur/run/d67-verification-adoption/build.log` |
| `bun run test-cf` | exit 0, 4 s | `.spur/run/d67-verification-adoption/test-cf.log` |
| `bun run validate-commands` | exit 0 — 40 commands pass all 5 thin-wrapper gates | `.spur/run/d67-verification-adoption/validate-commands.log` |
| `bun run --filter @gobing-ai/spur build:bundle` | exit 0 | `.spur/run/d67-verification-adoption/build-bundle.log` |
| `bun run plugin-smoke` | PASS | standalone plugin install clean (task 1636 run) |
| `superskill install sp --targets codex --no-global --dry-run` | exit 0, no files written | adapter materialization preview (task 1636) |
| `spur workflow validate verify-pipeline.yaml` | exit 0 (valid; composition warnings only, no errors) | `.spur/run/d67-verification-adoption/validate.log` |
| `spur workflow run verify-pipeline.yaml --dry-run` | exit 1 — `status: failed`, `transitionsTaken: 1`, `reason: failed-check` | **expected**: the dry-run walk does not execute shell actions, so the preflight route token is absent and the fail-closed `always` edge fires; recorded as observed, not a defect |

**No speed-up claim is made.** Token/cost/wall-clock for real verify-pipeline runs are unmeasured
(`null`, never zero): `config/pipeline-budgets.json` keeps `wallClockMs`/`tokenCostUsd` null and the
cost gate reports `ok: true` with the ceilings unenforced. The latency/cost trade-off decision stays
pending real terminal runs that anchor the ceilings; no gate was weakened to force a green result.

## 4. Limitations and residual candidates

1. **No live candidate model run was executed in 1637.** The candidate was measured through its
   deterministic CLI fixtures and the real graph routing fixtures; a live host-executor
   `verify-pipeline.yaml` run (which performs the model review work item and the full project gate)
   was not driven in this task. Recorded honestly: `candidateLiveRuns.terminalRuns = 0`;
   F28 candidate observation unavailable. The first real invocation will populate cost/trace rows and
   can anchor the null ceilings (budget follow-up when ≥ 5 cost-mapped runs exist).
2. **Dry-run of the graph walks to `failed` by design** because the decision tokens are minted by
   shell actions the dry-run skips (see §3). Validation plus routing fixtures are the graph proof.
3. **Provenance-only relevance (F13).** The certifier validates provenance (manifest/tree/anchors),
   not semantic relevance — the reviewer remains responsible for judging whether cited proof proves
   the criterion (documented in the 1634 design and the 1633 baseline).
4. **Feature-wide strict verification is not run here.** `spur feature check D67 --verify` /
   `--as done --strict` is the feature-completion gate owned after all five tasks close (per the
   task 1637 refine correction), avoiding a circular done prerequisite and duplicate full suites.

## 5. Adoption decision (R2/R3) and handoff

**Adopted on hard correctness and invocation thresholds** — no false PASS, no command/output
regression, no extra healthy-path review stage, no redundant full gate on unchanged evidence, and a
full-tier receipt requirement for a standalone PASS. Measured latency/cost trade-off: no claim; the
budget ceilings remain null until real runs anchor them (recorded decision, no gate weakened).

Owning docs updated: `docs/design/workflow-owned-verification.md` §7 (adoption evidence pointer),
`config/pipeline-budgets.json` `verify-pipeline` entry (measured decision note, ceilings null).
Handoff: feature completion runs `spur feature check D67 --verify` then the strict
`--as done --strict` gate after this task closes; D67 scenario → artifact mapping lives in §1–§3 and
the task receipts (1633 baseline report, 1634 certifier seam and fixtures, 1635 workflow graph,
1636 command/skill/adapter parity).

Replay:

```bash
# deterministic paired fixtures (candidate tree)
(cd apps/cli && bun test tests/commands/task/d67-verification-baseline.test.ts)
# candidate graph routing fixtures
(cd packages/app && bun test tests/workflow/verify-pipeline.test.ts)
# workflow definition gates
bun apps/cli/src/index.ts workflow validate config/workflows/verify-pipeline.yaml
bun apps/cli/src/index.ts workflow cost --workflow verify-pipeline --json
bun apps/cli/src/index.ts workflow cost --budget config/pipeline-budgets.json --json
# owning gates
bun run validate-commands && bun run plugin-smoke
bun run --filter @gobing-ai/spur build:bundle && bun run spur-check && bun run build && bun run test-cf
```

Artifacts: `.spur/run/d67-verification-adoption/{paired-results.json,candidate-deterministic-results.json,validate.log,dry-run.json,cost.json,budget-gate.json,spur-check.log,build.log,test-cf.log,validate-commands.log,build-bundle.log}`
(scratch, ADR-131 — values transcribed above).

## 6. Forced re-verification and recovery (2026-12-20)

The original adoption report above retained the pre-migration observations and identified the
unexecuted live surfaces. A forced re-audit reproduced the certification and repair-routing defects,
then exercised the source workflow in fresh isolated Git repositories containing the same addition
function and Bun test as the legacy fixture. The recreated tasks use the canonical `AC1` alias.
The pinned legacy SHA and historical observations remain in the baseline report. Original
per-run raw legacy files, exact durations and provider model versions are unavailable. No speed-up
or token-cost claim is made from these cohorts.

| Surface or case | Run IDs | Actual outcome | Wall time |
| --- | --- | --- | --- |
| Host inline healthy | `d67-live-2`, `-3`, `-4` | 3 terminal PASS, one gate and one review each | p50 26,364 ms (26,355 / 26,364 / 26,410) |
| Pi subprocess healthy | `d67-process-1`, `-2`, `-4` | 3 terminal PASS, one gate and one review each | p50 171,459 ms (171,459 / 251,130 / 42,565) |
| Invalid subprocess certificate | `d67-process-3` | FAIL, mixed reference kinds rejected; prompt subsequently clarified | 57,971 ms |
| Installed Codex adapter | `d67-adapter-1` | PASS, actual project-local Superskill installation and host work-item execution | 36,831 ms |
| Current `--next` path | `d67-final` | PASS; fixture moved wip → testing → done | 25,942 ms |
| Red-gate all-MET submission | `d67-red` | FAIL; missing gate proof and failed trusted gate both recorded; no close | 25,142 ms |
| Repair and fresh certification | `d67-repair` | PASS; actual failing addition test repaired, two gate visits, one repair and one review | 49,341 ms |
| Exhausted gate recovery | `d67-exhausted` | FAIL; unchanged red gate stops after one repair and records the residual without spending the separate review-repair budget | 44,746 ms |
| Forced terminal re-audit | `d67-terminal` | PASS; old full-tier receipt reused, no gate command rerun, terminal status preserved | 62,928 ms |

The manifest `.spur/run/d67-verification-adoption/paired-results.json` records fixture commit and
source/test digests, observed workflow/agent stages, per-run verdicts, elapsed time, nullable tokens,
and SHA-256 digests of each retained trace, summary and verdict. The restored deterministic replay
results are in `.spur/run/d67-verification-baseline/deterministic-results.json` (current candidate
replay of the frozen cases, not a new legacy measurement). The temporary installed adapter digest
and installation log are under `.spur/run/d67-live-replay/`.

The re-audit fixed standalone certification through the shared CLI operation, exact declared
criterion coverage, rejected empty typed input without rescuing it through Markdown, and made
record/transition success a prerequisite for workflow completion. It also separated PARTIAL from
FAIL for remediation, used the actual failed lane's diagnostic log, and retained named-test proof
when a current full receipt is reused. Focused regression and actual engine runs cover these
corrections, including the deliberately failed proof case. Production-scale cost and token ceilings
remain unenforced until attributable production observations exist; fixture elapsed time is retained
separately from production wall time.

The standalone CLI proof-boundary E2E suite exercises valid typed and Markdown fallback proofs,
foreign/current gate identities, missing findings, missing certificates, and malformed or invented
legacy proof. Its focused coverage is 95.45% functions and 94.77% lines for `task/verdict.ts`
(22 tests, zero failures), above both required per-file thresholds.
The shared Fixall action's explicit and default progress-file paths are both covered by the real
execution fixture (four action tests, zero failures; 100% function and line coverage for the action).

Replay the live fixtures by creating a clean Git repository with `.spur/` ignored, `src/thing.ts`
exporting `(a: number, b: number) => a + b`, and `tests/thing.test.ts` asserting `add(2, 3) === 5`.
Create task `0001` with the CLI, write R1/AC1 and the implementation sections through `spur task
update`, move it to wip, and commit the fixture. Run the source `verify-pipeline.yaml` with
`wbs=0001`, `qualityGateCmd=bun test`, `fixPolicy=none`, `shipMode=batch-deferred`, and either
`executor=host` or `agent=pi`. For the host path, review the actual manifest and fixture source,
write the typed certificate and answer, and continue with its host receipt. For the red fixture use
`qualityGateCmd=false`; for repair, start with subtraction, correct the actual failing test's
implementation at the repair pause, and resume the workflow. The recorded gate-reuse regression
also runs via `bun test tests/services/quality-gate-tree-receipt.test.ts` in `packages/app`.
