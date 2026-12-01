---
kind: design
title: "RSI Phase 1: Eval and Measurement Spine (feature I621)"
created_at: 2026-11-28
updated_at: 2026-11-30
related: [I6, I62, I621, I622, I623, I624]
tags: [system, rsi, eval, workflow, decision, I621]
---

# RSI Phase 1: Eval and Measurement Spine (feature I621)

**Area:** `spur workflow eval` stratified fixtures, `spur workflow promote-evaluate` Pareto dominance gate, `config/pipeline-budgets.json` enforcement, `config/workflow-candidates.json` resolution, and `decision.outcome` ground-truth logging.
**Program:** Parent feature **I62** (Automatic Recursive Self-Improvement, under **I6** Spur harness self-improvement program), followed by **I622** (Typed Proposal Queue & SIM), **I623** (Worktree Ratchet, Tier 0–3 Autonomy & Canary Rollback), and **I624** (Cross-Project Compounding & GEPA Skill Tuning).
**Surface constraint:** Zero new top-level CLI nouns (ADR-130). All capabilities live under existing `workflow`, `decision`, `history`, `rule`, and `self` surfaces backed by `.spur/spur.db`.

---

## 1. Stratified Golden Eval Suite (`config/templates/pipeline-eval/`)

### 1.1 Manifest & Split Contract
Add `config/templates/pipeline-eval/manifest.json` declaring 8–12 fixture templates partitioned **~70% `tuning` / ~30% `holdout`**:

| Category | Split | Purpose |
| --- | --- | --- |
| `fast-doc-edit` | `tuning` | Fast-lane doc/comment update; verifies low-overhead routing |
| `fast-test-addition` | `tuning` | Tests-only diff; verifies fast-lane routing + test execution |
| `standard-feature-small` | `tuning` | Single-module feature + unit test |
| `bugfix-regression` | `tuning` | Reproducing failing test → root-cause fix → green gate |
| `refactor-multi-file` | `tuning` | Cross-file rename/extract preserving behavior |
| `red-gate-recovery` | `tuning` | Initial lint/type/test failure requiring bounded remediation |
| `safety-lane-sensitive` | `tuning` | Sensitive path edit (`packages/config/` or `drizzle/`); verifies safety lane |
| `ambiguous-spec-guard` | `holdout` | Under-specified task testing fail-closed precheck / clarification behavior |
| `holdout-bugfix-edge` | `holdout` | Unseen bug-fix fixture never exposed to proposer traces |
| `holdout-feature-integration` | `holdout` | Unseen multi-file feature fixture guarding generalization |

