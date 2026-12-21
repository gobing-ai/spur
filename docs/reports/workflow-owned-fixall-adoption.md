---
kind: report
title: D68 fixall behavior and gate economics adoption
status: accepted
created_at: 2026-12-20
feature: D68
task: 1645
related: [D68, D67, 1642, 1643, 1644]
tags: [fixall, adoption, parity, quality-gate]
---

# D68 fixall behavior and gate economics adoption

Task 1645 (R1–R3) replays the pinned 1642 fixture matrix against the integrated 1643 graph + 1644
entry/adapter on equivalent isolated inputs and records the measured economics. The scope authority
is [workflow-owned-fixall.md](../design/workflow-owned-fixall.md) §5–§6; the frozen baseline is
[workflow-owned-fixall-baseline.md](workflow-owned-fixall-baseline.md).

## 0. Provenance (pinned identities)

| Item | Value |
| --- | --- |
| Baseline | `917cbbd7dd9fdb78f07261cac0c3461718809002`, fixture matrix F01–F16 (`packages/app/tests/services/quality-gate-fixall-fixtures.json`, 16 fixtures), baseline report §2 |
| Candidate branch / worktree | `sp/runall-d68-6825` / `../spur-new-runall-d68-6825` (base `917cbbd…`) |
| Candidate workflow | `config/workflows/fixall-pipeline.yaml` — definition digest `sha256:2b30dcb522e12a9d096e77aade6bad66d8bc220dd811a4ffe4b117a78ed8b698` (dry-run) |
| Candidate entry + skill | `plugins/sp/commands/dev-fixall.md`, `plugins/sp/skills/quality-gate-remediation/SKILL.md` |
| Runner / model | Host-inline batch session (`deepseek/deepseek-v4.1-flash`), Bun 1.4.3, Spur source-local `0.4.72` (`bun apps/cli/src/index.ts`) |
| Fixture fixture config | real `/bin/sh -c` trusted commands; isolated temp git repos; gate timeouts 400–5000 ms per fixture |

Measurements this environment cannot read are written as **`unavailable`** with the reason; never as
zero.

## 1. Paired fixture matrix (R1)

Pinned machine-readable: `.spur/run/D68-adoption/paired-matrix.json` (cases + observed evidence) and
`.spur/run/D68-adoption/result-manifest.json` (identities, samples, unavailable values).

| ID | Case | Baseline expectation | Candidate observed (1643–1644) | Status |
| --- | --- | --- | --- | --- |
| F01 | healthy standalone | one gate run, exit 0 PASS | engine fixture: 1 command run, 0 repair agent calls, `done`, summary status PASS (`fixall-pipeline.test.ts:305`) | PASS |
| F02 | lint/type/test red (exit 1) | completed non-zero → FAIL → bounded repair | cap-3 novel-red fixture: 4 gate runs, 3 repairs, route `cap`, `failed` | PASS |
| F03 | coverage-only red | under-threshold row → findings anchor | shared `scanCoverageShortfalls` helper unchanged; baseline probe P03 re-passed in baseline suite | PASS |
| F04 | custom command exit 2 | completed exit 2 is a real failure, not a refusal | `classifyStandaloneGate(2,'exit')` = FAIL; fixture exitCode 2, status FAIL, route `cap` (never BLOCKED) | PASS |
| F05 | timeout / blocked launch | undefined launch → BLOCKED, no repair | timeout fixture: BLOCKED, 0 agent calls, command ran once; classify timeout/signal/error BLOCKED | PASS |
| F06 | repeated unchanged red | stop as no-progress, no duplicate gate | fixture: 2 visits, 1 command run, route `no-progress` | PASS |
| F07 | novel red after repair | continue within cap on changed input | repair-then-PASS fixture and cap-3 novel-red fixture | PASS |
| F08 | missing/unreadable `--gate-log` | blocks without edits | contract fixtures (`command-contract.test.ts:1282`), `dev-operations.md:741`, skill input contract | PASS |
| F09 | scope / symlink escape | out-of-scope edit rejected before command | scope-escape fixture: BLOCKED `scope-escape`, 1 command run; `normalizeStandaloneScope` rejects traversal/absolute/missing/symlink | PASS |
| F10 | unrelated edits / input drift | pre-existing dirty paths preserved; proof binds command+scope+tree incl. corpus | pre-existing dirty out-of-scope test: PASS, file untouched; tree proof via `createGitAlternateTree(cwd, [])` | PASS |
| F11 | resume / interrupted | repeatable entry; no pause gates | `replay-matrix.test.ts:78` registers `fixall-pipeline` (repeatable, no pause); receipt contract unchanged | PASS |
| F12 | `--findings` alone | seeds diagnosis, retains final gate | contract fixtures + command/§10 wording; healthy fixture 0 repair | PASS |
| F13 | `--gate-log` + anchors leaf | repair-only, zero leaf full gate, no recursion | contract fixtures; `task-pipeline-proof-chain.test.ts:1101` parent pure-slash leaf and repair state no `/sp:dev-fixall`/gate command | PASS |
| F14 | `--gate-log` without anchors / green review lane | empty anchors and appended non-PASS review evidence valid | contract fixtures + `1473 R3` projection tests + D68 remediate-lane test | PASS |
| F15 | cap 0 / cap 3 | 0 disables repair; 3 bounds actual repairs | cap-0 fixture: 0 agent calls; cap-3 fixture: 3 repairs, 4 command runs | PASS |
| F16 | parent remediate projection | review answer only on review lane | `task-pipeline-proof-chain.test.ts` remediate-lane tests + D68 1644 parent pure-slash assertion | PASS |

