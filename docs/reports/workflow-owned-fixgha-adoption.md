---
kind: report
title: D69 persisted CI repair adoption
status: adopted
feature: D69
task: 1649
related: [D69, 1646, 1647, 1648, 1649]
---

# D69 persisted CI repair adoption

This report pairs the frozen [legacy baseline](workflow-owned-fixgha-baseline.md) with actual offline candidate executions. The machine-readable companion `workflow-owned-fixgha-adoption.json` preserves the per-run operation ledgers, exact Git heads and timings. All remotes were local bare Git fixtures; GitHub CLI transport was replaced by an argv-logging fake executable. No production GitHub mutation or GitHub credential use occurred. Candidate source commit at measurement: `3c82ca835f1cc28fd677b0e9c171c0730b88672e` (working-tree source digests below include pending changes).

## 1. Pinned identities and entry parity (R1)

| Source | SHA-256 |
| --- | --- |
| `config/workflows/fixgha-pipeline.yaml` | `b7fcc404bbdc81252ea149df9fb72b19728db798006dc625bb9192de54d370ed` |
| `packages/app/src/services/fixgha-run.ts` | `318c7335c1418007c5591bc6cf2857230311e2ece94693ab34bb0e7f3d7259fb` |
| `plugins/sp/commands/dev-fixgha.md` | `feb5d23ff425085fac4c1acc7d05fe059cb42e6477eec5fd14d872c220f58918` |
| `plugins/sp/skills/ci-repair/SKILL.md` | `59b8d516ff614f2890b812c901ef43fe7e0da712578df888a138a245cc404509` |
| `plugins/sp/tests/fixtures/d69-legacy-dev-fixgha.txt` | `d791386936851a1dcce4022fe2845363628d2cf8b1cf162256218176a5b5b576` |
| `plugins/sp/tests/fixtures/d69-fixgha-fixtures.json` | `7fbc834d5fd2db4046772adb85c294abffb4a04e545434297bef55e63ff55c33` |
| `bun.lock` | `64dbaa974797acfe856a3ee4aa2c0518efdd8cb8b93fdd9fb5aff988aa4649cc` |

Temporary Codex adapter installed from current marketplace with `superskill install sp --targets codex --no-global`. Both public flags (`--max-retry`, `--no-push`) match the immutable legacy command, and the positional context and default 3 remain. The current adapter routes the same graph, carries the focused skill and host receipt continuation. The [design](../design/workflow-owned-fixgha.md) owns the authority contract. Adapter identities are recorded for each observation in the companion JSON.

## 2. Matched execution and measurements (R1/R2)

| Surface | n | Observed elapsed ms | p50 ms | gh calls per run | Model dispatches |
| --- | ---: | --- | ---: | --- | --- |
| legacy inline preflight/discovery | 3 | 342, 263, 294 | 294 | 3, 3, 3 | unmetered |
| candidate source host green | 3 | 868, 992, 878 | 878 | 4, 4, 4 | 0 |
| candidate installed adapter green | 3 | 806, 767, 783 | 783 | 4, 4, 4 | 0 |
| candidate configured subprocess green | 3 | 1034, 883, 936 | 936 | 4, 4, 4 | 0 |
| candidate real Antigravity diagnosis | 1 | 64206 | 64206 | 5 | 1 |

Healthy no-op runs have zero trusted gate calls and zero mutations. The candidate adds workflow inventory discovery to pin the expected set, so its healthy host duration and one extra fake-gh command are a measured cost of stronger admission. The legacy interval times preflight/discovery commands only, while candidate times include CLI orchestration. These measurements do not imply model speedup. Host receipts were authored inline in this session; model token and billed cost telemetry is unavailable. The actual named `antigravity-cli` subprocess handled an external failure and wrote the typed proposal; the graph then produced a blocked outcome. The earlier auto-selected Pi subprocess did not complete within four minutes and was stopped. Its external fake-gh ledger contained only read-only discovery/log calls; a named executor retry succeeded. No production calls were observed. Healthy configured subprocess runs had no model work item to execute.

### Actual host engine runs

| Case | Terminal outcome | Elapsed ms | gh calls | Semantic work items | Gate calls | Local commit | Remote ref advanced |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| green | done | 858 | 4 | 0 | 0 | no | no |
| local-only | local-only | 1602 | 5 | 1 | 1 | yes | no |
| remote | done | 1815 | 6 | 1 | 1 | yes | yes |
| wrong-sha | blocked | 1743 | 7 | 1 | 1 | yes | yes |
| transient | local-only | 1182 | 5 | 1 | 0 | no | no |
| missing | blocked | 1972 | 7 | 1 | 1 | yes | yes |
| red-gate | failed | 1549 | 5 | 1 | 1 | no | no |
| external | blocked | 1832 | 5 | 1 | 0 | no | no |

