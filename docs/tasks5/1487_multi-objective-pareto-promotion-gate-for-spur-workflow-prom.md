---
schema_version: 1
name: Multi-objective Pareto promotion gate for spur workflow promote-evaluate
status: done
template: feature-impl
created_at: 2026-11-29T06:39:42.489Z
updated_at: "2026-11-30T00:44:54.685Z"
feature_id: I621
priority: P2
tags: ["rsi", "promotion", "workflow", "I621"]
estimate_hours: 10

dependencies: ["1486"]
done_forced: "false"
done_reason: unforced close
---

## 1487. Multi-objective Pareto promotion gate for spur workflow promote-evaluate

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §2. Currently `packages/app/src/workflow/promotion-evaluation.ts` promotes solely on `candidateAgentRunCount < baseline`, ignoring quality (`verifiedRate`), holdout pass rate, latency, and token cost. Depends on the stratified Golden Eval suite task. Covers feature scenarios R2, R6, and R7.

**Refine corrections (2026-11-28)**

- "Compare candidate vs baseline measured cohorts" (R1/R2) → no candidate cohort exists: `evaluateCandidate` measures only the canonical `measurement.workflow` history and promotes on `measured.agentRunCount.runs > 0 && candidate.delta.agentRunCount < baseline` (`packages/app/src/workflow/promotion-evaluation.ts:186–189`); the design (`docs/design/rsi-eval-and-measurement-spine.md` §2) never defines cohorts → cohorts frozen in Q&A/Design: baseline = before `cutoverAt`, candidate = `cutoverAt..--now`.
- "`verifiedRate`/`verifiedWithoutCorrectionRate` are available per workflow" → `deriveVerifiedOutcome(deps, {since?, until?})` (`packages/app/src/services/verified-outcome.ts:92`) is project-wide, newest-first, capped at `MAX_TASKS*20` rows (`MAX_TASKS=1000`), with `until` filtered in memory; `RunDao.traceRows` already accepts `workflow?` (`packages/domain/src/dao/run-dao.ts:89`) → add an optional `workflow` to `VerifiedOutcomeWindow` and pass it through; the cap is a documented ceiling.
- Verified rates can be structurally absent → idea-pipeline has 0 `task_run_links` (task-lifecycle 813, task-pipeline 337, feature-lifecycle 208, wrapup-pipeline 4); both denominators 0 → invariant `not-applicable`, not missing evidence; only one side 0 → missing evidence.
- "p50 token cost" source → `tokenCostUsd` in run measurements is a cumulative SUM (`packages/app/src/workflow/run-measurements.ts:153`) → the axis uses a per-run median over cost-mapped runs (shared semantics with 1488).
- Holdout "required" vs "when attached" → design §2.1(3) requires holdout only "when eval report is attached or required by candidate config"; feature I621 R7 refuses missing holdout records → reconciled: required iff `--eval-report` is passed or `measurement.requireHoldout: true`; otherwise `not-applicable`. R7 reads as "an attached/required report lacking holdout records".
- Validation invariant compares pre/post definitions → the pre-change definition is not on disk (all four candidates are already merged into canonical YAML; no parallel YAMLs in `config/workflows`) → absolute check: zero errors from `WorkflowService.validate` (`packages/app/src/services/workflow-service.ts:383`) on the canonical definition.
- Live catalogue state → two of four candidates currently hit the drift refusal (`promotion-commands.ts:516`; task-pipeline declares 3 agent.run, candidates register 0) — confirmed on a scratch copy. Repair belongs to 1488; this task's tests use fixtures, not the live catalogue.

### Requirements