## 2. Hard thresholds (R2)

Machine-readable: `.spur/run/D68-adoption/hard-thresholds.json`.

| Threshold | Status | Evidence |
| --- | --- | --- |
| No false PASS | PASS | every FAIL/BLOCKED fixture ends `failed`/`blocked`; `done` only after a current gate exit 0 |
| No scope-escape pass | PASS | scope-escape fixture blocked before the command; symlink/absolute/traversal rejected |
| No duplicate unchanged full gate | PASS | no-progress fixture: 2 gate visits, 1 command run |
| Healthy: one gate, zero repair dispatch | PASS | healthy fixture: command runs 1, agent calls 0 |
| Repair-only leaf: zero leaf full gates | PASS | leaf prose + skill boundaries; repair state carries only a counter shell + coder work item; proof-chain D68 1644 test |
| Bounded attempts | PASS | cap 0 → 0 repairs; cap 3 → 3 repairs / 4 gate runs |
| Custom exit 2 is a completed failure | PASS | classify + fixture: exit 2 → FAIL with raw exit preserved |
| Unrelated pre-existing edits preserved | PASS | pre-existing dirty out-of-scope test: PASS, file byte-identical |
| Resume classification | PASS | replay-matrix `fixall-pipeline` repeatable, no pause gates |

## 3. Observed measurements and economics (R1/R2)

