---
kind: report
title: D68 fixall parity and measured baseline
status: frozen
created_at: 2026-12-20
feature: D68
task: 1642
related: [D68, D67, 1643, 1644, 1645]
tags: [fixall, baseline, parity, quality-gate]
---

# D68 fixall parity and measured baseline

Task 1642 (R1/R2/R3) freezes the legacy standalone `dev-fixall` behaviour **before** any migration.
The scope authority is [workflow-owned-fixall.md](../design/workflow-owned-fixall.md) §2–§6; this
report is the pinned fixture matrix, the observed baseline, and the source-anchored shared
operation map that downstream tasks 1643–1645 consume. No implementation migration ships here.

## 0. Provenance (pinned identities)

| Item | Value |
| --- | --- |
| Baseline commit | `917cbbd7dd9fdb78f07261cac0c3461718809002` (`main`, 2026-12-20) |
| Worktree | `../spur-new-runall-d68-6825` (branch `sp/runall-d68-6825`), created from the same SHA |
| Bun | 1.4.3 |
| Spur (source-local CLI: `bun apps/cli/src/index.ts`) | 0.4.72 |
| Lockfile digest (`sha256 bun.lock`) | `64dbaa974797acfe856a3ee4aa2c0518efdd8cb8b93fdd9fb5aff988aa4649cc` |
| Install state | `bun install --frozen-lockfile --ignore-scripts`; `bun run bundle:config` run once |
| Legacy surface under test | `plugins/sp/commands/dev-fixall.md:14-35` → `plugins/sp/skills/spur-dev/references/dev-operations.md:741-836` (§10 fixall) |
| Parent input projection | `config/workflows/task-pipeline.yaml:590-656` (`remediate` state) |
| Gate defaults (pipeline v10 vars) | `qualityGateCmd=${spurBin:-spur} self exec check`; `gateProbeCmd=${spurBin:-spur} self exec lint`; `formatCmd=${spurBin:-spur} self exec format`; `qualityGateMaxFixAttempts="2"`; `reviewGateMaxFixAttempts="2"`; `maxEscalations="2"`; `gateTimeoutMs="900000"` |
| Model / runner identity | Host session `deepseek/deepseek-v4.1-flash`, host-inline batch driver (`--agent inline`); no child model id reported |
| D67 status | Landed before this baseline: `config/workflows/verify-pipeline.yaml` + `docs/reports/d67-verification-adoption.md`. The shared D67 seam is the verification pipeline/operations, **not** a standalone gate operation — `qualityGateMain` is still WBS-bound (G1 below) |

Line anchors to `dev-operations.md` and `dev-fixall.md` in this report are frozen **at the baseline
commit `917cbbd7dd9fdb78f07261cac0c3461718809002`** (§10 fixall is paragraphs `dev-operations.md:741-836`
at that commit). Task 1644 rewrote §10 to the workflow-owned contract (`dev-operations.md:741-749` on
current `main`), so read live text there; the pinned fixture anchors live in the tracked fixtures JSON,
not in those line numbers.

Measurements this environment cannot read are written as **`unavailable`** with the reason; they are
never reported as zero.

## 1. Parity matrix (R1) — frozen behaviour of the legacy direct entry point

The legacy direct entry point is a model-driven inline procedure: `/sp:dev-fixall` runs
`dev-operations.md` §10 directly (no workflow YAML, no subprocess boundary, no `--agent` flag).
Only the CLI operations it calls are deterministic; everything marked *prose* has no CLI projection
today.

