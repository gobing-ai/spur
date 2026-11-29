---
schema_version: 1
name: Catalog-wide decision.outcome ground-truth logging for reliability scoring
status: todo
template: feature-impl
created_at: 2026-11-29T06:39:42.491Z
updated_at: "2026-11-29T06:51:47.468Z"
feature_id: I621
priority: P1
tags: ["rsi", "decision", "observability", "I621"]
estimate_hours: 5

---

## 1489. Catalog-wide decision.outcome ground-truth logging for reliability scoring

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §5. Currently `decision.outcome` is only sparsely wired (e.g. `reviewSeverityOutcome` in `packages/app/src/decision/decision-outcome.ts`), leaving `spur decision status --reliability --json` without accuracy data for most decisions in `config/decisions/*.yaml`. Independent of the workflow eval/budget tasks. Covers feature scenarios R5 and R6.

### Requirements

- [ ] R1. Inventory every decision id declared across `config/decisions/*.yaml` — `executor-failure-class` (`config/decisions/executor.yaml:20`), `gate-evidence` (`config/decisions/gates.yaml:18`), `anatomy-validation-verdict` (`config/decisions/history-anatomy.yaml:23`), `idea-recommendation` (`config/decisions/idea-pipeline.yaml:21`), `needs-design` (`config/decisions/idea-pipeline.yaml:31`), `maker-liveness` (`config/decisions/maker-liveness.yaml:28`), `failure-class` (`config/decisions/task-pipeline.yaml:19`) — and write, for each, which observed outcome labels count as correct for each served value in the project `decisions.outcomeMap` (`packages/config/src/index.ts:930`). Emission alone cannot produce accuracy: without a map entry the report keeps `accuracy: null` (`packages/app/src/decision/decision-reliability.ts:29`), so the map is part of the requirement, not an optional extra.
- [ ] R2. Emit `recordDecisionOutcome` (`packages/app/src/decision/decision-outcome.ts:60`) at each decision's downstream settlement boundary, using the originating invocation's correlation id that the decision service already returns (`packages/app/src/decision/decision-service.ts:613`) and the observed ground-truth result at that boundary (e.g. retry outcome for `failure-class`, review severity for the review gate, publication survival for `anatomy-validation-verdict`). Emission is best effort and first-write-wins: an unknown invocation id or a duplicate observation must be skipped/logged, never thrown into and never retried around the governed workflow step.
- [ ] R3. Centralize the mappers in `packages/app/src/decision/decision-outcome.ts` (same shape as the existing `reviewSeverityOutcome`, `:108`) so every caller converts its artifact through one typed function per decision instead of ad-hoc strings; the outcome vocabulary stays the bounded lowercase slug pattern already enforced (`DECISION_OUTCOME_PATTERN`).
- [ ] R4. Verify with `spur decision status --reliability --json` (`apps/cli/src/commands/decision.ts:370`) that each catalog decision with recorded rows reports non-null `accuracy` and `fallbackAccuracy` (`packages/app/src/decision/decision-reliability.ts:66`, `:68`), while a decision with zero rows keeps the documented `evidence: 'none'` shape with null accuracy (`:122`) — that null is correct, not a defect.
- [ ] R5. Reuse the existing single-topic surface only: no new CLI noun, no schema/table change, no second ledger — `recordDecisionOutcome` writes through `SystemEventDao` into the same `system_events` / `decision_logs` plane read by the reliability report.

### Acceptance Criteria