| Measurement | Value | Source |
| --- | --- | --- |
| Candidate seam+graph suite | 3 samples: 4090, 3909, 4186 ms → **p50 4090 ms**; 19 pass / 0 fail / 172 expects | `.spur/run/D68-adoption/seam-graph-suite-run-{1,2,3}.log` |
| Candidate entry-contract suite | 3 samples: 201, 168, 181 ms → **p50 181 ms**; 128 pass / 0 fail / 1116 expects | `.spur/run/D68-adoption/entry-contract-suite-run-{1,2,3}.log` |
| Baseline healthy surfaces (1642) | lint p50 11356 ms, scoped biome check p50 128 ms, targeted test p50 479 ms (n=3 each) | baseline report §2.2 / `.spur/run/D68-baseline/observations.json` |
| Gate runs per fixture | healthy 1; exit-2 cap0 1; repair→PASS 2; no-progress 1; cap3 4; scope escape 1; timeout 1 | `fixall-pipeline.test.ts` assertions |
| Model queries per repair attempt | 1 (`repair` state — the only `agent.run`); healthy 0 | `extractResolvedWorkflowFacts` (`modelQueries: ['repair']`); fixture agent-call counts |
| Tokens / cost | **unavailable** — host-inline session exposes no provider token/cost telemetry | `result-manifest.json` |
| Legacy direct model calls | **unavailable** as an isolated counter — legacy prose surface has no deterministic model-call projection | `result-manifest.json` |
| Definition stages | 1 model query (`repair`), 2 `fixall.gate` states (`gate`, `recheck`), 4 shell counter/projection shells | `workflow validate` + `extractResolvedWorkflowFacts` |
| Workflow validate / dry-run | valid (composition warn-only, zero errors); dry-run walked 3 transitions, digest recorded | `.spur/run/D68-adoption/receipts.log` |
| validate-commands / plugin-smoke / build:bundle | 40 commands pass all 5 gates; plugin-install-smoke PASS; build:bundle exit 0 | `.spur/run/D68-adoption/receipts.log` |
| Temporary Codex adapter | temp HOME + `--no-global`: 88 skills written incl. `sp-quality-gate-remediation` and `sp-dev-fixall`; temp tree removed | `.spur/run/D68-adoption/receipts.log` |

Comparison statement: **no speedup claim is made.** The baseline healthy observations measure single
command probes (lint / scoped biome / targeted test), while the candidate suites measure the graph +
seam fixture suites; they are not like-for-like workload pairs, and live tokens/cost are unavailable.
What is measured is correctness/economics counts (gates, repairs, agent calls) and suite wall time
with sample counts.

## 4. Regressions, limitations and decisions

- **No measured regression** on any hard correctness/economics threshold above.
- **Composition advisories remain warn-only** on `fixall-pipeline` (logical-command counts and the
  non-slash repair prompt) — zero errors; recorded in the 1644 review.
- **Full-gate economics** (feature-wide `spur feature check D68 --verify` strict pass and the
  integrated full gate) are owned by feature completion after this task closes — not run inside
  this task's implement stage (task 0436 R2 budget).
- **Cost/latency budget**: `config/pipeline-budgets.json` keeps `fixall-pipeline`
  `wallClockMs: null`, `tokenCostUsd: null` (unmeasured, unenforced, never zero); measured decision
  recorded under wbs 1645 with the candidate fixture p50s.
- **Adoption decision:** adopt the workflow-owned standalone fixall candidate (`fixall-pipeline` +
  focused `quality-gate-remediation` skill + thin `dev-fixall` entry) on the hard correctness and
  invocation-count thresholds; keep live-run cost/latency ceilings null until real terminal runs
  anchor them.

## 5. Replay commands and artifacts

```bash
# Candidate seam + graph fixtures (3 samples for p50)
(cd packages/app && bun test tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/fixall-pipeline.test.ts)

# Entry/adapter contract fixtures
(cd scripts/commands && bun test command-contract.test.ts flag-contract-parity.test.ts executor-selection-contract.test.ts)

# Gates recorded in receipts.log
bun apps/cli/src/index.ts workflow validate config/workflows/fixall-pipeline.yaml --no-logo
bun apps/cli/src/index.ts workflow run config/workflows/fixall-pipeline.yaml --dry-run --json
bun run validate-commands && bun run plugin-smoke && bun run --filter @gobing-ai/spur build:bundle
```

| Artifact | Location | Durable? |
| --- | --- | --- |
| Paired fixture matrix | `.spur/run/D68-adoption/paired-matrix.json` | scratch; transcribed in §1 |
| Result manifest | `.spur/run/D68-adoption/result-manifest.json` | scratch; values transcribed in §0/§3 |
| Hard thresholds | `.spur/run/D68-adoption/hard-thresholds.json` | scratch |
| Suite sample logs | `.spur/run/D68-adoption/{seam-graph,entry-contract}-suite-run-{1,2,3}.log` | scratch |
| Validation receipts | `.spur/run/D68-adoption/receipts.log` | scratch |
| Baseline report / fixtures | `docs/reports/workflow-owned-fixall-baseline.md`, `packages/app/tests/services/quality-gate-fixall-fixtures.json` | yes (tracked) |
| Adoption report | `docs/reports/workflow-owned-fixall-adoption.md` | yes (tracked) |

