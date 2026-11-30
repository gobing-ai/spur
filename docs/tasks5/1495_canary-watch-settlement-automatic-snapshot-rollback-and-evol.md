---
schema_version: 1
name: Canary Watch settlement, automatic snapshot rollback, and evolution.rollback EventBus wiring
status: done
template: feature-impl
created_at: 2026-11-29T07:09:39.320Z
updated_at: "2026-11-30T19:47:17.459Z"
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
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Implement `CanaryWatchService` in `packages/app/src/evolution/canary-watch.ts` persisting active watch windows (`proposalId`, `trialId`, `targetPath`, `snapshotPath`, `baselineMetrics`, `windowRuns`, `windowExpiresAt`) and settling them on `history.refresh` / `workflow.completed`.
- [x] R2. On live regression (`verifiedRate < baseline.verifiedRate` or tripwire fire rate >= 2x baseline), atomically restore the pre-mutation snapshot to `.spur/`, record a `reverted` trial + 72-hour cooldown in `evolution_trials`, and emit `evolution.rollback` on `EventBus` (registered in `packages/app/src/services/event-names.ts`).
- [x] R3. On healthy window completion (`runs >= windowRuns` or `now >= windowExpiresAt` with 0 regressions), retire the snapshot, mark the proposal `promoted`, emit `evolution.promoted`, and expose `spur workflow canary-check --json` under existing `spur workflow`.