The recorded gate exit receipts prove one actual trusted local gate per code repair; per-attempt commit and push receipts prove exact mutations. Red local gate did not commit or push; wrong SHA and missing expected workflow blocked after ordinary fixture push. The no-push transient fixture had zero rerun or push, and the external blocker did not edit the tree. Installed adapter local-only also produced a verified local commit, original remote ref and zero reruns. Every successful remote result was bound to the exact pushed SHA, expected run and current attempt.

## 3. Frozen fixture oracle and preservation (R2)

| Legacy fixture | Candidate evidence and disposition |
| --- | --- |
| F01 green | Three source and three installed-adapter healthy runs, three configured-subprocess healthy runs, complete expected inventory, no writes. |
| F02 pending | Discovery queued test blocks; remote pending, neutral, skipped or cancelled checks cannot pass. |
| F03 missing | Missing inventory discovery and missing required check after push block. |
| F04 wrong SHA | Actual host remote wrong-SHA case blocks; fixture remote ref and local commit preserved. |
| F05 stale attempt | Transient rerun stale attempt blocks; latest attempt succeeds only on correct run. |
| F06 duplicate names | Same display name with distinct workflow IDs freezes both; missing second workflow blocks. |
| F07 PR fork/merge | Fork blocks; exact same-repo PR check link maps to a current run/job. Wrong SHA/ref cannot pass. |
| F08 dirty | Foreign working-tree and staged edits preserved; preflight or repair refused. |
| F09 rejected push | Real bare remote rejection records pending intent/readback; repeating the action does not send another push. |
| F10 transient no-push | Actual host local-only suppression, zero rerun. |
| F11 external | Real configured model subprocess returns external diagnosis; no gate, commit, push or rerun. |
| F12 timeout | Bounded read-only observation blocks missing/pending/unsuccessful expected checks. |
| F13 interruption | Atomic intent before effects, failed hook/rejected push/uncertain rerun readback and no replay; interrupted engine entries refused. |
| F14 local-only | Actual source/adapter host local commit with unchanged remote. |
| F15 non-idempotent rerun | Explicit single rerun intent, stale/uncertain attempt held; no generic submit wrapper. |
| F16 exact SHA | Actual source host verified push and all expected current workflows. |

The adoption follow-up also restored the report classification/root cause/fix paths and verified-commit history, added exact per-attempt mutation receipts, respected the configured writable upstream alias and refused configured-secret content in a proposal. The tracked preservation replay lives in `packages/app/tests/services/fixgha-run.test.ts`, with real local Git and fake gh, and `packages/app/tests/workflow/actions/fixgha-pipeline.test.ts`. It also proves ledger tamper rejection, gate/source/index drift, unsafe target refusal, no-progress, local red gate and workflow authorization/step preservation. Existing test files are held for separately reviewed repair rather than permitting model-proposed test weakening; ambiguous or unsupported cases are blocked with residual evidence. Runtime receipt writes are atomic and no interrupted mutation is blindly replayed.

## 4. Adoption decision and checks (R3)

Adopt the workflow with the one semantic work-item definition budget. The model query count is bounded by the retry cap. Wall-clock and token-cost budget fields remain null because comparable metered production/model cohorts are unavailable. Preserve correctness thresholds even where inventory and independent checks cost additional commands.

Required execution receipts: workflow validate, dry-run, workflow cost budget, command validation, plugin smoke, CLI bundle, full lint/type/test/rules gate, build and Cloudflare tests. The `1649` task verification records the full gate result; feature-wide verification is run after all tasks close. A dynamic-guard dry-run can stop before an actual action creates its route token, which is separately exercised by real workflow runs.

## 5. Reproducibility

Run the tracked tests from their workspaces:

```bash
(cd plugins/sp && bun test tests/d69-fixgha-baseline.test.ts)
(cd packages/app && bun test tests/services/fixgha-run.test.ts tests/workflow/actions/fixgha-pipeline.test.ts tests/workflow/replay-matrix.test.ts)
```

Actual source CLI, installed-adapter and subprocess fixtures were retained under `.spur/run/D69-reverify/` as `live.py`, `parity.py`, `subprocess-probe.py`, `subprocess-healthy.py` and their JSON receipts. These scratch copies are volatile; the companion JSON records the actual observations and source identities for the durable corpus. No global plugin installation, release or production GitHub operation is part of this adoption.
