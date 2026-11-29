---
schema_version: 1
name: Canary Watch settlement, automatic snapshot rollback, and evolution.rollback EventBus wiring
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.320Z
updated_at: "2026-11-29T07:10:40.831Z"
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

### Requirements

- [ ] R1. Implement `CanaryWatchService` in `packages/app/src/evolution/canary-watch.ts` persisting active watch windows (`proposalId`, `trialId`, `targetPath`, `snapshotPath`, `baselineMetrics`, `windowRuns`, `windowExpiresAt`) and settling them on `history.refresh` / `workflow.completed`.
- [ ] R2. On live regression (`verifiedRate < baseline.verifiedRate` or tripwire fire rate >= 2x baseline), atomically restore the pre-mutation snapshot to `.spur/`, record a `reverted` trial + 72-hour cooldown in `evolution_trials`, and emit `evolution.rollback` on `EventBus` (registered in `packages/app/src/services/event-names.ts`).
- [ ] R3. On healthy window completion (`runs >= windowRuns` or `now >= windowExpiresAt` with 0 regressions), retire the snapshot, mark the proposal `promoted`, emit `evolution.promoted`, and expose `spur workflow canary-check --json` under existing `spur workflow`.

### Acceptance Criteria

- [ ] AC1 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
- [ ] AC2 — Canary Watch automatically rolls back regressed Tier 1 overrides and emits evolution.rollback
- [ ] AC3 — Healthy Canary Watch window locks the promoted baseline without rollback
- [ ] AC4 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Hook Canary Watch settlement into the existing `history.refresh` / `EventBus` pipeline rather than spawning a separate polling timer, and store snapshots under `.spur/evolution/snapshots/<trialId>/`.
- **Rejected alternative:** Relying on `git revert` for `.spur/` rollback — rejected because `.spur/` project overrides may be gitignored in downstream repos.
- **Invariants:** Snapshot restore handles both modified files (restore original bytes) and newly created files (`absent` sentinel -> unlink); rollback is idempotent.

### Plan

1. Register `evolution.rollback` and `evolution.promoted` event names and payload schemas in `packages/app/src/services/event-names.ts`.
2. Implement `packages/app/src/evolution/canary-watch.ts` (snapshot capture, rolling cohort comparison, atomic restore, healthy lock).
3. Wire settlement trigger into `packages/app/src/services/history-refresh-service.ts` and expose `spur workflow canary-check --json` in `apps/cli/src/commands/workflow/`.
4. Add unit tests covering regression rollback (existing file + absent sentinel), `evolution.rollback` event emission, SIM cooldown recording, and healthy baseline lock.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