| Surface | Frozen behaviour (source) | Class |
| --- | --- | --- |
| Flags | `[<validation-command>]` (default project gate `spur self exec check`), `--max-retry <n>` (default 3), `--scope <path>` (default entire working tree), `--gate-log <path>` (none), `--findings <anchors>` (none) — `plugins/sp/commands/dev-fixall.md:16-27` | prose + flag table |
| Executor surface | inline host default only; **no** `--agent`/`--auto` flag exists on the legacy command (`dev-fixall.md:1-12` allowed-tools `Bash, Read, Write, Edit, Grep, Glob`) | prose (fixed) |
| Scope | `--scope <path>` limits fixes; a scoped formatter invocation may only pass path operands inside the scope (`bunx biome check --write "$SCOPE"`; never append a path to a script containing `.`) — `dev-operations.md:749` | prose policy |
| Default / custom validation | default `spur self exec check`; a custom positional command is run verbatim at the confirming step (`eval "$VALIDATION_CMD"`, capture `EXIT_CODE`, must equal 0) — `dev-operations.md:755,762-770` | prose policy + CLI gate verbs |
| Max-retry | default 3; the 7-phase retry loop iterates until `EXIT_CODE == 0` or the cap is reached, then "Ask user: [Continue / Stop]" — `dev-operations.md:772-796` | prose-only (cap has no deterministic projection) |
| Findings-only standalone | `--findings <anchors>` alone = the failing set; fix them in order, **do not** run a discovery gate; standalone keeps the final confirming validation — `dev-operations.md:746,755`; design §3 | prose policy + **CLI** `extractFindings` |
| Gate-log repair-only leaf | `--gate-log <path>` is the **only** repair-only selector (`dev-fixall.md:31`): read the log first, use its failing anchors, run **no full gate** in the hop, hand targeted-test/lint evidence to the parent `gate` recheck — `dev-operations.md:746,756,767` | prose policy + **CLI** parent `gate`/`remediate` states |
| Parent review-lane input | `task-pipeline.yaml:590-656` (`remediate`) projects a non-PASS review answer into the gate log **only on the review lane**, never after a red gate; a previously green log carrying appended non-PASS review evidence (or empty anchors) still enters the repair-only leaf — `task-pipeline-proof-chain.test.ts` (F14/F16) | **CLI** YAML guards |
| Output / exit contract | report fixed `file` + one-line summary per fix; unresolved errors reported explicitly, never suppressed; `EXIT_CODE=0` is the only success token; under `--gate-log` the hop returns fixes + targeted-test/lint evidence and the parent recheck owns the verdict — `dev-operations.md:759-770` | prose policy |

Fixture cases for §1 are named per row in §2 (F01–F16).

## 2. Fixture matrix (R2)

Pinned in the tracked JSON `packages/app/tests/services/quality-gate-fixall-fixtures.json`; replayed
by `packages/app/tests/services/quality-gate-fixall-baseline.test.ts`. Every fixture's deterministic
anchor is an existing test/quote the baseline test asserts still exists at the commit, so corpus or
test drift trips the baseline.

| ID | Case | Class | Pinned expectation |
| --- | --- | --- | --- |
| F01 | healthy standalone | deterministic | zero-exit command ⇒ `qualityGateMain` returns 0 |
| F02 | lint/type/test red (exit 1) | deterministic | run mode returns 1 on first non-lock failure, no transient retry |
| F03 | coverage-only red (zero test failures) | deterministic | under-threshold row becomes a `coverage shortfall` findings anchor |
| F04 | custom validation command completes exit 2 | deterministic taxonomy | `commandGateOutcome`: 0 PASS, 1 FAIL, other BLOCKED; standalone must tell a completed exit-2 failure from a refusal (1643) |
| F05 | timeout / spawn blocked launch | deterministic | timeout writes BLOCKED, keeps log tail, writes no receipt, exits 2 |
| F06 | repeated unchanged red (no-progress) | deterministic | recheck at unchanged digest skips the command (`check.skipped-no-progress`) |
| F07 | novel red after a green receipt | deterministic | any non-tree-matched receipt still runs the gate |
| F08 | missing / unreadable `--gate-log` | prose-only | legacy only says "read that log first"; no declared block (D-03) |
| F09 | scope escape / symlink escape | deterministic | sibling prefixes and symlinked `.spur/run/` refused before dispatch/write |
| F10 | unrelated edits / input drift | deterministic | tree-matched PASS receipt reused; code edit invalidates it; corpus excluded |
| F11 | resume / interrupted host work item | deterministic | receipt contract refuses non-done outcomes, foreign run and foreign state |
| F12 | `--findings` alone (standalone diagnosis) | prose + deterministic | `extractFindings` unique sorted anchors capped at MAX_FINDINGS; final gate retained |
| F13 | `--gate-log` + anchors (repair-only leaf) | deterministic | failed gate routes to remediate counter bump then gate recheck |
| F14 | `--gate-log` without anchors / green log + review lane | deterministic | first-pass-green gate seeds remediate findings from the review answer |
| F15 | `--max-retry` cap and exhaustion | prose-only | cap default 3; cap-0 and non-interactive exhaustion unspecified (D-04) |
| F16 | parent remediate input projection | deterministic | review answer projected only on review lane, never after red gate |

