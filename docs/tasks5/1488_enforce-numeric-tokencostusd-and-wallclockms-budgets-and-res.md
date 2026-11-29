---
schema_version: 1
name: Enforce numeric tokenCostUsd and wallClockMs budgets and resolve pending workflow candidates
status: todo
template: feature-impl
created_at: 2026-11-29T06:39:42.490Z
updated_at: "2026-11-29T06:51:47.012Z"
feature_id: I621
priority: P1
tags: ["rsi", "budgets", "workflow", "I621"]
estimate_hours: 4

dependencies: ["1487"]
---

## 1488. Enforce numeric tokenCostUsd and wallClockMs budgets and resolve pending workflow candidates

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §3–4. Currently `config/pipeline-budgets.json` leaves `tokenCostUsd: null` on all workflows and its `wallClockMs` ceilings are never enforced by any gate; meanwhile all 4 candidates in `config/workflow-candidates.json` (deadline 2026-12-24) still have `verdict: null`. Depends on the Pareto promotion gate task. Covers feature scenarios R3, R4, R6, and R8.

### Requirements

- [ ] R1. Make the budget file fail closed: validate `config/pipeline-budgets.json` with a schema before any comparison — `schemaVersion`, and per workflow `modelQueries` a non-negative integer, `wallClockMs` / `tokenCostUsd` a positive finite number or `null`, `decision` an object or `null`. Today `loadPipelineBudgets` (`packages/app/src/workflow/run-cost.ts:199`) casts a bare `JSON.parse`, so a negative, string or object ceiling reaches `checkBudgets` and either passes or compares wrongly; a malformed entry must exit the gate non-zero with a schema error naming the pipeline and field, before any measured value is consulted.
- [ ] R2. Keep and prove the median comparison across both numeric ceilings: `checkBudgets` already loops `BUDGET_KINDS` (`packages/app/src/workflow/run-cost.ts:210`, `:196`) and skips null budget or null measured values, so the remaining work is coverage — a `wallClockMs` breach, a `tokenCostUsd` breach, and a zero-run workflow that must not fail on missing samples — asserted through `runBudgetGate` (`:353`) rather than only the unit helper.
- [ ] R3. Populate measured numeric `tokenCostUsd` and refreshed `wallClockMs` in `config/pipeline-budgets.json` for workflows with real terminal runs (today every entry is `tokenCostUsd: null`, e.g. `:9`, `:27`), keeping `null` only for genuinely unmeasured workflows, and record a same-commit `decision` for every numeric raise so `detectSilentRaises` (`packages/app/src/workflow/run-cost.ts:231`) stays green.
- [ ] R4. Wire `spur workflow cost --budget config/pipeline-budgets.json --json` into `spur-check-feature` (`package.json:93`) so the budget gate runs at the feature boundary; per ADR-119 (`docs/00_ADR.md:1919`) repo-wide cost checks belong there, not in per-task `spur-check`, and no new npm script is needed beyond the existing `spur workflow cost` verb (`apps/cli/src/commands/workflow/cost.ts:50`).
- [ ] R5. Evaluate and resolve all 4 pending candidates in `config/workflow-candidates.json` (`task-pipeline-triage-lanes` at `:6`/`:19`, `check-dedup-task-pipeline` at `:22`/`:35`, `wrapup-drift-probe` at `:38`/`:51`, `idea-pipeline-guard-legibility` at `:54`/`:62`) with `spur workflow promote-evaluate`, then `spur workflow promote-resolve` using the evaluated verdict, and confirm `spur workflow promote-check --json` exits 0 with no overdue or unresolved candidate. Because two of them register `delta.baselineAgentRunCount: 0` while the live `task-pipeline` declares 3 `agent.run` actions, `promote-evaluate` refuses them on registry/live drift (`packages/app/src/workflow/promotion-commands.ts:516`) until the registration baseline is corrected to the live count; and because `promote-resolve` refuses a `--decision` contradicting the verdict (`:549`) and refuses `promote` unless the live count equals `delta.agentRunCount` (`:566`), each resolution must follow the evaluated verdict — a candidate whose change is not applied resolves as `delete`, and that recorded outcome is the ADR-076 answer, not a failure.

### Acceptance Criteria

