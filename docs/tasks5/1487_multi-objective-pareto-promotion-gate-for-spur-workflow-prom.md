---
schema_version: 1
name: Multi-objective Pareto promotion gate for spur workflow promote-evaluate
status: todo
template: feature-impl
created_at: 2026-11-29T06:39:42.489Z
updated_at: "2026-11-29T06:51:46.471Z"
feature_id: I621
priority: P1
tags: ["rsi", "promotion", "workflow", "I621"]
estimate_hours: 6

dependencies: ["1486"]
---

## 1487. Multi-objective Pareto promotion gate for spur workflow promote-evaluate

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §2. Currently `packages/app/src/workflow/promotion-evaluation.ts` promotes solely on `candidateAgentRunCount < baseline`, ignoring quality (`verifiedRate`), holdout pass rate, latency, and token cost. Depends on the stratified Golden Eval suite task. Covers feature scenarios R2, R6, and R7.

### Requirements

- [ ] R1. Replace the single-threshold promote rule in `evaluateCandidate` (`packages/app/src/workflow/promotion-evaluation.ts:176`) with hard zero-regression invariants: `candidate.runs > 0`, `baseline.runs > 0`, `candidate.verifiedRate >= baseline.verifiedRate`, `candidate.holdoutPassRate >= baseline.holdoutPassRate` when eval evidence is attached, and zero new boundary/ADR-115 rule errors. Each invariant yields a typed result carrying `id`, `pass`, `observed`, `baseline` and, when evidence is absent, an explicit `unknown` state — never a fabricated pass and never `0` substituted for null.
- [ ] R2. Implement Pareto dominance over target axes — `verifiedWithoutCorrectionRate` ↑, `p50WallClockMs` ↓, `p50TokenCostUsd` ↓, `agentRunCount` ↓ — with a configurable relative noise tolerance (default 3%) and a strict improvement margin (default 5%, or ≥1 fewer `agent.run` when cost/wall-clock are unmeasured): no axis may regress beyond tolerance, and at least one axis must improve beyond the margin.
- [ ] R3. Emit and persist the structured breakdown — `invariants[]`, `axes[]`, `missingEvidence[]`, `verdict: 'promote' | 'delete'` — in `spur workflow promote-evaluate <id> --json`, keeping the verdict vocabulary and the candidate record shape compatible with `promote-resolve`; a failed invariant or missing cohort forces `delete` with a named reason code, never a refusal to answer.
- [ ] R4. Add optional `--eval-report <path>` to `spur workflow promote-evaluate` (CLI option plus argv parsing) so holdout pass rate comes from a `spur workflow eval --json` report; absent that flag, `holdoutPassRate` is recorded as missing evidence rather than failing the gate silently. Unknown flags keep exiting through the existing usage path.
- [ ] R5. Preserve existing behaviour that is still correct: a missing DB still evaluates as an unmeasured window, the registry/live canonical-count drift refusal stays, zero recorded real runs still cannot promote, and the text output keeps naming the measured sample count.

### Acceptance Criteria

