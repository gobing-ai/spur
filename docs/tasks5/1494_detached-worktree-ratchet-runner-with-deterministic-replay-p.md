---
schema_version: 1
name: Detached worktree ratchet runner with deterministic replay, Pareto eval, and Tier 1-2 dispatch
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.320Z
updated_at: "2026-11-29T07:10:40.094Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - worktree
  - ratchet
  - I623
estimate_hours: 6

dependencies: ["1493"]
---

## 1494. Detached worktree ratchet runner with deterministic replay, Pareto eval, and Tier 1-2 dispatch

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §2. Depends on the Tier 0-3 autonomy policy task. Executes candidate mutations in detached git worktrees, gates them through deterministic replay and I621 Pareto evaluation, discards failures cleanly, and dispatches winners to Tier 1 snapshot promotion or Tier 2 PR/task creation. Covers feature scenarios R2, R3, and R5.

### Requirements

- [ ] R1. Implement `runRatchetTrial(proposal)` in `packages/app/src/evolution/ratchet-runner.ts` reusing `worktree-lane-service.ts` to isolate every candidate mutation in a detached worktree without mutating the live working tree.
- [ ] R2. Run fast zero-token deterministic replay (`spur workflow validate`, `spur rule validate`, targeted tests) before invoking `spur workflow eval --split tuning|holdout` and `spur workflow promote-evaluate`; on any failure, discard the worktree and record a `rejected` trial with `negativeRootCause` and 72-hour cooldown via `EvolutionService` (`I622`).
- [ ] R3. Implement `packages/app/src/evolution/tier-promotion.ts` so Pareto-winning Tier 1 candidates snapshot `.spur/` and apply the override, while Tier 2 winners leave main untouched and open a Git PR or Spur task carrying the attached Pareto eval receipt.

### Acceptance Criteria

- [ ] AC1 — Detached worktree ratchet mutates, replays, and Pareto-evaluates candidates in isolation
- [ ] AC2 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
- [ ] AC3 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Reuse `worktree-lane-service.ts` for worktree lifecycle and `I621` `evalPipeline` / `promoteEvaluate` for Pareto scoring rather than inventing a parallel sandbox or evaluator.
- **Rejected alternative:** Applying candidate edits directly in the active repo and running `git checkout` on failure — rejected because it risks clobbering concurrent operator edits.
- **Invariants:** Worktree cleanup runs in a `finally` block on every exit path; Tier 3 proposals are refused before worktree creation; Tier 2 never writes to `main` directly.

### Plan

1. Implement `packages/app/src/evolution/ratchet-runner.ts` orchestrating SIM pre-check, Tier check, detached worktree creation, mutation apply, deterministic replay, and Pareto eval.
2. Implement `packages/app/src/evolution/tier-promotion.ts` handling Tier 0 mechanical apply, Tier 1 snapshot + override write, and Tier 2 PR/task creation with eval receipt.
3. Add unit and integration tests under `packages/app/tests/evolution/` covering worktree isolation, replay fail-fast, Pareto rejection + SIM negative trial logging, Tier 1 snapshot promotion, and Tier 2 PR/task emission.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