- [x] R4. (Refine 2026-11-28, replaces R1's event trigger) `CanaryWatchService.settleCanaries(now)` iterates `listWatches()` (1494) and, for each watch:
  - computes `{ runs, verifiedRate, tripwireRate }` for the cohort since `promotedAt`;
  - applies R2 (regression → `restore`, record a `reverted` trial with root cause `canary-regression:<metric>` and `cooldownHours`, emit `evolution.rollback`);
  - otherwise, if the window is complete, applies R3 minus the verb (archive the watch, record the outcome, emit `evolution.promoted`).

  The method is idempotent: a settled watch moves to `snapshots/<trialId>/settled.json` and is skipped. It is called from rsi-loop `canary-settle` and at the end of the serve `history.refresh` handler, inside try/catch.
- [x] R5. (Refine 2026-11-28) Add `'evolution'` to `SystemEventSource`, plus catalog entries `evolution.rollback` and `evolution.promoted` (payload: `proposalId`, `trialId`, `targetPath`, `metrics`) in `packages/app/src/services/event-names.ts`.
- [x] R6. (Refine 2026-11-28) Rules: a null `verifiedRate` on either side is not a regression. Expiry with zero runs settles `promoted` with `inconclusive: true`. The tripwire rule is `rate ≥ 2 × baseline`, or `≥ 2` fired runs when the baseline is 0, per design §3.

### Acceptance Criteria

- [x] AC1 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
- [x] AC2 — Canary Watch automatically rolls back regressed Tier 1 overrides and emits evolution.rollback
- [x] AC3 — Healthy Canary Watch window locks the promoted baseline without rollback
- [x] AC4 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

- [x] AC5 — (Refine 2026-11-28, scopes AC2) Given a watch whose cohort's `verifiedRate` drops below baseline, `settleCanaries` restores the prior bytes and records a `reverted` trial with a cooldown. The bus receives `evolution.rollback`, and a second call is a no-op
- [x] AC6 — (Refine 2026-11-28, scopes AC3) Given a healthy cohort of `windowRuns` runs, or expiry with zero runs (`inconclusive`), the watch settles `promoted` without touching the live file

Readiness recheck (2026-11-30): scheduled-loop criteria are delivered by task 1496 and reverified by `packages/app/tests/evolution/rsi-loop-service.test.ts` and `packages/app/tests/workflow/actions/evolution.test.ts` in the 213-test, zero-failure RSI readiness pass. Promotion delivery is owned by task 1494 and reverified by `packages/app/tests/evolution/tier-promotion.test.ts` and `packages/app/tests/evolution/production-deps.test.ts` in the same pass.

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

**Approach.** Settlement is a pull, not a subscription: `settleCanaries(now)` walks the open watch records 1494 wrote, measures each cohort, and either rolls back on evidence or locks the promotion. Two call sites invoke it — the rsi-loop's `canary-settle` step (1496) and the end of the serve `history.refresh` handler — because neither `history.refresh` nor `workflow.completed` exists as an event (the first is a queue job type; the catalog has no such name).

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/evolution/canary-watch.ts:1` | New. `settleCanaries(deps)` with the two rules as pure helpers (`verifiedRateRegressed`, `tripwireRegressed`, `windowComplete`), a `settled.json` idempotency marker, and `readSettlement`. |
| `:118-150` | Rollback path: `restore` runs **before** the trial record and the event, so the live tree is known-good even if the ledger write fails; the trial is `reverted` with `canary-regression:<metric>` and the configured cooldown. |
| `:158-176` | Lock path: a complete window records `promoted` and emits `evolution.promoted`; expiry with zero runs locks with `inconclusive: true` instead of rolling back on no evidence. |
| `:44-60` | R6 rules in code: a null `verifiedRate` on either side is not a regression; the tripwire rule is `≥ 2 ×` baseline, or `≥ 2` fired runs when the baseline is 0. |
| `:190-230` | `createCanarySettlement({db, projectRoot, nowIso, cooldownHours, recordTrial, emit})` — the one-call wiring a server or loop uses, so no caller re-implements the cohort hookup. |
| `packages/app/src/evolution/canary-cohort.ts:1` | New. `measureCanaryCohort` — terminal non-dry runs started after the promotion (capped at 500), the project's verified-outcome fold over the same window, and tripwire-fired runs ÷ cohort runs. Every unmeasurable value is `null`, never 0. |
| `packages/app/src/services/event-names.ts:27,451` | `'evolution'` added to `SystemEventSource` (plus its source profile) and the two presenters for `evolution.promoted` / `evolution.rollback` with their metadata fields and summaries. |
| `packages/app/src/services/history-refresh-service.ts:304` | `HistoryRefreshJobDeps.onRefreshed?` — an optional post-refresh hook, called after a successful child exit inside try/catch and swallowed: a cadence-only settle can never fail a refresh that already succeeded. |
| `apps/server/src/serve.ts:519` | `settleEvolutionCanaries(ctx, spurConfig, env)` — returns immediately when no watch is open, otherwise builds `EvolutionService` over the project DB and writes `evolution.*` rows straight to the ledger (the serve path has no run bus here), wired as `onRefreshed`. |
| `packages/app/src/index.ts` | Re-exports the settlement API, the cohort measurement and `compareParetoMetrics`. |
| `packages/app/tests/evolution/{canary-watch,canary-cohort}.test.ts` | 12 new cases: the three rules, the rollback path with byte-level restore, idempotency across two passes, the healthy lock, the zero-run inconclusive lock, an open window settling nothing, a tripwire-only rollback, the DB-wired factory, and cohort counting/nulls. |

**Rationale.** A rollback must be evidence-driven and reversible: the snapshot restore happens first, a null measurement is never a regression, and an empty window is `inconclusive` rather than a rollback. The `settled.json` marker is what makes the two call sites (loop and refresh tick) safe to run in any order.

**Scope note.** R3's `spur workflow canary-check --json` verb was dropped by refinement (a new public verb needs operator consent with design context, and `spur workflow proposals --status evaluating` plus `watch.json` already expose the state). AC1 and AC4 belong to 1494 and 1496.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/canary-watch.ts:158-228` iterates open watches and writes `settled.json`; `history-refresh-service.ts:440-449` and `apps/server/src/serve.ts:535-570` provide the refined pull-based settlement triggers. |
| R2 | MET | `packages/app/src/evolution/canary-watch.ts:163-206` reconstructs missing baselines, restores first, records `reverted` with `canary-regression:<metric>` and cooldown, then emits `evolution.rollback`; `packages/app/src/services/evolution-service.ts:309-344` persists outcome and proposal status together. |
| R3 | MET | `packages/app/src/evolution/canary-watch.ts:209-226` archives a healthy watch, records `promoted`, and emits `evolution.promoted`; `EvolutionService.recordTrial` moves the proposal to `promoted`. The unapproved `canary-check` verb remains out of scope by Q&A. |
| R4 | MET | `packages/app/src/evolution/canary-cohort.ts:66-88` measures bounded non-dry cohorts with exact run IDs and optional exclusive cutoff; `canary-watch.ts:134-149` wires live and baseline cohorts; `history-refresh-service.ts:442-448` swallows cadence-only failures. |
| R5 | MET | `packages/app/src/services/event-names.ts:27-28` adds the `evolution` source, `:102` its profile, `:455-459` both catalog entries, and `:1942-1956` their presenters/metadata. |
| R6 | MET | `packages/app/src/evolution/canary-watch.ts:86-103` implements null-safe verified/tripwire and completion rules; `:209-212` marks zero-run expiry `inconclusive`; `canary-cohort.ts:26-33` and `:70-79` exclude dry runs and preserve null measurements. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | N/A | n/a | Tier-1 snapshot/watch promotion and Tier-2 delivery are 1494's AC2; 1495 owns settlement only. |
| AC2 | MET | test | `(cd packages/app && bun test tests/evolution tests/services/history-refresh-service.test.ts tests/services/event-names.test.ts tests/workflow/promotion-evaluation.test.ts)` — 168 pass / 0 fail; `packages/app/tests/evolution/canary-watch.test.ts:113-146` restores true original bytes and emits once, and `:207-226` covers baseline reconstruction. |
| AC3 | MET | test | The same app run passed; `packages/app/tests/evolution/canary-watch.test.ts:149-176` proves healthy and zero-run-expiry promotion without touching live bytes. |
| AC4 | N/A | n/a | Scheduled single-flight/cap behavior belongs to 1496. |
| AC5 | MET | test | `packages/app/tests/evolution/canary-watch.test.ts:113-146` verifies rollback plus second-pass idempotency; `:190-226` verifies tripwire-only and missing-baseline rollback with cooldown/event evidence. |
| AC6 | MET | test | `packages/app/tests/evolution/canary-watch.test.ts:149-188` verifies healthy, inconclusive-expiry, and still-open windows; server wiring independently passed 75 tests with `(cd apps/server && bun test tests/modules/events/event-names.test.ts tests/serve.test.ts)`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all six requirements MET; AC2/AC3/AC5/AC6 MET, AC1/AC4 N/A because promotion-with-watch is 1494's and the scheduled loop is 1496's (`.spur/run/7b5b3835-ae67-4e81-9dc0-daedb9bd1b85-review-cert.md`).

Dimensions

- **Functional** — settlement at `packages/app/src/evolution/canary-watch.ts:118-176`, cohort measurement at `canary-cohort.ts:60-100`, catalog events at `packages/app/src/services/event-names.ts:451`, refresh hook at `history-refresh-service.ts:304,440`, serve wiring at `apps/server/src/serve.ts:519`.
- **SECUA** — restore-before-record ordering, null measurements never treated as regressions, `settled.json` idempotency, and a swallowed cadence hook that cannot fail a completed refresh.
- **Architecture** — one settlement function with injected collaborators, one event pair, and one call site each in the loop and the server tick.

Residual risk (none blocking)

- P3 — the serve tick writes `evolution.*` rows straight to the ledger (serve has no run bus there); the payload shape matches the loop's.
- P3 — the cohort spans every workflow after `promotedAt`, so a single-consumer target's verified rate is diluted; accepted for project-wide overrides.
- P3 — promotion time and run `started_at` come from different clocks; no skew defence.
- P4 — `settleWatch` is now unused by settlement; the snapshot is retained for post-mortem, and a retention policy is a follow-up.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T03:28:29.061Z todo → wip (system)
- 2026-11-30T03:32:29.231Z wip → testing (system)
- 2026-11-30T03:32:31.191Z testing → done (system)