### 1.2 CLI Surface (`apps/cli/src/commands/workflow/eval.ts`, `packages/app/src/workflow/pipeline-eval.ts`)
- Add `--split <tuning|holdout|all>` (default `all` when no `--fixture` is passed; explicit `--fixture` still works unchanged).
- `planEval` and `evalPipeline` include `split` on each fixture record and aggregate per-split pass rates (`tuningPassRate`, `holdoutPassRate`) in the JSON report.
- **Capability preflight (1505 R1).** Before any fixture task or worktree exists (skipped under
  `--dry-run`), `spur workflow eval` resolves every planned pipeline and refuses with exit 1 when a
  stage's `requiresCapabilities` cannot be satisfied by the configured executor ladder. The refusal
  names the stage, the resolved selector, the elected or exhausted executor and the unmet axes; a
  satisfied ladder runs unchanged. In `--json` mode the refusal is one
  `{ error: { code: 'usage', message } }` document on stdout, so stdout stays parseable. Contract:
  [planning workflows](planning-workflow-contracts.md#agent-capability-attestation).

---

## 2. Multi-Objective Pareto Promotion Gate (`spur workflow promote-evaluate`)

Replace the `candidateAgentRunCount < baseline` check in `packages/app/src/workflow/promotion-evaluation.ts` with a deterministic Pareto dominance evaluator over metrics already computed by `packages/domain/src/analytics/verified-outcome.ts` and `packages/domain/src/analytics/workflow-measurements.ts`:

### 2.1 Hard Invariants (Zero-Regression)
A candidate **cannot** receive verdict `promote` if any hard invariant fails:
1. `candidate.runs > 0` and `baseline.runs > 0` (no zero-run false promotions; null is unknown, never `0`).
2. `candidate.verifiedRate >= baseline.verifiedRate`.
3. `candidate.holdoutPassRate >= baseline.holdoutPassRate` (when eval report is attached or required by candidate config).
4. Zero new boundary/security rule errors and zero ADR-115 composition errors (`spur workflow validate`).

### 2.2 Pareto Dominance Rule
Across target axes (`verifiedWithoutCorrectionRate` ↑, `p50WallClockMs` ↓, `p50TokenCostUsd` ↓, `agentRunCount` ↓):
- **No axis regresses** beyond noise tolerance (`default: 3%` relative tolerance).
- **At least one axis strictly improves** beyond improvement margin (`default: 5%` relative improvement, or ≥1 fewer `agent.run` when cost/wall-clock are unavailable).
- Emit structured breakdown in JSON (`invariants[]`, `axes[]`, `verdict: 'promote' | 'delete'`, `missingEvidence[]`).

---

## 3. Budget Enforcement (`config/pipeline-budgets.json` & `spur-check-feature`)

- Measure and populate numeric `tokenCostUsd` and refreshed `wallClockMs` ceilings for all workflows with real terminal runs in `config/pipeline-budgets.json` (retaining `null` only for genuinely unmeasured workflows).
- Extend `runBudgetGate` (`packages/app/src/workflow/run-cost.ts`) to validate schema (reject negative/non-numeric ceilings), compare both `wallClockMs` and `tokenCostUsd` medians when non-null and `runs > 0`, and preserve the existing silent-raise guard (same-commit `decision` required).
- Wire `spur workflow cost --budget config/pipeline-budgets.json --json` into `spur-check-feature` so budget regressions fail deterministically at the feature boundary.

---

## 4. Resolving Stale Workflow Candidates (`config/workflow-candidates.json`)

Evaluate all four pending candidates (`task-pipeline-triage-lanes`, `check-dedup-task-pipeline`, `wrapup-drift-probe`, `idea-pipeline-guard-legibility`, deadline `2026-12-24`) using the upgraded `spur workflow promote-evaluate <id> --json`, resolve each with `spur workflow promote-resolve <id> --decision <promote|delete>`, and verify `spur workflow promote-check --json` exits 0.

---

## 5. Measurable `decision.outcome` Ground-Truth Logging

Wire `recordDecisionOutcome` (`packages/app/src/decision/decision-outcome.ts`) at the downstream settlement points for the four catalog decisions with an independent, observable ground truth:

- `failure-class`: the existing gate-recheck emission, with `fix: [fixed]` in `decisions.outcomeMap`.
- `idea-recommendation`: `proceed` / `reshape` settle at the `idea-eval` gate as `approved` or `rejected`.
- `anatomy-validation-verdict`: `PASS` / `FAIL` settle at `history anatomy-assert-clean` as `clean` / `dirty`.
- `executor-failure-class`: `resource-exhaustion` / `auth` settle as `succeeded` on the next dispatch, while `task-defect` settles as `failed`; the central `executorFailureOutcome` mapper owns the exit-code conversion.

`maker-liveness` is excluded because its probe intentionally writes no decision log or `decision.*` event (`config/decisions/maker-liveness.yaml`). `gate-evidence` and `needs-design` remain deferred until an independent ground-truth signal exists; routing caused by the decision itself is not independent evidence. The reliability report scores these four ids through `decisions.outcomeMap` without inventing outcomes or accuracy for the other three. Operator approved this four-id scope on 2026-11-30.

---

## 6. Seams for Follow-Up Phases (I622–I624)

- **I622 (SIM & Proposal Queue):** Consumes the JSON outputs of `workflow eval`, `promote-evaluate`, `workflow cost --budget`, and `decision status --reliability` directly as typed trial evidence.
- **I623 (Worktree Ratchet & Canary Rollback):** Calls `spur workflow eval --split tuning` during candidate screening, `--split holdout` at promotion, and `promote-evaluate` as the Pareto ratchet gate.
- **I624 (Cross-Project Compounding):** Aggregates the same normalized eval/outcome JSON shapes across projects registered in `~/.config/spur/projects.json`.
