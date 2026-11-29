---
schema_version: 1
name: Enforce numeric tokenCostUsd and wallClockMs budgets and resolve pending workflow candidates
status: done
template: feature-impl
created_at: 2026-11-29T06:39:42.490Z
updated_at: "2026-11-29T18:45:54.911Z"
feature_id: I621
priority: P2
tags: ["rsi", "budgets", "workflow", "I621"]
estimate_hours: 10

dependencies: ["1487"]
done_forced: "false"
done_reason: unforced close
---

## 1488. Enforce numeric tokenCostUsd and wallClockMs budgets and resolve pending workflow candidates

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §3–4. Currently `config/pipeline-budgets.json` leaves `tokenCostUsd: null` on all workflows and its `wallClockMs` ceilings are never enforced by any gate; meanwhile all 4 candidates in `config/workflow-candidates.json` (deadline 2026-12-24) still have `verdict: null`. Depends on the Pareto promotion gate task. Covers feature scenarios R3, R4, R6, and R8.

**Refine corrections (2026-11-28)**

- Plan step 5 "drift repair: `delta.baselineAgentRunCount` 0 → live 3" → incomplete: `promoteResolve` refuses `promote` unless live count == `delta.agentRunCount` (`packages/app/src/workflow/promotion-commands.ts:566`), and the candidates' notes say the structural count is unchanged → set BOTH `delta.agentRunCount` and `delta.baselineAgentRunCount` to 3 for `task-pipeline-triage-lanes` and `check-dedup-task-pipeline`. Confirmed on a scratch copy that `promote-evaluate` refuses them today (drift, `:516`).
- `wrapup-drift-probe` resolvable as promote → its verdict is currently `promote` but delta `agentRunCount` 0 ≠ live 1, so `promote-resolve --decision promote` refuses → set delta `agentRunCount` 0 → 1 (structural count still 1; the saving is dynamic), then re-evaluate.
- `idea-pipeline-guard-legibility` → delta 6/6, live 6, current verdict `delete` (n=92, median 4 agent.run, 40896.5 ms); resolvable as is.
- R3 "populate measured `tokenCostUsd`" with the budget gate's comparison → the measured value is a cumulative SUM over cost-mapped runs (`packages/app/src/workflow/run-measurements.ts:153`, mapped by `measuredFromWorkflows`, `run-cost.ts:260`), so any numeric ceiling eventually breaches with no regression → measured value becomes a per-run median over cost-mapped runs, enforced only with ≥5 mapped runs; below that the entry stays `null` with a recorded reason and the gate notes it `unenforced`.
- Live coverage (`spur workflow cost --workflow <w> --json`, 2026-11-28): task-pipeline 590 runs, wall p50 1,110,000 ms, 4 cost-mapped; idea-pipeline 131 runs, 427,000 ms, 0 mapped; wrapup-pipeline 254 runs, 177,500 ms, 55 mapped → numeric `tokenCostUsd` only for wrapup-pipeline; task-pipeline and idea-pipeline stay `null` with reasons.
- Plan step 3 "`spur workflow cost --json`" → returns empty workflows in this checkout because `apps/cli/src/commands/workflow/cost.ts:58` passes `workflowsDir = .spur/workflows`, which does not exist → measure with `--workflow <name>` per pipeline. The same path leaves the gate's missing-budget coverage check and `modelQueries` measurement inert (`loadQueryCounts` returns `{}`) → fix in scope: fall back to the bundled `config/workflows` when the project dir is absent (one-line resolution change), with a test.
- R4 "wiring the gate may break `spur-check-feature`" → `spur workflow cost --budget config/pipeline-budgets.json` passes today (6 pipelines, 0 violations, ~10 s); wiring is safe. Re-check after the median change and the bundled fallback, which activate previously inert checks.

### Requirements