- [x] R1. Replace the single-threshold promote rule in `evaluateCandidate` (`packages/app/src/workflow/promotion-evaluation.ts:176`) with hard zero-regression invariants: `candidate.runs > 0`, `baseline.runs > 0`, `candidate.verifiedRate >= baseline.verifiedRate`, `candidate.holdoutPassRate >= baseline.holdoutPassRate` when eval evidence is attached, and zero new boundary/ADR-115 rule errors. Each invariant yields a typed result carrying `id`, `pass`, `observed`, `baseline` and, when evidence is absent, an explicit `unknown` state — never a fabricated pass and never `0` substituted for null.
- [x] R2. Implement Pareto dominance over target axes — `verifiedWithoutCorrectionRate` ↑, `p50WallClockMs` ↓, `p50TokenCostUsd` ↓, `agentRunCount` ↓ — with a configurable relative noise tolerance (default 3%) and a strict improvement margin (default 5%, or ≥1 fewer `agent.run` when cost/wall-clock are unmeasured): no axis may regress beyond tolerance, and at least one axis must improve beyond the margin.
- [x] R3. Emit and persist the structured breakdown — `invariants[]`, `axes[]`, `missingEvidence[]`, `verdict: 'promote' | 'delete'` — in `spur workflow promote-evaluate <id> --json`, keeping the verdict vocabulary and the candidate record shape compatible with `promote-resolve`; a failed invariant or missing cohort forces `delete` with a named reason code, never a refusal to answer.
- [x] R4. Add optional `--eval-report <path>` to `spur workflow promote-evaluate` (CLI option plus argv parsing) so holdout pass rate comes from a `spur workflow eval --json` report; absent that flag, `holdoutPassRate` is recorded as missing evidence rather than failing the gate silently. Unknown flags keep exiting through the existing usage path.
- [x] R5. Preserve existing behaviour that is still correct: a missing DB still evaluates as an unmeasured window, the registry/live canonical-count drift refusal stays, zero recorded real runs still cannot promote, and the text output keeps naming the measured sample count.

- [x] R6. (Refine 2026-11-28) Define cohorts: baseline = terminal non-dry runs of `measurement.workflow` with `startedAt < cutover`; candidate = runs with `cutover ≤ startedAt ≤ --now`. Cutover = new optional `measurement.cutoverAt` (ISO-8601, validated in `validateCandidate`, `promotion-commands.ts:141`), else the candidate's `createdAt` truncated to 00:00Z. `measurement.runIds`, when present, still narrows both cohorts. A cohort with 0 runs is missing evidence → `delete`.
- [x] R7. (Refine 2026-11-28) Verified rates come from `deriveVerifiedOutcome` with windows `{workflow, until: cutover}` and `{workflow, since: cutover, until: now}`; add optional `workflow` to `VerifiedOutcomeWindow`, forwarded to `RunDao.traceRows`. Both denominators 0 → `not-applicable`; exactly one 0 → missing evidence.
- [x] R8. (Refine 2026-11-28) Axes use cohort medians: `agentRunCount` = median `agent.run` per run; `p50WallClockMs` = median wall clock; `p50TokenCostUsd` = median per-run cost over cost-mapped runs (null when a cohort has none → axis `unmeasured`, not a regression). The registered `delta.agentRunCount` stays only for the drift and resolve guards.
- [x] R9. (Refine 2026-11-28) Holdout: `--eval-report <candidate.json>` and `--baseline-eval-report <baseline.json>` (both `spur workflow eval --json` outputs). Required iff a report is passed or `measurement.requireHoldout: true`; otherwise `not-applicable`. Required but a side absent, or its `holdoutPassRate` null → missing evidence → `delete`. Regression = candidate rate < baseline rate − 3% tolerance (§2.2).
- [x] R10. (Refine 2026-11-28) Validation invariant = zero errors from `WorkflowService.validate` on the canonical definition (absolute, not a pre/post diff).

### Acceptance Criteria

- [x] AC1 — Pareto promotion evaluation gates on multi-objective dominance with zero-regression invariants (verdict `promote` only when every invariant passes and at least one axis strictly improves with none regressing beyond tolerance)
- [x] AC2 — Pareto promote-evaluate handles incomplete or zero-run history without false promotion (zero/absent cohort or missing holdout evidence yields `delete` plus named `missingEvidence[]`, and null is never treated as 0)
- [x] AC3 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (still `spur workflow promote-evaluate`, no new noun, no new store)
- [x] AC4 — A candidate that lowers token cost or wall clock while regressing `verifiedRate` or `holdoutPassRate` receives `delete` with the failing invariant named in the JSON report
- [x] AC5 — `--eval-report <path>` supplies `holdoutPassRate` and its absence is reported as missing evidence; all pre-existing `promote-evaluate` flags and the text verdict line keep working