### 2.1 Observed deterministic baseline (this worktree, this commit)

`.spur/run/D68-baseline/deterministic-results.json` (written by the replay test) — 6 probes, all pass:

| Probe | Fixture | Observation |
| --- | --- | --- |
| anchor-existence | all 16 | every `file::test` / `file::quote` anchor found at the commit |
| P03 coverage | F03 | `['quality gate: coverage shortfall src/a.ts:12 funcs=50.00 lines=80.00']` |
| P04 exit taxonomy | F04 | `['PASS','FAIL','BLOCKED','BLOCKED']` for exits 0,1,2,127 |
| P12 findings anchors | F12 | `'src/a.ts:3 src/b.ts:10 '` (unique, sorted) |
| P08 WBS requirement | G1/F04 | `qualityGateMain(['run'], { wbs: '' })` = 2 |
| P10 tree capture | F10 | temp git repo: corpus edit leaves tree hash unchanged, code edit changes it (128 ms) |

Replay test: `packages/app/tests/services/quality-gate-fixall-baseline.test.ts` — 6 tests, 6 pass, 0
fail, 306 ms (from `packages/app`: `bun test tests/services/quality-gate-fixall-baseline.test.ts`).

### 2.2 Observed healthy-surface measurements (`.spur/run/D68-baseline/observations.json`)

Three matched healthy observations per measured surface, real elapsed, from the worktree root with
the source-local CLI:

| Surface | Command | Exit codes | Elapsed ms | p50 |
| --- | --- | --- | --- | --- |
| lint probe (legacy step 2/10) | `bun apps/cli/src/index.ts self exec lint` | 0,0,0 | 25575, 8522, 11356 | **11356** |
| scope-safe formatter check (step 1) | `bunx biome check packages/app/src/services/quality-gate.ts` | 0,0,0 | 145, 126, 128 | **128** |
| targeted test re-run (step 8) | `bun test tests/services/quality-gate-timeout.test.ts --test-name-pattern "a full-tier timeout writes BLOCKED"` | 0,0,0 | 497, 474, 479 | **479** |

Unavailable observations, with reasons:

- **Full gate (`self exec check`)** — `unavailable`: the full project gate is owned by the
  task-pipeline `gate` state and is never run inside the `implement` stage (task 0436 R2 budget).
  Task 1645 measures the full-gate economics against the candidate on the integrated tree.
- **Model-driven semantic phases (4–6 diagnosis/fixes and the cap prompt)** — `unavailable` as an
  isolated child observation: this baseline ran on the host-inline batch session; token/cost
  telemetry is not exposed there, and no child model id is reported. Deterministic CLI probes are
  **not** model observations.
- **Historical incident** — the legacy double-gate cost recorded at `dev-operations.md:756`
  (0482 ran the gate 3× + standalone `bun run test`, recheck a 5th) is labelled history only, not
  a replayed fixture.

## 3. Shared operation map / seam audit (R3)

Confirmed reusable owners vs confirmed gaps, anchored to the baseline commit, distinguished from
the pending downstream contract.

