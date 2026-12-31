---
kind: design
title: Closed-Loop Daily Self-Improvement (Waves 1-4)
status: implemented
created_at: 2026-12-18
updated_at: 2026-12-23
related: [I628, I627, I622, I624, I63]
tags: [contract, workflow, improvement, sim, history-anatomy]
---

# Closed-Loop Daily Self-Improvement (Waves 1-4)

## 1. Issue and scope

Spur already owns the evaluation spine (`I621`), typed proposal ledger + SIM (`I622`), cross-project signal aggregator (`I624`), operator-gated review (`I627`), and explicit measured experiments (`I63/I64`). In practice, daily runs accumulated a write-only queue of 40 telemetry proposals with zero promoted/rejected trials because:

1. `history-anatomy` burned validation retries on `1e-9` rounding noise and inline `calc:` parsing, lacked active-key reuse, and allowed non-empty §7 remediations to pair with `[]` sidecars.
2. `improvement-review` never wrote approve/reject/apply/file-task outcomes back into `evolution_proposals` / `evolution_trials`, leaving SIM with zero positive recall and no rejection cooldowns.
3. Daily intake relied solely on session-level `history-anatomy` metrics while ignoring existing `projects signals` (`rule_eval_runs` errors, `decision_logs` reliability drops) and task/tool failure clusters.
4. Accepted Tier-2 `skill`/`rule`/`workflow` tasks did not carry a `/sp:dev-improve` replay-eval contract skeleton.

**Hard boundary (Option A):** `improvement-review.yaml` keeps `executor=host` and explicit operator approval for every direct edit and task handoff. The retired unattended `rsi-loop` (`I626`) stays retired, and zero new top-level `spur` CLI nouns are added (`ADR-130`).

## 2. Wave 1 — History-Anatomy Gate & Active Key Reuse

- **Deterministic arithmetic audit (`packages/app/src/services/history-anatomy.ts`):**
  - Relax non-integer `calc:` relative tolerance from `1e-9` to `1e-4` (integers remain exact — an
    integer-valued result stays exact even through `/`, e.g. `10 / 2 = 5.0001` is a contradiction).
  - Extract inline backticked `` `calc: ...` `` assertions individually before falling back to trailing bare `calc:` lines.
  - Run `auditArithmetic` on both `## Findings` and `## Positive patterns`.
  - Keep `plugins/sp/skills/history-anatomy/references/{report-contract,operations}.md` aligned on `1e-4` tolerance and deterministic math ownership.
- **Active queued key reuse (`config/workflows/history-anatomy.yaml`):**
  - Snapshot `spur workflow proposals --status queued --limit 1000 --json` to `.spur/run/<runId>-active-proposals.json` (fallback `[]`) in a bounded shell step before `enrich` so recurring findings reuse stable `findingKey`s instead of minting near-duplicates; a page reaching the 1000 cap writes a bounded-snapshot marker instead of reading as a complete queue.
- **Remediation-to-sidecar guard (`packages/app/src/services/history-anatomy.ts`, `history-anatomy-cli.ts`):**
  - Extend `anatomy-check` with optional `--proposals <path>` and `--sim-memory <path>` checks that flag `remediation-sidecar-empty:<findingKey>` when §7 contains a non-SIM-suppressed keyed remediation option declared in section 4 while the run's own sibling sidecar is `[]`. Preserve `1492 AC5` graceful degradation when no sidecar path is passed, the sidecar is missing/malformed/non-array, or all options are SIM-suppressed. The `correct` pass may repair only the candidate and this run's own sibling sidecar.

## 3. Wave 2 — Closing the SIM Feedback Loop

- **Review-to-SIM writeback (`packages/app/src/services/improvement-review.ts`, `packages/app/src/workflow/actions/improvement-review.ts`):**
  - Shipped (1621): optional lazy `evolution` accessor wired from `options.evolution.getDb`, receipt-first `reconcileReviewOutcomes`, deterministic trial id via `EvolutionService.recordReviewTrialOnce` + guarded `recordOnceWithStatus`, neutral `evaluating` intake outcome, `reviewCooldownHours` workflow var (default 336).
  - Inject optional `EvolutionService` (lazily backed by `getDb`).
  - On `approve` / `finalize`:
    - **Rejected action:** match active `evolution_proposals` by `(findingKey, targetPath)` (or `findingKey`), record an `evolution_trials` row with `outcome: 'rejected'`, `negativeRootCause` from operator disposition/reason, and apply a configurable cooldown (default 14 days) so `enrich` stops re-proposing rejected items.
    - **Approved `apply-direct` (certified):** mark matching proposal `promoted` and record an initial trial row with `measuredDeltaJson` carrying review/check receipt metadata.
    - **Approved `file-task`:** mark matching proposal `evaluating` and record the linked task WBS in trial metadata.
  - Missing DB/tables or unmatched proposals degrade cleanly (no-op, never fail `improvement-review`).