- [x] AC6 — (Refine 2026-11-28) A fixture DB with runs on both sides of `cutoverAt` yields baseline/candidate cohorts split exactly at the cutover; a candidate with no runs after cutover gets `delete` with `missingEvidence` naming the candidate cohort
- [x] AC7 — (Refine 2026-11-28) For a workflow with no task-linked runs (idea-pipeline shape), the verified-rate invariants report `not-applicable` and do not block promotion; with links on only one side they report missing evidence
- [x] AC8 — (Refine 2026-11-28) Without `--eval-report` and without `requireHoldout`, the holdout invariant is `not-applicable`; with `--eval-report` but no `--baseline-eval-report` (or a null `holdoutPassRate`) the verdict is `delete` naming the missing side

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:36:25.945Z

- **Cohorts (closed 2026-11-28):** baseline = before cutover, candidate = cutover..now; cutover = `measurement.cutoverAt` else `createdAt` 00:00Z. Why: candidates merge into the canonical YAML, so time is the only available cohort axis; no parallel YAMLs exist.
- **Holdout requirement (closed 2026-11-28):** required only when a report is attached or `requireHoldout: true`; needs both candidate and baseline reports. Why: reconciles design §2.1(3) with I621 R7 without making every legacy candidate un-promotable.
- **Verified rates on unlinked workflows (closed 2026-11-28):** both denominators 0 → `not-applicable`. Why: idea-pipeline has 0 task links; treating it as missing would make it permanently un-promotable.
- **Validation invariant (closed 2026-11-28):** absolute zero-error `WorkflowService.validate`, not pre/post. Why: the pre-change definition is not on disk.
- **Deferred:** repairing the two drifted live candidates — owned by 1488.

### Design

- **Approach:** One deterministic evaluator in `packages/app/src/workflow/promotion-evaluation.ts` that consumes already-owned analytics instead of new queries: `deriveVerifiedOutcomeStat` from `packages/domain/src/analytics/verified-outcome.ts:125` (exposes `verifiedRate` at `:92` and `verifiedWithoutCorrectionRate` at `:96`) and the run rows from `readWorkflowRuns` (`packages/domain/src/analytics/workflow-measurements.ts:76`), aggregated with the same median/fold helpers `measuredFromWorkflows` uses (`packages/app/src/workflow/run-cost.ts:260`).
- **Why Pareto, not a scalar:** a weighted score lets a token-cost win mask a `verifiedRate` or holdout regression; the GEPA/DGM lesson in design §2.2 (`docs/design/rsi-eval-and-measurement-spine.md:42`) is that dominance keeps every axis visible. Rejected alternative: single weighted scalar score.
- **Null discipline:** every axis and invariant compares `number | null`; a null measurement is `unknown` and lands in `missingEvidence[]`, so the verdict can only be `promote` when all required evidence exists and every hard invariant passed. An unmeasured window, a zero-run cohort and a missing eval report all resolve to `delete` plus a reason code — never a crash, never a promotion.
- **Persistence and compatibility:** `WorkflowCandidateVerdict` (`packages/app/src/workflow/promotion-evaluation.ts:56`) gains the structured fields; `validateCandidate` only requires `verdict` to be `null` or an object (`packages/app/src/workflow/promotion-commands.ts:179`), so the extension is schema-compatible, and existing fields (`agentRunCount`, `agentRunDurationMs`, `candidateAgentRunCount`, `canonicalAgentRunCount`, `reason`) remain so current consumers and `promotion-commands.ts` text rendering still work. `promote-resolve` compares `verdict.decision` with `--decision` (`packages/app/src/workflow/promotion-commands.ts:549`) and, for `promote`, requires the live canonical `agent.run` count to equal `delta.agentRunCount` (`:566`) — the gate must therefore emit the honest `delete` for pending candidates whose change is not applied, instead of forcing a resolve contradiction.
- **Flag surface:** `--eval-report` is a `promote-evaluate` option in `apps/cli/src/commands/workflow/promote.ts:105` parsed in the same argv loop as `--db`/`--now`/`--config`/`--workflows-dir` (`packages/app/src/workflow/promotion-commands.ts:472`), so one grammar stays authoritative and unknown options keep throwing the usage error.
- **Premises verified against the tree:** the promote rule is exactly `runs > 0 && candidateCount < baseline` (`packages/app/src/workflow/promotion-evaluation.ts:189`); the candidate's projection field is `delta.agentRunCount` compared to `delta.baselineAgentRunCount ?? canonical` (`:186`); verified-outcome analytics exist and expose both rates (`packages/domain/src/analytics/verified-outcome.ts:92`, `:96`); run rows carry `wallClockMs` and `tokenCostUsd` (`packages/domain/src/analytics/workflow-measurements.ts:76`); median assembly already exists (`packages/app/src/workflow/run-cost.ts:260`); the drift refusal and resolve contradiction guard are live (`packages/app/src/workflow/promotion-commands.ts:516`, `:549`); the existing bar is pinned by tests (`packages/app/tests/workflow/promotion-evaluation.test.ts:58`).