| # | Operation | Owner (`file:line`) | Status | Downstream |
| --- | --- | --- | --- | --- |
| S1 | Gate mode dispatch + exit codes | `packages/app/src/services/quality-gate.ts:1821` (`qualityGateMain`), modes at `:1807` | **Reusable**: modes run/recheck/light/deferred/status, exit 0 PASS / 1 FAIL / 2 BLOCKED; requires env `wbs` (`:1832` exit 2) | 1643 extracts the non-task run-context seam |
| S2 | Gate execution, receipts, findings files | `quality-gate.ts:1512` (`runQualityGate`) | **Reusable** mechanics: log/findings/status/receipt files under `.spur/run/<wbs>-test-gate.*`, bounded retries, lock, receipt reuse; **WBS-scoped artifact names** (G1) | 1643 |
| S3 | Finding anchor extraction | `quality-gate.ts:178` (`extractFindings`) | **Reusable** pure function (unique, sorted, ≤`MAX_FINDINGS`=20) | 1643/1644 |
| S4 | Coverage shortfalls | `quality-gate.ts:257` (`scanCoverageShortfalls`), threshold `:248` | **Reusable** pure function; coverage-only red anchors the row | 1643/1644 |
| S5 | Gate tree identity | `quality-gate.ts:1466` (`captureGateGitTree`) | **Reusable**: alternate-index git tree hash; excludes `docs/tasks*`, `docs/features*` (`DEFAULT_EXCLUDE_GLOBS`, `proof-input-fingerprint.ts:247`) | 1643 must bind relevant inputs incl. corpus or disallow reuse (G2) |
| S6 | Gate lock | `quality-gate.ts:1300` (`acquireGateLock`) | **Reusable** bounded-wait lock, fail-closed BLOCKED | 1643 |
| S7 | Typed `command.gate` action | `packages/app/src/workflow/actions/command-gate.ts:25` (`commandGateOutcome`), runner `:112,228-309` | **Reusable** action: PASS/FAIL/BLOCKED from exit code, `softFail`, `logFile`, `timeoutMs`, `attempts`, `timedOut`, confinement guards | 1643 preserves the taxonomy |
| S8 | Proof input fingerprint | `packages/app/src/workflow/proof-input-fingerprint.ts:49` (`ComputeProofInputOptions`), `:247` excludes | **Reusable** digest over task/feature/learnings + tree; excludes corpus by default | 1643 (G2) |
| S9 | Parent `remediate` input projection | `config/workflows/task-pipeline.yaml:590-656` (remediate state) + guards pinned by `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts` | **Reusable** parent contract; review answer projected only on the review lane | 1644 keeps parity |
| S10 | Host work-item receipts | `packages/app/src/workflow/receipt.ts:27,53,265` | **Reusable** outcome/expectFiles/owned-section contract | 1643 |
| G1 | Standalone (non-task) gate operation | `quality-gate.ts:1821,1832` requires env `wbs`; artifact names are `<wbs>-…` | **Confirmed gap** — `qualityGateMain` exit 2 with no WBS; a standalone invocation has no task identity and must not fabricate one | **1643** |
| G2 | Arbitrary-command proof binding | `DEFAULT_EXCLUDE_GLOBS` (`proof-input-fingerprint.ts:247`) excludes corpus; `captureGateGitTree` excludes corpus | **Confirmed gap** — WBS/tree receipts cannot certify an arbitrary standalone command whose relevant inputs include corpus | **1643** (include corpus or conservatively disallow reuse) |
| G3 | Typed exit taxonomy vs completed custom exit 2 | `command-gate.ts:25-29` maps any non-0/1 exit to BLOCKED; legacy prose treats any non-zero `EXIT_CODE` as a repairable failure (`dev-operations.md:762-770`) | **Confirmed mismatch** — a trusted custom command completing exit 2 on a diagnostic failure is BLOCKED by taxonomy, repairable by legacy prose | **1643** scoped adapter preserving raw exit/log without changing `command.gate` |
| G4 | Gate-log / findings conflation | `dev-fixall.md:31` makes only `--gate-log` repair-only; `dev-operations.md:746` says `--findings` IS the failing set | **Confirmed prose ambiguity** — resolved by design §3 (findings-only retains the final gate; gate-log only is repair-only) but has no CLI projection | **1644** |
| G5 | Missing-log policy | `dev-operations.md:746` ("read that log first") | **Confirmed prose gap** — no block for an unreadable `--gate-log` (D-03) | **1644** |
| G6 | Retry cap / exhaustion | `dev-operations.md:772-796` (7-phase loop, asks Continue/Stop) | **Confirmed prose-only** — no attempt counter, no cap-0 or non-interactive rule (D-04) | **1643** (attempt budget) |
| G7 | Novel-vs-repeated red on a changed tree | `quality-gate.ts:495` (`resolveReceiptReuse`) + `quality-gate-receipt.test.ts` no-progress skip | **Reusable** primitive; standalone must treat repeated identical failure on unchanged inputs as stop | **1643** |

### Known defects frozen in the legacy surface (R1/R2)

