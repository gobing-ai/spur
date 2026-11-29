---
schema_version: 1
name: Canary Watch settlement, automatic snapshot rollback, and evolution.rollback EventBus wiring
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.320Z
updated_at: "2026-11-29T07:55:06.742Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - canary
  - rollback
  - events
  - I623
estimate_hours: 5

dependencies: ["1494"]
---

## 1495. Canary Watch settlement, automatic snapshot rollback, and evolution.rollback EventBus wiring

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §3. Depends on the detached worktree ratchet runner task. Monitors promoted Tier 1 `.spur/` overrides over a live watch window (`N=5` runs or `48h`), automatically restores pre-mutation snapshots on regression, emits `evolution.rollback` on EventBus, and locks healthy promotions. Covers feature scenarios R3, R4, R5, and R7.

**Refine corrections (2026-11-28)**

- Settles "on `history.refresh` / `workflow.completed`" events → neither exists. `history.refresh` is a queue job type (`HISTORY_REFRESH_JOB`, `history-refresh-service.ts:36`, handled in `apps/server/src/serve.ts:1188`). The catalog has no `workflow.completed`; the nearest are `workflow.run.done|failed|finalized` → settlement becomes a pure `settleCanaries(now)` that two places call: the rsi-loop `canary-settle` step (1496) and the end of the serve `history.refresh` job handler (best effort, logged, never fails the refresh). No new event subscription.
- R3 "expose `spur workflow canary-check --json`" → a new public verb, which needs operator consent with design context (AGENTS.md public-surface consent; design §4 marks it optional) → dropped from scope. Watch state is readable via `spur workflow proposals --status evaluating --json` (I622) and `watch.json`.
- `evolution.rollback` / `evolution.promoted` "registered in event-names.ts" → `SystemEventSource` has no `evolution` member (`packages/app/src/services/event-names.ts`), and `apps/server/src/modules/events/event-names.ts` re-exports the catalog → add `'evolution'` to the union and both catalog entries, with an event-names test.
- Snapshot capture and opening the watch record → moved to 1494 (R5, `snapshot.ts`), since Tier 1 promotion needs them there. This task consumes `listWatches`/`restore` → R1 narrows to settlement. AC1 (promotion) and AC4 (scheduled loop) belong to 1494 and 1496.
- Tripwire "fire rate" → no analytic exists. `workflow.tripwire.fired` persists to the run log (`workflow-run-log-sink.ts:166,403`) → rate = cohort runs with ≥1 fired event ÷ cohort runs, read from the run trace store. The baseline rate is snapshotted into `watch.json` at promotion.
- `verifiedRate` → task-level and null with a zero denominator (`packages/domain/src/analytics/verified-outcome.ts`). Expiry with zero cohort runs is undefined → expiry with `runs = 0` settles `promoted`, with `measuredDelta.inconclusive = true` and no rollback. A null rate is never treated as a regression. `ponytail:` with a small cohort a single failure trips the rule; add a minimum-n or confidence interval if false rollbacks appear.
- The cohort for a target → runs that started after `promotedAt`, filtered to workflows that load the overridden artifact. For a decision or rule override that is project-wide, so the cohort is all terminal non-dry workflow runs after `promotedAt`.

### Requirements

- [ ] R1. Implement `CanaryWatchService` in `packages/app/src/evolution/canary-watch.ts` persisting active watch windows (`proposalId`, `trialId`, `targetPath`, `snapshotPath`, `baselineMetrics`, `windowRuns`, `windowExpiresAt`) and settling them on `history.refresh` / `workflow.completed`.
- [ ] R2. On live regression (`verifiedRate < baseline.verifiedRate` or tripwire fire rate >= 2x baseline), atomically restore the pre-mutation snapshot to `.spur/`, record a `reverted` trial + 72-hour cooldown in `evolution_trials`, and emit `evolution.rollback` on `EventBus` (registered in `packages/app/src/services/event-names.ts`).
- [ ] R3. On healthy window completion (`runs >= windowRuns` or `now >= windowExpiresAt` with 0 regressions), retire the snapshot, mark the proposal `promoted`, emit `evolution.promoted`, and expose `spur workflow canary-check --json` under existing `spur workflow`.