## 6. Forced re-audit on the merged tree (2026-12-20)

The first merged-tree replay uncovered two false PASS paths: a repair overwriting an existing
out-of-scope dirty file, and an exit-zero gate modifying the tree it tested. Both now block. The
recheck compares the previous gate's Git tree with the current tree, binds prior progress to the
command and scope, and requires an attempt-bound repair summary. The action also confines required
proof paths and rejects parent traversal in scope. A third engine regression reproduced a false
BLOCKED on an unrelated staged rename; the initial snapshot and live status now use the same
path normalization. The engine regressions failed before the repair and passed afterward. Focused
coverage: 23 tests passed; the standalone gate service measured 96.15% functions and 96.11%
lines, and the action measured 100% for both.

Actual isolated Git fixture runs used the source-local CLI and the same `fixall-pipeline.yaml`
definition digest as §0. Each healthy run used `test "$(cat src/a.txt)" = fixed` and captured a
terminal summary and trace. All nine healthy runs had one gate visit, zero repairs and PASS.

| Live surface | Samples (ms) | p50 (ms) | Result |
| --- | --- | --- | --- |
| Host inline | 694, 663, 619 | 663 | 3 PASS |
| Pi-selected graph, healthy | 765, 654, 792 | 765 | 3 PASS, no agent dispatch |
| Project-local Codex adapter, host graph | 657, 626, 639 | 639 | 3 PASS |
| Host repair and resume | gate 1 exit 1; gate 2 exit 0 | — | PASS, one host work item, two gates |
| Attested Pi subprocess repair | actual model stage 26,643 ms | — | PASS, one subprocess dispatch, two gates (64/58 ms) |
| Installed adapter repair-only leaf | targeted probes 13 ms | — | both probes exit 0, zero leaf gates or workflow starts |
| Coverage-only red (real Bun 1.3.14 test) | one passed test, 50% functions, 100% lines | — | FAIL, exit 1, coverage shortfall extracted, zero repairs at cap 0 |
| Stale repair attempt proof | repair summary names attempt 0 instead of 1 | — | BLOCKED before recheck command, raw exit null |

The bare Pi selector was refused on the red fixture because its write/spawn capabilities were
unattested. An isolated fixture executor declared available write/spawn capabilities and the
actual repair subprocess subsequently completed, returning a valid attempt summary. No global
adapter or executor configuration was changed.

A separate matched healthy replay used `bun run check` against an identical fixture with real
format, lint and test commands. The frozen legacy adapter was installed project-locally from
`917cbbd7dd9fdb78f07261cac0c3461718809002`. The host executed its documented formatter, lint,
test, formatter and confirming-gate sequence. Legacy command-sequence elapsed times were
310/302/311 ms (p50 310 ms); candidate workflow wall times were 770/742/724 ms (p50 742 ms).
Each legacy sequence ran one confirming gate, one separate test invocation, two formatter
invocations and one separate lint invocation. Each candidate ran one gate and zero repair
queries. The tiny fixture exposes workflow startup overhead; these observations cannot establish
production-scale latency or model-cost improvements. Historical legacy model-query counts and
provider telemetry remain unavailable, as recorded in the baseline.

Replay evidence is under `.spur/run/D68-reverify/`: `healthy-live.json`, `paired-live.json`,
`host-repair-summary.json`, `host-repair-trace.json`, `pi-repair-attested-summary.json`,
`pi-repair-attested-trace.json`, `installed-leaf-repair.json`, and `focused-coverage.log`.
Coverage and stale-proof artifacts are `d68-coverage-red-*` and `d68-stale-proof-*`;
`result-manifest.json` records artifact SHA-256 digests. The `live.py` and `paired.py` scratch drivers reproduce the healthy cohorts and retain individual
traces, summaries, install logs, fixture roots and command outputs.