| ID | Defect | Evidence |
| --- | --- | --- |
| D-01 | Gate-log and findings were conflated; only `--gate-log` selects the repair-only signal, while `--findings` alone seeds standalone diagnosis and keeps the final gate | `plugins/sp/commands/dev-fixall.md:31`; `dev-operations.md:746`; task 1642 refine correction 2026-12-20 |
| D-02 | Standalone step 6 runs the whole suite (`bun run test`) and step 9 repeats the scope-safe formatter + validation command — no dedup rule between the two full runs in prose | `dev-operations.md:752,755` |
| D-03 | A declared-but-missing/unreadable `--gate-log` has no block policy | `dev-operations.md:746`; design §3 declares block |
| D-04 | At `--max-retry` exhaustion the legacy loop asks the operator Continue/Stop; cap 0 and non-interactive behavior unspecified | `dev-operations.md:772-796` |
| D-05 | "If THREE fixes fail consecutively, STOP" is prose-only, no counter or projection | `dev-operations.md:806` |
| D-06 | Current gate needs a WBS (`qualityGateMain` exit 2 with `wbs` empty); no standalone operation | `quality-gate.ts:1821,1832` (probe P08) |
| D-07 | `command.gate` exit taxonomy maps a completed custom exit 2 to BLOCKED whereas legacy treats any non-zero as repairable | `command-gate.ts:25-29`; F04 |
| D-08 | Task tree capture excludes corpus; standalone command inputs may include corpus | `proof-input-fingerprint.ts:247`; design §3 |
| D-09 | Parent review-lane appends non-PASS review evidence to a previously green gate log | `config/workflows/task-pipeline.yaml:590-656`; F14/F16 |

## 4. Scope decisions (R3)

1. **No implementation migration.** No workflow YAML, engine, CLI verb/flag, or adapter ships in
   1642; the confirmed gaps G1–G6 are the inputs to 1643 (graph + non-task seam), 1644 (wrapper +
   focused skill), 1645 (paired measurement).
2. **No new evaluator.** The baseline reuses the existing `bun test` suites and the existing CLI
   operations; the replay test lives beside the existing `quality-gate*.test.ts` family. Workflow
   eval remains an equivalent-YAML comparator only (not a driver for the legacy inline procedure).
3. **Deterministic vs unavailable stay separate.** §2.1–2.2 record actual observations; full-gate,
   model-call and token/cost values remain `null` with reasons. No comparative speedup claim is
   made here — 1645 owns the candidate comparison.
4. **D67 re-audited.** `verify-pipeline.yaml` + the D67 adoption report are present; no standalone
   gate operation was delivered by D67 (G1 remains open for 1643).

## 5. Reproducibility and artifacts

```bash
# Fixture replay (from the worktree root; writes .spur/run/D68-baseline/deterministic-results.json)
(cd packages/app && bun test tests/services/quality-gate-fixall-baseline.test.ts)

# Healthy observations (§2.2)
bun apps/cli/src/index.ts self exec lint
bunx biome check packages/app/src/services/quality-gate.ts
(cd packages/app && bun test tests/services/quality-gate-timeout.test.ts --test-name-pattern "a full-tier timeout writes BLOCKED")
```

| Artifact | Location | Durable? |
| --- | --- | --- |
| Fixture matrix JSON | `packages/app/tests/services/quality-gate-fixall-fixtures.json` | yes (tracked) |
| Fixture replay test | `packages/app/tests/services/quality-gate-fixall-baseline.test.ts` | yes (tracked) |
| Baseline report | `docs/reports/workflow-owned-fixall-baseline.md` | yes (tracked) |
| Deterministic probe results | `.spur/run/D68-baseline/deterministic-results.json` | scratch; values transcribed in §2.1 |
| Healthy observations | `.spur/run/D68-baseline/observations.json` | scratch; values transcribed in §2.2 |

## Follow-up replay on 2026-12-20

The frozen adapter was recovered with `git archive` at the baseline SHA and installed into three
isolated project directories. Its documented healthy host command sequence was executed on a
controlled fixture (`bun run check`, with real lint and test scripts). The three observed sequences
completed successfully in 310, 302 and 311 ms; each ran two scoped formatter commands, a separate
lint and test command, and one full confirming command. The results are a retrospective replay of
the pinned procedure; historical semantic model calls and original full-project gate timing remain
unavailable. Matched candidate results and limitations are in [the adoption report](workflow-owned-fixall-adoption.md#6-forced-re-audit-on-the-merged-tree-2026-12-20), with raw command observations in `.spur/run/D68-reverify/paired-live.json`.