- **Refine amendment (2026-11-28) — evidence assembly:** a new `collectParetoEvidence(deps, candidate, now, reports)` in `promotion-evaluation.ts` builds both cohorts from the run DAO (R6), calls `deriveVerifiedOutcome` twice with the workflow filter (R7), computes medians (R8) and loads the two eval reports (R9); the evaluator stays pure over that object. Invariant results are `pass | fail | not-applicable`; `missingEvidence[]` drives `delete`.
- **Refine amendment (2026-11-28) — schema:** `measurement.cutoverAt?: string` and `measurement.requireHoldout?: boolean` are optional additions to the candidate entry; `validateCandidate` rejects a non-ISO `cutoverAt` and a non-boolean `requireHoldout`. Existing entries without them stay valid (createdAt fallback, holdout not required) — no breaking change.
- **Refine amendment (2026-11-28) — per-run token cost:** median over runs with a cost mapping; shares semantics with 1488's budget fix. Implement one helper in `packages/app/src/workflow/run-measurements.ts` and consume it from both.

### Plan

1. Land the stratified eval suite task first (produces `spur workflow eval --json` with `split` and per-split rates); this task consumes its report shape and must not duplicate it.
2. Define `ParetoInvariantResult`, `ParetoAxisDelta`, `ParetoEvidence` and extend `WorkflowCandidateVerdict` in `packages/app/src/workflow/promotion-evaluation.ts`, with tolerance/margin defaults (3% / 5%, ≥1 agent.run) as explicit constants or evaluator options.
3. Implement the evaluator as pure functions (`evaluateInvariants`, `evaluateAxes`, `decideVerdict`) over a normalized evidence object, then wire `measureAgentRunHistory` + verified-outcome rows + optional eval report into them inside `promoteEvaluate`.
4. Add optional `--eval-report <path>` parsing in `promoteEvaluate` (`packages/app/src/workflow/promotion-commands.ts:472`), the CLI option in `apps/cli/src/commands/workflow/promote.ts:105`, and a report reader that tolerates a missing/invalid file by adding to `missingEvidence[]` rather than throwing past the usage contract.
5. Keep `reason` and the text output naming sample sizes; render `invariants[]`/`axes[]`/`missingEvidence[]` only in `--json`.
6. Tests in `packages/app/tests/workflow/promotion-evaluation.test.ts` (and `promotion-commands.test.ts` for the command path): strict Pareto win promotes; a token-cost win with a `verifiedRate` regression deletes naming the invariant; equal `agent.run` counts with a wall-clock win promotes; zero candidate runs, zero baseline runs, and a missing eval report each delete with the missing-evidence entry; null is never treated as 0; existing flags still parse; unknown `--eval-report` path behavior asserted. Use in-memory SQLite fixtures for any row-reading case.
7. Run `bun run spur-check` and confirm `workflow-promotion-check` still passes on the untouched candidate catalogue.

**Refine amendments (2026-11-28):**
- Before step 2: add `workflow?` to `VerifiedOutcomeWindow` (`packages/app/src/services/verified-outcome.ts`) and forward it to `traceRows`; add the per-run token-cost median helper in `run-measurements.ts` (or consume it if 1488 landed first).
- Step 3 builds evidence via `collectParetoEvidence` (Design amendment) using the R6 cohorts; extend `validateCandidate` for `cutoverAt`/`requireHoldout`.
- Step 4 also adds `--baseline-eval-report <path>` (argv loop at `promotion-commands.ts:472`, CLI option in `apps/cli/src/commands/workflow/promote.ts:~105`).
- Step 6 adds tests for AC6–AC8: cutover split, `not-applicable` verified rates, both-report holdout requirement, and that a candidate without the new fields keeps validating.