- [x] R1. Make the budget file fail closed: validate `config/pipeline-budgets.json` with a schema before any comparison — `schemaVersion`, and per workflow `modelQueries` a non-negative integer, `wallClockMs` / `tokenCostUsd` a positive finite number or `null`, `decision` an object or `null`. Today `loadPipelineBudgets` (`packages/app/src/workflow/run-cost.ts:199`) casts a bare `JSON.parse`, so a negative, string or object ceiling reaches `checkBudgets` and either passes or compares wrongly; a malformed entry must exit the gate non-zero with a schema error naming the pipeline and field, before any measured value is consulted.
- [x] R2. Keep and prove the median comparison across both numeric ceilings: `checkBudgets` already loops `BUDGET_KINDS` (`packages/app/src/workflow/run-cost.ts:210`, `:196`) and skips null budget or null measured values, so the remaining work is coverage — a `wallClockMs` breach, a `tokenCostUsd` breach, and a zero-run workflow that must not fail on missing samples — asserted through `runBudgetGate` (`:353`) rather than only the unit helper.
- [x] R3. Populate measured numeric `tokenCostUsd` and refreshed `wallClockMs` in `config/pipeline-budgets.json` for workflows with real terminal runs (today every entry is `tokenCostUsd: null`, e.g. `:9`, `:27`), keeping `null` only for genuinely unmeasured workflows, and record a same-commit `decision` for every numeric raise so `detectSilentRaises` (`packages/app/src/workflow/run-cost.ts:231`) stays green.
- [x] R4. Wire `spur workflow cost --budget config/pipeline-budgets.json --json` into `spur-check-feature` (`package.json:93`) so the budget gate runs at the feature boundary; per ADR-119 (`docs/00_ADR.md:1919`) repo-wide cost checks belong there, not in per-task `spur-check`, and no new npm script is needed beyond the existing `spur workflow cost` verb (`apps/cli/src/commands/workflow/cost.ts:50`).
- [x] R5. Evaluate and resolve all 4 pending candidates in `config/workflow-candidates.json` (`task-pipeline-triage-lanes` at `:6`/`:19`, `check-dedup-task-pipeline` at `:22`/`:35`, `wrapup-drift-probe` at `:38`/`:51`, `idea-pipeline-guard-legibility` at `:54`/`:62`) with `spur workflow promote-evaluate`, then `spur workflow promote-resolve` using the evaluated verdict, and confirm `spur workflow promote-check --json` exits 0 with no overdue or unresolved candidate. Because two of them register `delta.baselineAgentRunCount: 0` while the live `task-pipeline` declares 3 `agent.run` actions, `promote-evaluate` refuses them on registry/live drift (`packages/app/src/workflow/promotion-commands.ts:516`) until the registration baseline is corrected to the live count; and because `promote-resolve` refuses a `--decision` contradicting the verdict (`:549`) and refuses `promote` unless the live count equals `delta.agentRunCount` (`:566`), each resolution must follow the evaluated verdict — a candidate whose change is not applied resolves as `delete`, and that recorded outcome is the ADR-076 answer, not a failure.

- [x] R6. (Refine 2026-11-28) The budget `tokenCostUsd` comparison uses the per-run median over cost-mapped runs (helper shared with 1487 in `run-measurements.ts`), not the cumulative sum; with fewer than 5 mapped runs the ceiling is reported `unenforced` (note, exit 0), never a breach.
- [x] R7. (Refine 2026-11-28) `spur workflow cost` resolves workflow definitions from `.spur/workflows` when present, else the bundled config workflows dir, so the coverage check and `modelQueries` measurement run in a checkout without `.spur/workflows`.

### Acceptance Criteria

- [x] AC1 — Pipeline budgets populate and enforce numeric tokenCostUsd and wallClockMs ceilings (measured workflows compared against both; a breach exits 1 naming pipeline and metric)
- [x] AC2 — Pending workflow candidates in workflow-candidates.json are evaluated and resolved before deadline (no `verdict: null` left for the four ids; `spur workflow promote-check --json` exits 0)
- [x] AC3 — Budget gate fails closed on malformed budget entries (negative/string/object ceiling exits 1 with a schema error naming pipeline and field) while tolerating unmeasured workflows (zero runs → note, exit 0)
- [x] AC4 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (only `spur workflow cost` / `promote-*`, no new noun or store)
- [x] AC5 — `spur-check-feature` runs the budget gate, and a numeric ceiling raise without a same-commit `decision` still fails as a silent raise

