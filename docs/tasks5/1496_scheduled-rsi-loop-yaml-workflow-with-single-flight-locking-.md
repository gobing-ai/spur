---
schema_version: 1
name: Scheduled rsi-loop.yaml workflow with single-flight locking and nightly budget caps
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.321Z
updated_at: "2026-11-29T07:55:52.707Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - workflow
  - scheduler
  - I623
estimate_hours: 5

dependencies: ["1495"]
---

## 1496. Scheduled rsi-loop.yaml workflow with single-flight locking and nightly budget caps

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §4. Depends on Canary Watch and automatic rollback task. Wires the complete closed-loop RSI cycle into `config/workflows/rsi-loop.yaml`, scheduled under `spur self serve` (`bootstrap.scheduler.jobs`) with single-flight locking and hard nightly trial/cost/wall-clock caps. Covers feature scenarios R5 and R6.

**Refine corrections (2026-11-28)**

- Single-flight "lock" (design §4 `RSI_LOOP_EXCLUSIVE_KEY`) → `acquireExclusiveJob` in `job-exclusion-guard.ts` is an in-process `Map`. A manual `spur workflow run` and the serve scheduler are separate processes → use `ResourceLeaseDao.tryAcquire({ resource: 'rsi-loop', max: 1, holder: <runId>, ttlMs: maxWallClockMsPerCycle + 300000 })` (ts-db, ADR-156). A refusal ends the run as `skipped`/`already-running`. Release on every terminal path; TTL reclaim covers crashes. The scheduler entry may still set `exclusiveKey` as a cheap first filter.
- "`job.await` (`wait: daemon`) for async eval runs" → trials run inside one app-service call bounded by the wall cap, so there is no external job to await → dropped. A daemon wait adds a resume path without benefit here.
- "`ratchet-trial` (loop while under caps)" in YAML → expressing a cap or cooldown loop as state-machine transitions grows step and transition counts against ADR-115 budgets, and it cannot be unit-tested → the loop lives in `RsiLoopService.runCycle({ caps, now })` in `packages/app/src/evolution/`. YAML stays thin: `start → canary-settle → cycle → summary → done`. Each step is a builtin action (`evolution.lease`, `evolution.canary-settle`, `evolution.cycle`, `evolution.release`) registered in `packages/app/src/workflow/builtins.ts` alongside the existing `host.registerAction(..., 'builtin')` calls (`:83–112`). No public verb is added.
- Select → candidates are `queued` proposals with no active cooldown (`lookupMemory`), tier recomputed by 1493 ∈ {1,2}, ordered by `created_at`. Tier 0 and 3 are left queued (Tier 3 gets rejected inside 1494's runner).
- Cap check order → before each trial: `trials < maxTrials`, `spent + lastTrialCost ≤ maxCost` (the first trial uses `maxCost / maxTrials`), and `elapsed + lastTrialWall ≤ maxWall`. The first cap hit ends the cycle with `stopReason`; remaining proposals stay `queued`. This matches R2.
- Scheduler entry → the default scheduler timeout is 10 min, and the `history-daily-report` entry sets `timeoutMs: 6300000` for the same reason (`config/config.example.yaml`). A 20-min wall cap needs `timeoutMs: 1800000`. The cron becomes `30 5 * * *`, which lands after the 05:03 daily report. The entry is opt-in and commented out by default, since it spends money.
- `pipeline-budgets.json` → shape is `budgets.<pipeline>.{modelQueries, wallClockMs, source}` (schemaVersion 1), and `modelQueries` is guarded by `composition-baseline.test.ts` against the extracted workflow facts → add `budgets.rsi-loop` with the `modelQueries` the thin YAML declares (none; agent cost lives inside the cycle action) and `wallClockMs: null` until measured.
- Feature refs → only R5 exists on I623, not "R6", and AC2's title is not a feature scenario → R5 coverage stands. AC1/AC2 stay as task-local ACs.

### Requirements

- [ ] R1. Author `config/workflows/rsi-loop.yaml` (ADR-115 compliant) implementing `start` (single-flight lock + budget init) -> `canary-settle` -> `select-proposal` (cap check + SIM/Tier filter) -> `ratchet-trial` (loop while under caps) -> `summary` -> `done` using `job.await` (`wait: daemon`) for async eval runs.
- [ ] R2. Enforce default nightly caps (`maxTrials: 3`, `maxCostUsd: 2.0`, `maxWallClockMs: 1200000`, `cooldownHours: 72`) so reaching any cap terminates cleanly without starting another trial and leaves remaining proposals queued.
- [ ] R3. Register the opt-in nightly schedule (`05:30` daily) in `config/config.example.yaml`, add a `rsi-loop` entry to `config/pipeline-budgets.json`, rebuild bundled configs via `build:bundle`, and verify `spur workflow validate config/workflows/rsi-loop.yaml --json` passes with 0 errors.

- [ ] R4. (Refine 2026-11-28, replaces R1's loop/await) `config/workflows/rsi-loop.yaml` is thin: `start` (`evolution.lease`) → `canary-settle` (`evolution.canary-settle`, 1495) → `cycle` (`evolution.cycle` → `RsiLoopService.runCycle`) → `summary` → `done`. Every terminal path, including failure, runs `evolution.release`. It passes `spur workflow validate` with 0 errors and stays within the ADR-115 composition budgets.
- [ ] R5. (Refine 2026-11-28) Single-flight uses a `ResourceLeaseDao` lease on resource `rsi-loop`, max 1, TTL = wall cap + 5 min. A second concurrent run exits `skipped` with `already-running` and starts no trial.
- [ ] R6. (Refine 2026-11-28, refines R2) `runCycle` → `{ trials: TrialSummary[], spentUsd, elapsedMs, stopReason: 'queue-empty'|'max-trials'|'max-cost'|'max-wall-clock' }`. The cap check runs before each trial using the projection rules in Background, and caps come from `evolution.rsi` (1493 R5). It also writes the summary to `.spur/evolution/cycles/<runId>.json`.
- [ ] R7. (Refine 2026-11-28, refines R3) The example scheduler entry `rsi-loop` (cron `30 5 * * *`, `timeoutMs: 1800000`) is commented out (opt-in). Add `budgets.rsi-loop` to `config/pipeline-budgets.json` per its schema, then run `build:bundle`.

### Acceptance Criteria

- [ ] AC1 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns
- [ ] AC2 — Nightly RSI loop stops cleanly when trial, cost, or wall-clock cap is reached

- [ ] AC3 — (Refine 2026-11-28) While one process holds the `rsi-loop` lease, a second run ends `skipped`/`already-running` with zero trials. After the holder releases, or its TTL lapses, the next run acquires the lease
- [ ] AC4 — (Refine 2026-11-28) With 5 queued proposals and `maxTrials: 3`, `runCycle` runs 3 trials and stops with `max-trials`. With a projected cost over the cap it stops with `max-cost` before the trial starts. The unrun proposals remain `queued`

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:55:52.706Z

- **Single-flight (closed 2026-11-28):** a `ResourceLeaseDao` lease. Why: the in-process exclusive key does not span processes.
- **Loop placement (closed 2026-11-28):** `RsiLoopService.runCycle`, not YAML transitions. Why: ADR-115 budgets and testability.
- **`job.await` daemon (closed 2026-11-28):** not used. Why: there is no external job; the cycle is bounded in-process by the wall cap.
- **Schedule default (closed 2026-11-28):** commented out (opt-in). Why: it spends model budget unattended.

### Design

- **Approach:** Express the RSI outer loop as a standard declarative state-machine workflow in `config/workflows/rsi-loop.yaml` scheduled by existing `bootstrap.scheduler.jobs` + `JobWorkerService`, rather than adding a bespoke daemon loop.
- **Rejected alternative:** Hard-coding a background `setInterval` loop in `apps/server` — rejected because workflow traces, pause/resume, ADR-115 validation, and Board observability come for free in `ts-dual-workflow-engine`.
- **Invariants:** Single-flight exclusive key `RSI_LOOP_EXCLUSIVE_KEY` prevents overlapping nightly runs; workflow has zero new top-level CLI nouns and passes `spur workflow validate`.

- **Refine amendment (2026-11-28) — loop in code, not YAML:** the cap loop is ordinary code in `RsiLoopService` with an injected `runTrial` (1494) and clock. The YAML is orchestration only. This keeps ADR-115 counts flat and makes caps unit-testable.
- **Refine amendment (2026-11-28) — durable single-flight:** an ADR-156 lease instead of the in-process exclusive key, because a manual run and serve are separate processes.

### Plan

1. Author `config/workflows/rsi-loop.yaml` with single-flight guard, `canary-settle`, `select-proposal`, `ratchet-trial`, budget-cap exit edges, and `summary`.
2. Add opt-in `rsi-nightly` scheduler entry in `config/config.example.yaml` and coverage entry in `config/pipeline-budgets.json`.
3. Rebuild bundled configs with `bun run --filter @gobing-ai/spur build:bundle` and verify `spur workflow validate config/workflows/rsi-loop.yaml --json`.
4. Add workflow definition and budget-cap termination tests under `packages/app/tests/workflow/` proving clean stop on trial/USD/wall-clock cap exhaustion.

**Refine amendments (2026-11-28):**
1. `rsi-loop-service.ts` (R6) plus tests for AC4 with a fake `runTrial` and clock.
2. Four builtin actions in `builtins.ts`, with lease tests for AC3 against an in-memory SQLite `ResourceLeaseDao`.
3. Thin `rsi-loop.yaml` (R4), then `spur workflow validate`.
4. The example scheduler entry and the `pipeline-budgets.json` entry (R7), then `build:bundle` and `composition-baseline.test.ts`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