### Solution

**Approach.** The single "fewer `agent.run`" threshold is replaced by a Pareto gate over two measured cohorts. Evidence assembly lives in one function (`collectParetoEvidence`), the decision is pure (`evaluateCandidate`), and the transport injects the one thing the app layer cannot own — the canonical-definition validator.

**Cohort model (R6).** Baseline = terminal non-dry runs with `startedAt < cutover`; candidate = `cutover ≤ startedAt ≤ --now`. Cutover is `measurement.cutoverAt` (validated ISO-8601 UTC, `promotion-commands.ts:186`) else `createdAt` at 00:00Z (`promotion-evaluation.ts:276`). `measurement.runIds`, when present, still narrows both cohorts.

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/workflow/promotion-evaluation.ts:68` | `WorkflowCandidateVerdict` gains `invariants[]`, `axes[]`, `missingEvidence[]`, `cohorts`; the pre-1487 fields are unchanged (drift/resolve guards and the text line still read them). |
| `:139` | `ParetoEvidence` / `ParetoCohort` / `ParetoHoldoutReading` / `ParetoInvariantResult` / `ParetoAxisDelta` / `ParetoOptions` — the normalized evidence the evaluator reads, every numeric field `number \| null`. |
| `:276` | `resolveCutover` — the single cohort-boundary rule, echoed into the verdict for audit. |
| `:281` | `readEvalHoldoutPassRate` — parses a `spur workflow eval --json` report through the FileSystem port; a null rate or an unreadable file becomes a named gap, never a throw. |
| `:318` | `collectParetoEvidence` — reads run rows once (`readWorkflowRuns`), splits at the cutover, folds each cohort with `foldWorkflow` + `perRunCostMedian`, derives verified rates twice through `deriveVerifiedOutcome({workflow, until})` / `({workflow, since, until})`, and assembles the holdout reading. |
| `:366`, `:389` | Axis math and classification: relative delta with a 3% noise tolerance / 5% strict-improvement margin; `agentRunCount` uses exact hop counts ("≥1 fewer"), and a zero baseline is judged absolutely instead of dividing. |
| `:405` | `evaluateCandidate` — five hard invariants (baseline cohort, candidate cohort, verified-rate zero-regression, holdout when required, zero rule errors), Pareto dominance over four axes, and `promote` only when nothing failed, nothing required is missing, no axis regressed and at least one improved; every other outcome is `delete` with the failing reason named. |
| `packages/app/src/workflow/run-measurements.ts:172` | `perRunCostMedian` — nearest-rank p50 of per-run USD over cost-mapped terminal non-dry runs (shared semantics with 1488's budget axis). |
| `packages/app/src/services/verified-outcome.ts:75` | `VerifiedOutcomeWindow.workflow` — narrows the fold to one workflow's runs and forwards to `RunDao.traceRows`. |
| `packages/app/src/workflow/promotion-commands.ts:186,192` | `validateCandidate` rejects a non-ISO `cutoverAt` and a non-boolean `requireHoldout`; absent fields stay valid (createdAt fallback, holdout not required). |
| `:488` | `promoteEvaluate` parses `--eval-report` / `--baseline-eval-report`, accepts an injected `validateCanonical`, and renders the cohort sample counts plus one `missing evidence:` line per gap. |
| `:580` | `collectEvidenceFor` — the tolerant assembly: a missing DB is an unmeasured (zero-cohort) window, a throwing validator is unknown evidence, and an unreadable report is a named gap. |
| `apps/cli/src/commands/workflow/promote.ts:53,129` | `--eval-report` / `--baseline-eval-report` options and `countCanonicalErrors`, which delegates to `WorkflowService.validate` (errors + error-level composition findings) so the rule-errors invariant consumes the owning validator instead of re-implementing one. |
| `docs/help/cmd_workflow.md`, `docs/help2/workflow.md`, `plugins/sp/skills/spur-cli/references/workflows.md` | Surface docs: the two new flags and the Pareto verdict contract. |

**Behaviour preserved (R5).** The missing-DB unmeasured window, the registry/live drift refusal, the zero-runs-cannot-promote rule, the `delta.*` fields, the text line's measured sample count, `promote-check`, and `promote-resolve`'s contradiction guard are all unchanged; the live catalogue still passes `workflow promote-check`.

**Rationale.** A weighted scalar would let a token-cost win mask a quality regression, which is exactly the overfitting failure feature I621 exists to prevent; dominance keeps every axis visible, and a null measurement becomes a named gap rather than a substituted zero.

Reverification fixes (2026-11-29, 7e8d37afb): `packages/app/src/services/verified-outcome.ts:74-125` accepts a run-id population filter; `packages/app/src/workflow/promotion-evaluation.ts:329-346` forwards the candidate runIds and excludes the cutover millisecond from the inclusive baseline verified window. New SQLite integration coverage: `packages/app/tests/workflow/promotion-cohort.test.ts:1`. Holdout is now a hard zero-regression invariant (same source, holdout comparison), matching I621 R2 and design §2.1; this deliberately supersedes task refinement R9's tolerance allowance, which conflicted with the feature owner. Red/green artifacts: `.spur/run/I621-cohort-red.log`, `.spur/run/I621-holdout-red.log`, `.spur/run/I621-promotion-green.log`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/promotion-evaluation.ts:410-592` evaluates both cohorts, verified-rate zero regression, holdout zero regression, and rule errors with explicit fail/not-applicable and null-preserving values. Fresh tests at `packages/app/tests/workflow/promotion-evaluation.test.ts:90-310` passed. |
| R2 | MET | `packages/app/src/workflow/promotion-evaluation.ts:371-407` implements the four Pareto axes, 3% tolerance, 5% margin, and exact agent-count improvement. Fresh dominance/tolerance/unmeasured-axis tests at `packages/app/tests/workflow/promotion-evaluation.test.ts:90-174` passed. |
| R3 | MET | `packages/app/src/workflow/promotion-commands.ts:453-459,568-574` persists and returns the structured verdict; `apps/cli/src/commands/workflow/promote.ts:81-88` now emits `verdict`, `invariants`, `axes`, `missingEvidence`, and `cohorts`. Live fixture JSON `.spur/run/verifyall-I621-20261130T003022Z-1487-golden.json` contains 5 invariants, 4 axes, and named cohort gaps. |
| R4 | MET | `apps/cli/src/commands/workflow/promote.ts:138-139` registers both report flags; `packages/app/src/workflow/promotion-evaluation.ts:281-296` tolerantly reads them. Missing-side behavior passed at `apps/cli/tests/commands/workflow/promote.e2e.test.ts:229-241`; later R9/AC8 makes an unattached, non-required holdout not-applicable. |
| R5 | MET | Fresh tests passed for missing DB (`packages/app/tests/workflow/promotion-commands-coverage.test.ts:704`), registry/live drift (`:368`), zero runs (`apps/cli/tests/commands/workflow/promote.e2e.test.ts:209`), and text sample counts. Live `workflow promote-check --json` returned `{"ok":true,"status":"PASS","findings":[]}`. |
| R6 | MET | `packages/app/src/workflow/promotion-evaluation.ts:276-278,318-347` splits terminal non-dry rows exactly at cutover and preserves runIds. `packages/app/tests/workflow/promotion-cohort.test.ts:7-52` passed for unfiltered and narrowed populations. Malformed calendar cutovers are now rejected at `packages/app/src/workflow/promotion-commands.ts:181-187`. |
| R7 | MET | `packages/app/src/services/verified-outcome.ts:69-78,113-130` applies workflow/runIds/window filters; `packages/app/src/workflow/promotion-evaluation.ts:329-346` makes the baseline verified window end 1 ms before cutover. Fresh cohort and verified-outcome suites passed. |
| R8 | MET | `packages/app/src/workflow/promotion-evaluation.ts:253-267` folds cohort medians; `packages/app/src/workflow/run-measurements.ts:181-185` computes nearest-rank per-run cost with null for no cost mapping. Fresh run-measurements tests passed. |
| R9 | MET | `packages/app/src/workflow/promotion-evaluation.ts:474-515` requires both reports when holdout is attached/required, treats otherwise as not-applicable, names missing sides, and enforces zero regression. Tests at `packages/app/tests/workflow/promotion-evaluation.test.ts:257-310` and `apps/cli/tests/commands/workflow/promote.e2e.test.ts:229-241` passed. |
| R10 | MET | `apps/cli/src/commands/workflow/promote.ts:53-59` consumes `WorkflowService.validate`; `packages/app/src/workflow/promotion-evaluation.ts:517-534` blocks unvalidated or failing definitions. Fresh tests at `packages/app/tests/workflow/promotion-commands-coverage.test.ts:776-826` passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | test | Strict multi-objective promotion and all hard-invariant/Pareto rejection paths passed at `packages/app/tests/workflow/promotion-evaluation.test.ts:90-310` and `apps/cli/tests/commands/workflow/promote.e2e.test.ts:186-207`. |
| AC-2 | MET | test | Zero-cohort and missing-holdout tests passed; live fixture `.spur/run/verifyall-I621-20261130T003022Z-1487-golden.json` returns `delete` with `baseline-cohort` and `candidate-cohort`, never substituting 0 for null measurements. |
| AC-3 | MET | test | The existing `workflow promote-evaluate` transport and SQLite fixtures passed end to end at `apps/cli/tests/commands/workflow/promote.e2e.test.ts:186-241`; no new noun or store was added. |
| AC-4 | MET | test | Cost-win/verified-rate regression deletes at `packages/app/tests/workflow/promotion-evaluation.test.ts:117-128`; holdout regression fails at `:277-294`. Both fresh suites passed. |
| AC-5 | MET | test | Both report flags, missing-side handling, existing text verdict, and pre-existing flags passed at `apps/cli/tests/commands/workflow/promote.e2e.test.ts:186-241` and `apps/cli/tests/commands/workflow/promote.test.ts:151-197`. Unattached non-required holdout follows refined AC-8 (`not-applicable`). |
| AC-6 | MET | test | Exact cutover and empty-post-cutover behavior passed at `packages/app/tests/workflow/promotion-evaluation.test.ts:322-368` and `packages/app/tests/workflow/promotion-cohort.test.ts:7-52`. |
| AC-7 | MET | test | Linkless-on-both-sides is not-applicable and one-sided links are missing evidence at `packages/app/tests/workflow/promotion-evaluation.test.ts:224-255`; fresh tests passed. |
| AC-8 | MET | test | No-report/not-required, missing-baseline, and null/unreadable report cases passed at `packages/app/tests/workflow/promotion-evaluation.test.ts:257-310` and `apps/cli/tests/commands/workflow/promote.e2e.test.ts:229-241`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all ten requirements and all eight acceptance criteria are MET with cited evidence (`.spur/run/52c8d1c7-d007-4547-8ff1-af20ec4d3223-review-cert.md`).