- [ ] AC1 — All catalog decisions emit ground-truth decision.outcome events for reliability scoring (each of the seven ids has a mapper, a wired settlement site, and a `decisions.outcomeMap` entry)
- [ ] AC2 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (no new noun, no schema or table change; rows land in the existing `system_events` plane)
- [ ] AC3 — `spur decision status --reliability --json` reports non-null `accuracy` and `fallbackAccuracy` for every catalog decision that has recorded outcomes, while a decision with no rows keeps `evidence: 'none'` and null accuracy
- [ ] AC4 — Outcome emission is best effort: an unknown invocation id, a duplicate outcome, or a ledger write failure is skipped/logged and never fails, retries or blocks the governed workflow step

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Extend the existing outcome module (`packages/app/src/decision/decision-outcome.ts`) with one mapper per catalog decision plus a small settlement helper that takes `(deps, invocationId, artifact)` and returns `recorded | skipped`, so a settlement site never builds outcome strings inline. Mappers are pure functions over the artifact already in hand (task document, gate report, eval record), which keeps them unit-testable without a DB.
- **Correlation path:** the decision service returns `invocationId` (`packages/app/src/decision/decision-service.ts:613`) to its caller; that id is the only join key `recordDecisionOutcome` accepts, and it refuses an id with no `decision.end` row (`UnknownDecisionInvocationError`, `packages/app/src/decision/decision-outcome.ts:25`). Settlement sites must therefore carry the id from the served call to the boundary — no re-derivation, no timestamp matching.
- **Write path:** `recordDecisionOutcome` inserts through `SystemEventDao` with the `decision.outcome` catalog envelope and copies the decision's `run_id` (`packages/app/src/decision/decision-outcome.ts:88`), so the Board renders the outcome beside the events it explains. First write wins (`packages/app/src/decision/decision-outcome.ts:67`) — a later observation describes the same invocation and must not double-count.
- **Why not post-hoc scraping:** the reliability aggregator reads recorded rows only (`packages/app/src/decision/decision-reliability.ts:12`) and groups by served value; inferring outcomes from logs afterwards would guess a join the settlement site already has. Rejected alternative: log scraping inside `decision-reliability.ts`.
- **Decisions recorded:** the correctness map lives in project config (`decisions.outcomeMap`) rather than the decision catalog, for the reason already documented there — the catalog schema belongs to the engine package and correctness is not a property of the decision (`packages/config/src/index.ts:919`, `:930`). No schema migration, no new event name.
- **Premises verified against the tree:** outcome recording exists and is first-write-wins with an unknown-invocation refusal (`packages/app/src/decision/decision-outcome.ts:60`); the only mapper today is `reviewSeverityOutcome` (`:108`); readiness reports `accuracy`/`fallbackAccuracy` (`packages/app/src/decision/decision-reliability.ts:66`, `:68`) and documents `null` without a map (`:29`) or without rows (`:122`); the map is project config (`packages/config/src/index.ts:930`) and this checkout's `.spur/config.yaml` carries no `decisions.outcomeMap` entry, so accuracy would stay null even with rows; the CLI surface is `spur decision outcome` (`apps/cli/src/commands/decision.ts:251`) plus `spur decision status --reliability` (`:370`) and reads the map from spur config (`:387`); the served call returns the correlation id (`packages/app/src/decision/decision-service.ts:613`); the six catalog files declare the seven decision ids listed in R1; the design contract is `docs/design/rsi-eval-and-measurement-spine.md:75`.

### Plan

1. Audit: for each of the seven catalog ids, record the serving site, the settlement site, the artifact that carries the ground truth, and the outcome labels that count as correct. Write the result as the `decisions.outcomeMap` block in `.spur/config.yaml` (project layer, per `packages/config/src/index.ts:930`).
2. Add one typed mapper per id in `packages/app/src/decision/decision-outcome.ts` beside `reviewSeverityOutcome`, plus a `settleDecisionOutcome(deps, invocationId, artifact)` helper that swallows unknown-invocation and duplicate outcomes into a `skipped` result.
3. Wire the helper at each settlement boundary (workflow/app services that already hold the invocation id), one call per decision, with the run correlation carried through; keep emission off the critical path so a ledger failure cannot fail the governed step.
4. Unit tests: mapper tables (each served value → expected labels), first-write-wins, unknown invocation skipped, and a reliability-report case proving non-null `accuracy`/`fallbackAccuracy` once rows and the map exist — using in-memory SQLite and the existing `SystemEventDao` fixtures.
5. CLI check with real rows: seed outcomes through `spur decision outcome <invocationId> --outcome <label>` for a decision with a recorded `decision.end`, then confirm `spur decision status --reliability --json` reports numeric accuracy and still reports `evidence: 'none'` with null accuracy for decisions with no rows.
6. Run `bun run spur-check` and confirm no new event name or table appears in the generated schema snapshot.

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