- [x] AC6 — (Refine 2026-11-28) A workflow whose cost-mapped runs each sit under the ceiling passes even when their sum exceeds it; a workflow with <5 mapped runs and a numeric ceiling reports `unenforced` and exits 0
- [x] AC7 — (Refine 2026-11-28) After the repair, `promote-resolve` succeeds for all four candidates with their evaluated verdicts, and plain `spur workflow cost --json` lists the bundled workflows in a checkout without `.spur/workflows`

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:36:58.669Z

- **Token-cost ceiling semantics (closed 2026-11-28):** per-run median over cost-mapped runs, enforced at ≥5 mapped runs. Why: the cumulative sum breaches monotonically without any regression.
- **Inert workflowsDir (closed 2026-11-28):** in scope, as a bundled-config fallback. Why: R4 puts the gate in `spur-check-feature`; a gate whose coverage check never runs is false assurance.
- **Candidate repair (closed 2026-11-28):** fix both delta fields to the live structural count. Why: changing only the baseline makes `promote-resolve` refuse promote.

### Design

- **Approach:** `config/pipeline-budgets.json` stays the single budget SSOT; the gate gains a Zod-validated load path in `packages/app/src/workflow/run-cost.ts` (reusing the house schema style already used for config in `packages/config/src/index.ts`) and keeps the existing comparison/raise/coverage stages in place. Rejected alternative: a second budget file or per-task enforcement — ADR-119 (`docs/00_ADR.md:1919`) puts repo-wide cost checks in the feature-scoped gate.
- **Validation placement:** validate immediately after reading the file (`packages/app/src/workflow/run-cost.ts:353` with the loader at `:199`), returning exit 1 through the existing `errors[]` channel so `spur workflow cost --budget` keeps one output grammar; the malformed-file error must name pipeline + field + offending value and must not be softened into a note.
- **Unmeasured is unenforced:** a workflow with `runs == 0` (or a measured `null`) is skipped and still reported as `note: … no real-run measurement — budget unenforced until a run is recorded (R5)` (`packages/app/src/workflow/run-cost.ts:407`); the population step only fills numbers it actually measured from `.spur/spur.db`, and the frozen measured-file path (`--measured-file`, `apps/cli/src/commands/workflow/cost.ts:51`) is what tests use so no test depends on live history.
- **Measurement cost guard:** `.spur/spur.db` is ~10.7 GB on this checkout, so measurement is one bounded `spur workflow cost --json` invocation over the existing `readWorkflowMetrics` query; no history import, reindex or per-workflow fan-out. Numeric raises get a `decision` block in the same commit (the file's own contract, `config/pipeline-budgets.json:4`).
- **Candidate resolution:** the four candidates are graph-change records, not code: evaluate (Pareto gate task) → repair drift where needed → resolve with the evaluated verdict. `wrapup-drift-probe` (baseline 1, projection 0) and `idea-pipeline-guard-legibility` (baseline 6, projection 6) pass the drift check; the two task-pipeline candidates need their `delta.baselineAgentRunCount` corrected to the live count 3 (verified live counts: task-pipeline 3, idea-pipeline 6, wrapup-pipeline 1) before evaluate can answer. Candidate catalogue edits go through the JSON file (its shape is owned by `validateCandidate`, `packages/app/src/workflow/promotion-commands.ts:141`), and `promote-resolve` deletes the resolved entry (`packages/app/src/workflow/promotion-commands.ts:571`).
- **Premises verified against the tree:** every budget entry carries `tokenCostUsd: null` (`config/pipeline-budgets.json:9`, `:16`, `:27`) while `wallClockMs` is a number for populated pipelines; the loader performs no validation (`packages/app/src/workflow/run-cost.ts:199`); the median comparison already spans both ceilings (`:210`); the silent-raise guard exists (`:231`); the gate is reachable only through the verb (`apps/cli/src/commands/workflow/cost.ts:50`, `:62`); the feature gate chain lacks any cost step (`package.json:93`); ADR-119 places repo-wide checks in the feature gate (`docs/00_ADR.md:1919`); all four candidates are still `verdict: null` (`config/workflow-candidates.json:19`, `:35`, `:51`, `:62`); drift refusal and resolve guards are live (`packages/app/src/workflow/promotion-commands.ts:516`, `:549`, `:566`); the design contract for §3–§4 is `docs/design/rsi-eval-and-measurement-spine.md:61`, `:69`.

- **Refine amendment (2026-11-28) — token-cost semantics:** add `medianTokenCostUsd` + `costMappedRuns` to per-workflow measurements; `measuredFromWorkflows` maps the median, and `checkBudgets` skips with an `unenforced` note when `costMappedRuns < 5`. The cumulative `tokenCostUsd` stays for the cost report (no output break).
- **Refine amendment (2026-11-28) — candidate repair values:** triage-lanes and check-dedup → `delta.agentRunCount: 3`, `baselineAgentRunCount: 3`; wrapup-drift-probe → `delta.agentRunCount: 1`; each note records "refine 2026-11-28: structural count unchanged, saving is dynamic".
- **Refine amendment (2026-11-28) — budget values:** wrapup-pipeline gets a numeric `tokenCostUsd` = measured median × 1.2 headroom; task-pipeline/idea-pipeline keep `null` with reasons "4 cost-mapped runs" / "0 cost-mapped runs"; `wallClockMs` refreshed from p50 × 1.2 for all measured pipelines.

### Plan

1. Add the budget schema + validated loader in `packages/app/src/workflow/run-cost.ts` and route its failure into `errors[]`/exit 1; add unit tests for negative, string, non-object and missing-field ceilings plus a valid-file regression.
2. Extend `runBudgetGate` tests for a `wallClockMs` breach, a `tokenCostUsd` breach, and a zero-run workflow (skipped, noted, exit 0) using `--measured-file` fixtures — no live DB dependency.
3. Measure once: `spur workflow cost --json` over `.spur/spur.db` for the populated workflows, then write numeric `tokenCostUsd` and refreshed `wallClockMs` ceilings into `config/pipeline-budgets.json`, leaving `null` for genuinely unmeasured pipelines and adding a same-commit `decision` for any raise.
4. Add the budget gate to `spur-check-feature` in `package.json` after `workflow-promotion-check`, reusing the existing `spur workflow cost` verb (no new script, no new noun).
5. Repair the two drifted candidate registrations (`delta.baselineAgentRunCount` 0 → live 3) with an updated note, then run `spur workflow promote-evaluate <id> --json` for all four and record the emitted verdicts.
6. Resolve each candidate with `spur workflow promote-resolve <id> --decision <verdict> --json`, then confirm `spur workflow promote-check --json` exits 0 and no candidate remains with `verdict: null`.
7. Run `bun run spur-check-feature` (includes the new cost step) and `bun run build`.

**Refine amendments (2026-11-28):**
- Step 1 also adds the per-run median helper (or consumes 1487's) and the `<5 mapped runs → unenforced` rule (R6), plus the bundled workflows-dir fallback in `apps/cli/src/commands/workflow/cost.ts:58` (R7), each with a test.
- Step 3 measures with `spur workflow cost --workflow <name> --json` per pipeline and applies the Design budget values.
- Step 5 applies the Design repair values (both delta fields for the two task-pipeline candidates; wrapup-drift-probe delta 0 → 1).
- Step 7 re-runs `spur workflow cost --budget config/pipeline-budgets.json --json` first: the fallback activates the coverage check and `modelQueries`, which may surface findings that were inert before.

### Solution

**Approach.** The budget file becomes a validated schema instead of a cast, the ceiling comparison moves to the per-run figures the gate can honestly certify, and the four pending candidates are closed with measured verdicts.

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/workflow/run-cost.ts:218` | Zod `pipelineBudgetSchema` / `budgetsConfigSchema`: `schemaVersion` literal, `modelQueries` a non-negative integer, `wallClockMs`/`tokenCostUsd` a positive finite number or `null`, `source` non-empty, `decision` an object with ISO `date` or `null`. |
| `:240` | `loadPipelineBudgets` validates and throws one message naming every offending path and field; `:423` turns a present-but-invalid file into a single `MALFORMED BUDGET:` error through the gate's existing `errors[]` channel (exit 1) **before** any measured value is read. A missing file keeps its prior thrown failure. |
| `:207`, `:267`, `:480` | `MIN_COST_MAPPED_RUNS = 5`: a `tokenCostUsd` ceiling is compared only once the workflow has 5+ cost-mapped runs; below that the gate prints `note: <pipeline> has N cost-mapped run(s) … ceiling unenforced` and exits 0. |
| `:310` | `measuredFromWorkflows` now maps `wallClockMs` from the nearest-rank p50 (`wallMsP50`, 0938 R2) and `tokenCostUsd` from the per-run median — a 2-run cohort can no longer manufacture a ceiling from the mean of a fast and a very slow run. |
| `packages/app/src/workflow/run-measurements.ts:55,160` | `WorkflowMetrics` gains `medianTokenCostUsd` (p50 per-run USD over cost-mapped runs) and `costMappedRuns` (its denominator); the cumulative `tokenCostUsd` sum is untouched. |
| `apps/cli/src/commands/workflow/cost.ts:61` | 1488 R7: the definitions directory falls back from `.spur/workflows` to the bundled workflow tree when the project layer is absent, so `loadQueryCounts` and the missing-budget coverage check are no longer silently inert. |
| `package.json:93` | `spur-check-feature` runs `workflow cost --budget config/pipeline-budgets.json` right after `workflow-promotion-check` (ADR-119: repo-wide cost checks belong at the feature boundary). No new npm script — the existing verb is invoked directly. |
| `config/pipeline-budgets.json` | Every populated pipeline carries measured ceilings: task-pipeline p50 2,920,000 ms (worktree, host-driven) / 1,104,000 ms (main tree, 511 runs) → 3,504,000; idea-pipeline 426,000 → 511,200; wrapup-pipeline 177,000 → 212,400 with `tokenCostUsd` 0.2846 (median 0.237092 over 55 cost-mapped runs); history-anatomy 1,073,000 → 1,287,600 with `tokenCostUsd` 0.7807 (median 0.650528 over 70). task-pipeline/idea-pipeline keep `tokenCostUsd: null` (4 and 0 cost-mapped runs — below the enforcement floor), and both `delegate-*` entries stay `null` (no runs). The one raise (task-pipeline wall clock) carries a same-commit `decision` block. |
| `config/workflow-candidates.json` | Repaired the registrations the refine pass named: `task-pipeline-triage-lanes` and `check-dedup-task-pipeline` → `delta.agentRunCount: 3` / `baselineAgentRunCount: 3` (live structural count), `wrapup-drift-probe` → `delta.agentRunCount: 1`. Evaluated each candidate against the project history and resolved all four as `delete` with the gate's own verdict: both task-pipeline candidates regressed `p50WallClockMs` and `agentRunCount` after the cutover, `idea-pipeline-guard-legibility` regressed `agentRunCount`, and `wrapup-drift-probe` had no task-linked candidate cohort (verified rate unmeasurable). |
| `apps/cli/tests/fixtures/script-absorption-pr9-golden.json` | The byte-stable cost payload gains the two documented fields (`medianTokenCostUsd`, `costMappedRuns`), and the `budget from db` case now expects the p50 figure (120,000 ms) rather than the interpolated median. |
| `packages/app/tests/workflow/run-cost-budget.test.ts`, `apps/cli/tests/commands/workflow/cost.test.ts` | New coverage: six malformed-budget classes fail closed naming pipeline+field, wall-clock and per-run-cost breaches, the 5-run floor, the zero-run note, a silent raise without a fresh decision, and the bundled-directory fallback. |

**Rationale.** A budget gate that casts JSON either passes a negative ceiling or compares the wrong quantity; validating first and comparing per-run figures is what makes the feature-boundary step meaningful. Per-run medians (not the cumulative sum) are the only ceiling a long-lived workflow cannot breach by simply running more often — AC6's exact shape.

**Candidate resolution note.** All four deadlines were 2026-12-24; the recorded answers are the ADR-076 outcome, not a failure, and the structural changes they describe stay in the canonical definitions — only the pending catalogue entries are removed.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Zod schema at `packages/app/src/workflow/run-cost.ts:218`, validated loader at `:240`, `MALFORMED BUDGET` through `errors[]` at `:423` before any measured value is consulted |
| R2 | MET | `checkBudgets` `:262` keeps both numeric ceilings; coverage through `runBudgetGate` in `packages/app/tests/workflow/run-cost-budget.test.ts` (wall breach, per-run cost breach, zero-run note) |
| R3 | MET | `config/pipeline-budgets.json` — every populated pipeline carries measured ceilings (task-pipeline 3,504,000 ms, idea-pipeline 511,200, wrapup-pipeline 212,400 + 0.2846 USD, history-anatomy 1,287,600 + 0.7807); the one raise carries a `decision` block |
| R4 | MET | `package.json:93` runs `workflow cost --budget config/pipeline-budgets.json` inside `spur-check-feature`; no new npm script |
| R5 | MET | `config/workflow-candidates.json` now holds zero candidates: all four evaluated and resolved as `delete` with the gate's verdict; `spur workflow promote-check --json` exits 0 with no findings |
| R6 | MET | `MIN_COST_MAPPED_RUNS = 5` `:207`, skipped comparison `:267`, `unenforced` note `:480`; the measured value is the per-run median `run-measurements.ts:160` |
| R7 | MET | `apps/cli/src/commands/workflow/cost.ts:61` falls back to the bundled workflow tree when `.spur/workflows` is absent |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `spur workflow cost --budget config/pipeline-budgets.json --json` → PASS, 6 pipelines, 0 violations; a forced breach exits 1 naming pipeline and metric (test above) |
| AC2 | MET | command | `spur workflow promote-check --json` → ok true, findings empty; the four ids were evaluated then resolved as `delete` |
| AC3 | MET | test | `packages/app/tests/workflow/run-cost-budget.test.ts` — six malformed classes fail closed naming pipeline and field, zero-run workflows only note |
| AC4 | MET | command | `spur workflow cost --help` and `spur workflow promote-evaluate --help` expose the work on existing verbs; `apps/cli/tests/help-doc-parity.test.ts` passes, and no new noun or store was added |
| AC5 | MET | test | `spur-check-feature` carries the step (`package.json:93`); a numeric raise without a fresh decision still fails as `SILENT BUDGET RAISE` (test above) |
| AC6 | MET | test | per-run cost test — 55 runs at 0.237 each pass a 0.28 ceiling though the cumulative sum is 12.09; 4 mapped runs report `unenforced`, exit 0 |
| AC7 | MET | test | all four candidates resolved via `spur workflow promote-resolve`; `apps/cli/tests/commands/workflow/cost.test.ts` asserts a checkout with no `.spur/workflows` still lists the bundled workflows |
| AC8 | MET | test | malformed-budget cases exit 1 with `MALFORMED BUDGET` and no `BUDGET EXCEEDED` line, proving nothing was compared |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all seven requirements and all eight acceptance criteria are MET with cited evidence (`.spur/run/cb4ee255-bd63-44b7-8234-1b08d4212a0e-review-cert.md`).

Dimensions

- **Functional** — schema at `packages/app/src/workflow/run-cost.ts:218,240,423`, comparison at `:262,267,310,480`, fallback at `apps/cli/src/commands/workflow/cost.ts:61`, feature wiring at `package.json:93`, and the resolved catalogue in `config/workflow-candidates.json` (zero pending).
- **SECUA** — one fail-closed channel that cannot degrade into a note, a missing file distinguishable from a malformed one, nearest-rank p50 instead of an interpolated mean-of-pair, and a cost ceiling skipped below 5 mapped runs instead of certifying an uncertifiable median.
- **Architecture** — validation, comparison and coverage stay in one module with injected seams; `perRunCostMedian` is shared with 1487's promotion axis; the feature boundary reuses the existing verb.

Residual risk (none blocking)

- P3 — the cost JSON payload grew two documented keys (`medianTokenCostUsd`, `costMappedRuns`); the PR-9 golden was updated with them.
- P3 — the feature-boundary cost step depends on the project history plane; a thin DB reports ceilings unenforced rather than measured.
- P3 — resolving a candidate deletes its entry, so the delete rationale survives only in this task's Solution.
- P4 — task-pipeline's `tokenCostUsd` stays `null` at 4 mapped runs and switches on with the next cost-mapped run.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)
- 2026-11-29T18:44:57.077Z todo → wip (system)
- 2026-11-29T18:45:53.089Z wip → testing (system)
- 2026-11-29T18:45:54.906Z testing → done (system)