- [ ] AC1 — Pipeline budgets populate and enforce numeric tokenCostUsd and wallClockMs ceilings (measured workflows compared against both; a breach exits 1 naming pipeline and metric)
- [ ] AC2 — Pending workflow candidates in workflow-candidates.json are evaluated and resolved before deadline (no `verdict: null` left for the four ids; `spur workflow promote-check --json` exits 0)
- [ ] AC3 — Budget gate fails closed on malformed budget entries (negative/string/object ceiling exits 1 with a schema error naming pipeline and field) while tolerating unmeasured workflows (zero runs → note, exit 0)
- [ ] AC4 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (only `spur workflow cost` / `promote-*`, no new noun or store)
- [ ] AC5 — `spur-check-feature` runs the budget gate, and a numeric ceiling raise without a same-commit `decision` still fails as a silent raise

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** `config/pipeline-budgets.json` stays the single budget SSOT; the gate gains a Zod-validated load path in `packages/app/src/workflow/run-cost.ts` (reusing the house schema style already used for config in `packages/config/src/index.ts`) and keeps the existing comparison/raise/coverage stages in place. Rejected alternative: a second budget file or per-task enforcement — ADR-119 (`docs/00_ADR.md:1919`) puts repo-wide cost checks in the feature-scoped gate.
- **Validation placement:** validate immediately after reading the file (`packages/app/src/workflow/run-cost.ts:353` with the loader at `:199`), returning exit 1 through the existing `errors[]` channel so `spur workflow cost --budget` keeps one output grammar; the malformed-file error must name pipeline + field + offending value and must not be softened into a note.
- **Unmeasured is unenforced:** a workflow with `runs == 0` (or a measured `null`) is skipped and still reported as `note: … no real-run measurement — budget unenforced until a run is recorded (R5)` (`packages/app/src/workflow/run-cost.ts:407`); the population step only fills numbers it actually measured from `.spur/spur.db`, and the frozen measured-file path (`--measured-file`, `apps/cli/src/commands/workflow/cost.ts:51`) is what tests use so no test depends on live history.
- **Measurement cost guard:** `.spur/spur.db` is ~10.7 GB on this checkout, so measurement is one bounded `spur workflow cost --json` invocation over the existing `readWorkflowMetrics` query; no history import, reindex or per-workflow fan-out. Numeric raises get a `decision` block in the same commit (the file's own contract, `config/pipeline-budgets.json:4`).
- **Candidate resolution:** the four candidates are graph-change records, not code: evaluate (Pareto gate task) → repair drift where needed → resolve with the evaluated verdict. `wrapup-drift-probe` (baseline 1, projection 0) and `idea-pipeline-guard-legibility` (baseline 6, projection 6) pass the drift check; the two task-pipeline candidates need their `delta.baselineAgentRunCount` corrected to the live count 3 (verified live counts: task-pipeline 3, idea-pipeline 6, wrapup-pipeline 1) before evaluate can answer. Candidate catalogue edits go through the JSON file (its shape is owned by `validateCandidate`, `packages/app/src/workflow/promotion-commands.ts:141`), and `promote-resolve` deletes the resolved entry (`packages/app/src/workflow/promotion-commands.ts:571`).
- **Premises verified against the tree:** every budget entry carries `tokenCostUsd: null` (`config/pipeline-budgets.json:9`, `:16`, `:27`) while `wallClockMs` is a number for populated pipelines; the loader performs no validation (`packages/app/src/workflow/run-cost.ts:199`); the median comparison already spans both ceilings (`:210`); the silent-raise guard exists (`:231`); the gate is reachable only through the verb (`apps/cli/src/commands/workflow/cost.ts:50`, `:62`); the feature gate chain lacks any cost step (`package.json:93`); ADR-119 places repo-wide checks in the feature gate (`docs/00_ADR.md:1919`); all four candidates are still `verdict: null` (`config/workflow-candidates.json:19`, `:35`, `:51`, `:62`); drift refusal and resolve guards are live (`packages/app/src/workflow/promotion-commands.ts:516`, `:549`, `:566`); the design contract for §3–§4 is `docs/design/rsi-eval-and-measurement-spine.md:61`, `:69`.

### Plan

1. Add the budget schema + validated loader in `packages/app/src/workflow/run-cost.ts` and route its failure into `errors[]`/exit 1; add unit tests for negative, string, non-object and missing-field ceilings plus a valid-file regression.
2. Extend `runBudgetGate` tests for a `wallClockMs` breach, a `tokenCostUsd` breach, and a zero-run workflow (skipped, noted, exit 0) using `--measured-file` fixtures — no live DB dependency.
3. Measure once: `spur workflow cost --json` over `.spur/spur.db` for the populated workflows, then write numeric `tokenCostUsd` and refreshed `wallClockMs` ceilings into `config/pipeline-budgets.json`, leaving `null` for genuinely unmeasured pipelines and adding a same-commit `decision` for any raise.
4. Add the budget gate to `spur-check-feature` in `package.json` after `workflow-promotion-check`, reusing the existing `spur workflow cost` verb (no new script, no new noun).
5. Repair the two drifted candidate registrations (`delta.baselineAgentRunCount` 0 → live 3) with an updated note, then run `spur workflow promote-evaluate <id> --json` for all four and record the emitted verdicts.
6. Resolve each candidate with `spur workflow promote-resolve <id> --decision <verdict> --json`, then confirm `spur workflow promote-check --json` exits 0 and no candidate remains with `verdict: null`.
7. Run `bun run spur-check-feature` (includes the new cost step) and `bun run build`.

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