- **Deterministic 7-day post-fix recurrence attribution (`packages/app/src/services/evolution-attribution.ts`, `evolution_daily_observations` migration 0067, `evolution.daily-attribution` action in history-anatomy `publish`):**
  - Zero-LLM deterministic step run during daily `history-anatomy` (after `analyze` / `publish`): find proposals promoted/applied 7–14 days prior without a post-fix attribution trial, compare post-fix vs. pre-fix recurrence of `findingKey` / failure signature in SQLite, and record `evolution_trials` (`promoted` with measured reduction → `positiveTrials` recall; persistent/worsened recurrence → `rejected` / negative attribution note).

## 4. Wave 3 — Multi-Producer Verifier-Grounded Signal Funnel

- **Deterministic SQL failure-clustering fold (`packages/domain/src/analytics/failure-clusters.ts`, shipped in 1622):**
  - Bounded time-windowed query over `task_run_links`, `action_runs`, `rule_eval_runs`, and `history_tool_call` errors (`WHERE ... BETWEEN since AND until`, hard row/group cap so 10+ GB DBs stay sub-second).
  - Group recurring failures by `(errorSignature, ownerSurface, toolOrStage)` and emit top-N clusters (`failureClusters[]`) into `history-anatomy`'s deterministic JSON artifact, including up to 3 failing run IDs and up to 3 contrastive passing run IDs for the same workflow/stage/tool when present in the window.
  - A capped producer keeps `producer-truncated:<name>` and adds `producer-coverage:<name>:cap=N:matchedAtLeast=M`. The bounded query reads at most N+1 matches. An empty cluster list with this warning cannot establish zero failures.
  - Empty/missing tables degrade to `failureClusters: []`.
- **`projects signals` daily producer (`packages/app/src/evolution/cross-project-aggregator.ts`, `packages/app/src/evolution/local-signal-curation.ts`, shipped in 1622):**
  - Normalize active local `rule-error` and `decision-unreliable` signals from `projects signals` into `evolutionProposalInputSchema` items (`source: 'rule-trace'` / `'decision-reliability'`) and ingest via `EvolutionService` (deduped + SIM-filtered) so daily `improvement-review` surfaces broken rules and unreliable decisions beside `history-anatomy` findings.

## 5. Wave 4 — Tier-2 Replay-Eval Handoff to `/sp:dev-improve`

- **Contract skeleton attachment (`packages/app/src/services/improvement-review-contract-handoff.ts`, integrated in `improvement-review.ts` fileTask — shipped in 1623):**
  - When `file-task` creates an intake task for accepted Tier-2 actions whose `targetSurface` is `skill`, `rule`, or `workflow`, append a structured `## Measured Improvement Contract (Starter)` block containing a valid `measured-improvement.yaml` skeleton pre-populated with:
    - `targets`: the proposal's `targetPath`
    - `tuningCases`: evidence failing run IDs / report anchors from the review receipt
    - `holdoutCases`: `config/templates/pipeline-eval/` holdout fixture references
    - `direction` / `metric`: derived from `expectedDelta`
  - **No auto-execution:** the task body explicitly instructs the operator to review/refine bindings and invoke `/sp:dev-improve` explicitly (`I63/I64` invariant).

## 6. Verification & Rollout

- Unit + integration tests per wave in `packages/domain/tests/analytics/` and `packages/app/tests/{services,workflow}/`.
- End-to-end live verification of Phase 1 Option A on a completed 24h daily window (`date: "yesterday"`): `history-anatomy.yaml` publishes a comparable report + non-empty `anatomy-proposals.json` → `improvement-review.yaml --async --json` survives bounded process-group teardown, preserves `executor=host`, persists `.spur/memory/improvement-reviews/ir-*.json`, and pauses cleanly for operator review.