- [ ] R4. (Refine 2026-11-28, replaces R1's event trigger) `CanaryWatchService.settleCanaries(now)` iterates `listWatches()` (1494) and, for each watch:
  - computes `{ runs, verifiedRate, tripwireRate }` for the cohort since `promotedAt`;
  - applies R2 (regression → `restore`, record a `reverted` trial with root cause `canary-regression:<metric>` and `cooldownHours`, emit `evolution.rollback`);
  - otherwise, if the window is complete, applies R3 minus the verb (archive the watch, record the outcome, emit `evolution.promoted`).

  The method is idempotent: a settled watch moves to `snapshots/<trialId>/settled.json` and is skipped. It is called from rsi-loop `canary-settle` and at the end of the serve `history.refresh` handler, inside try/catch.
- [ ] R5. (Refine 2026-11-28) Add `'evolution'` to `SystemEventSource`, plus catalog entries `evolution.rollback` and `evolution.promoted` (payload: `proposalId`, `trialId`, `targetPath`, `metrics`) in `packages/app/src/services/event-names.ts`.
- [ ] R6. (Refine 2026-11-28) Rules: a null `verifiedRate` on either side is not a regression. Expiry with zero runs settles `promoted` with `inconclusive: true`. The tripwire rule is `rate ≥ 2 × baseline`, or `≥ 2` fired runs when the baseline is 0, per design §3.

### Acceptance Criteria

- [ ] AC1 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
- [ ] AC2 — Canary Watch automatically rolls back regressed Tier 1 overrides and emits evolution.rollback
- [ ] AC3 — Healthy Canary Watch window locks the promoted baseline without rollback
- [ ] AC4 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

- [ ] AC5 — (Refine 2026-11-28, scopes AC2) Given a watch whose cohort's `verifiedRate` drops below baseline, `settleCanaries` restores the prior bytes and records a `reverted` trial with a cooldown. The bus receives `evolution.rollback`, and a second call is a no-op
- [ ] AC6 — (Refine 2026-11-28, scopes AC3) Given a healthy cohort of `windowRuns` runs, or expiry with zero runs (`inconclusive`), the watch settles `promoted` without touching the live file

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:55:06.741Z

- **Settlement trigger (closed 2026-11-28):** a pure `settleCanaries(now)` from rsi-loop and the serve refresh job. Why: the cited events do not exist.
- **`canary-check` verb (closed 2026-11-28):** out of scope. Why: a new public verb needs operator consent, and existing proposal listings cover read access.
- **Zero-run expiry (closed 2026-11-28):** settle `promoted` with `inconclusive`. Why: no evidence of regression, and rollback must be evidence-driven.

### Design

- **Approach:** Hook Canary Watch settlement into the existing `history.refresh` / `EventBus` pipeline rather than spawning a separate polling timer, and store snapshots under `.spur/evolution/snapshots/<trialId>/`.
- **Rejected alternative:** Relying on `git revert` for `.spur/` rollback — rejected because `.spur/` project overrides may be gitignored in downstream repos.
- **Invariants:** Snapshot restore handles both modified files (restore original bytes) and newly created files (`absent` sentinel -> unlink); rollback is idempotent.

- **Refine amendment (2026-11-28) — pull, not push:** settlement is a callable method invoked at two existing points rather than a bus subscriber, because no completion event exists. The serve `history.refresh` hook is cadence only; correctness does not depend on it.
- **Test seams:** inject the cohort reader (run store + verified-outcome) and the bus. Tests use a temp `.spur/evolution` tree and a fake cohort.

### Plan

1. Register `evolution.rollback` and `evolution.promoted` event names and payload schemas in `packages/app/src/services/event-names.ts`.
2. Implement `packages/app/src/evolution/canary-watch.ts` (snapshot capture, rolling cohort comparison, atomic restore, healthy lock).
3. Wire settlement trigger into `packages/app/src/services/history-refresh-service.ts` and expose `spur workflow canary-check --json` in `apps/cli/src/commands/workflow/`.
4. Add unit tests covering regression rollback (existing file + absent sentinel), `evolution.rollback` event emission, SIM cooldown recording, and healthy baseline lock.

**Refine amendments (2026-11-28):**
1. Event-names union and catalog (R5) plus a test.
2. `canary-watch.ts` `settleCanaries` (R4/R6) over 1494's `snapshot.ts`.
3. A best-effort call at the end of the serve `history.refresh` handler.
4. Tests for AC5/AC6. Drop the `canary-check` verb step.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