- [ ] AC1 — Pareto promotion evaluation gates on multi-objective dominance with zero-regression invariants (verdict `promote` only when every invariant passes and at least one axis strictly improves with none regressing beyond tolerance)
- [ ] AC2 — Pareto promote-evaluate handles incomplete or zero-run history without false promotion (zero/absent cohort or missing holdout evidence yields `delete` plus named `missingEvidence[]`, and null is never treated as 0)
- [ ] AC3 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (still `spur workflow promote-evaluate`, no new noun, no new store)
- [ ] AC4 — A candidate that lowers token cost or wall clock while regressing `verifiedRate` or `holdoutPassRate` receives `delete` with the failing invariant named in the JSON report
- [ ] AC5 — `--eval-report <path>` supplies `holdoutPassRate` and its absence is reported as missing evidence; all pre-existing `promote-evaluate` flags and the text verdict line keep working

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** One deterministic evaluator in `packages/app/src/workflow/promotion-evaluation.ts` that consumes already-owned analytics instead of new queries: `deriveVerifiedOutcomeStat` from `packages/domain/src/analytics/verified-outcome.ts:125` (exposes `verifiedRate` at `:92` and `verifiedWithoutCorrectionRate` at `:96`) and the run rows from `readWorkflowRuns` (`packages/domain/src/analytics/workflow-measurements.ts:76`), aggregated with the same median/fold helpers `measuredFromWorkflows` uses (`packages/app/src/workflow/run-cost.ts:260`).
- **Why Pareto, not a scalar:** a weighted score lets a token-cost win mask a `verifiedRate` or holdout regression; the GEPA/DGM lesson in design §2.2 (`docs/design/rsi-eval-and-measurement-spine.md:42`) is that dominance keeps every axis visible. Rejected alternative: single weighted scalar score.
- **Null discipline:** every axis and invariant compares `number | null`; a null measurement is `unknown` and lands in `missingEvidence[]`, so the verdict can only be `promote` when all required evidence exists and every hard invariant passed. An unmeasured window, a zero-run cohort and a missing eval report all resolve to `delete` plus a reason code — never a crash, never a promotion.
- **Persistence and compatibility:** `WorkflowCandidateVerdict` (`packages/app/src/workflow/promotion-evaluation.ts:56`) gains the structured fields; `validateCandidate` only requires `verdict` to be `null` or an object (`packages/app/src/workflow/promotion-commands.ts:179`), so the extension is schema-compatible, and existing fields (`agentRunCount`, `agentRunDurationMs`, `candidateAgentRunCount`, `canonicalAgentRunCount`, `reason`) remain so current consumers and `promotion-commands.ts` text rendering still work. `promote-resolve` compares `verdict.decision` with `--decision` (`packages/app/src/workflow/promotion-commands.ts:549`) and, for `promote`, requires the live canonical `agent.run` count to equal `delta.agentRunCount` (`:566`) — the gate must therefore emit the honest `delete` for pending candidates whose change is not applied, instead of forcing a resolve contradiction.
- **Flag surface:** `--eval-report` is a `promote-evaluate` option in `apps/cli/src/commands/workflow/promote.ts:105` parsed in the same argv loop as `--db`/`--now`/`--config`/`--workflows-dir` (`packages/app/src/workflow/promotion-commands.ts:472`), so one grammar stays authoritative and unknown options keep throwing the usage error.
- **Premises verified against the tree:** the promote rule is exactly `runs > 0 && candidateCount < baseline` (`packages/app/src/workflow/promotion-evaluation.ts:189`); the candidate's projection field is `delta.agentRunCount` compared to `delta.baselineAgentRunCount ?? canonical` (`:186`); verified-outcome analytics exist and expose both rates (`packages/domain/src/analytics/verified-outcome.ts:92`, `:96`); run rows carry `wallClockMs` and `tokenCostUsd` (`packages/domain/src/analytics/workflow-measurements.ts:76`); median assembly already exists (`packages/app/src/workflow/run-cost.ts:260`); the drift refusal and resolve contradiction guard are live (`packages/app/src/workflow/promotion-commands.ts:516`, `:549`); the existing bar is pinned by tests (`packages/app/tests/workflow/promotion-evaluation.test.ts:58`).

### Plan

1. Land the stratified eval suite task first (produces `spur workflow eval --json` with `split` and per-split rates); this task consumes its report shape and must not duplicate it.
2. Define `ParetoInvariantResult`, `ParetoAxisDelta`, `ParetoEvidence` and extend `WorkflowCandidateVerdict` in `packages/app/src/workflow/promotion-evaluation.ts`, with tolerance/margin defaults (3% / 5%, ≥1 agent.run) as explicit constants or evaluator options.
3. Implement the evaluator as pure functions (`evaluateInvariants`, `evaluateAxes`, `decideVerdict`) over a normalized evidence object, then wire `measureAgentRunHistory` + verified-outcome rows + optional eval report into them inside `promoteEvaluate`.
4. Add optional `--eval-report <path>` parsing in `promoteEvaluate` (`packages/app/src/workflow/promotion-commands.ts:472`), the CLI option in `apps/cli/src/commands/workflow/promote.ts:105`, and a report reader that tolerates a missing/invalid file by adding to `missingEvidence[]` rather than throwing past the usage contract.
5. Keep `reason` and the text output naming sample sizes; render `invariants[]`/`axes[]`/`missingEvidence[]` only in `--json`.
6. Tests in `packages/app/tests/workflow/promotion-evaluation.test.ts` (and `promotion-commands.test.ts` for the command path): strict Pareto win promotes; a token-cost win with a `verifiedRate` regression deletes naming the invariant; equal `agent.run` counts with a wall-clock win promotes; zero candidate runs, zero baseline runs, and a missing eval report each delete with the missing-evidence entry; null is never treated as 0; existing flags still parse; unknown `--eval-report` path behavior asserted. Use in-memory SQLite fixtures for any row-reading case.
7. Run `bun run spur-check` and confirm `workflow-promotion-check` still passes on the untouched candidate catalogue.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)