Dimensions

- **Functional** — the Pareto gate lives in `packages/app/src/workflow/promotion-evaluation.ts:405` over evidence assembled at `:318`, the cohort rule at `:276`, axis math at `:366`/`:389`, and the transport wiring at `apps/cli/src/commands/workflow/promote.ts:53,129` with `packages/app/src/workflow/promotion-commands.ts:488,580`.
- **SECUA** — one missing-evidence vocabulary, every parse failure caught and named, no division by a zero baseline, and the pre-1487 verdict fields and drift/resolve guards untouched.
- **Architecture** — evidence collection and the pure decision are separate, and `WorkflowService.validate` is injected rather than re-implemented; the report change is additive against the frozen candidate verdict.

Residual risk (none blocking)

- P3 — a candidate whose only difference is an unmapped cost axis stays `unchanged`, so a cohort with no cost mapping must be resolved before the cost axis can dominate.
- P3 — the verified-rate invariant is strict while `verifiedWithoutCorrectionRate` is a tolerance axis; intentional (R1 vs R2) but easy to skim.
- P3 — the verified fold runs twice per evaluation (baseline and candidate windows) against a bounded row cap.
- P4 — `ParetoOptions` is not flag-reachable yet; the defaults are the contract.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)
- 2026-11-29T18:03:29.345Z todo → wip (system)
- 2026-11-29T18:04:45.814Z wip → testing (system)
- 2026-11-29T18:04:48.255Z testing → done (system)

