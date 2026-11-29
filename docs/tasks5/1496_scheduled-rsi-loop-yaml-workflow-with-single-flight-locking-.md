---
schema_version: 1
name: Scheduled rsi-loop.yaml workflow with single-flight locking and nightly budget caps
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.321Z
updated_at: "2026-11-29T07:10:41.726Z"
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

### Requirements

- [ ] R1. Author `config/workflows/rsi-loop.yaml` (ADR-115 compliant) implementing `start` (single-flight lock + budget init) -> `canary-settle` -> `select-proposal` (cap check + SIM/Tier filter) -> `ratchet-trial` (loop while under caps) -> `summary` -> `done` using `job.await` (`wait: daemon`) for async eval runs.
- [ ] R2. Enforce default nightly caps (`maxTrials: 3`, `maxCostUsd: 2.0`, `maxWallClockMs: 1200000`, `cooldownHours: 72`) so reaching any cap terminates cleanly without starting another trial and leaves remaining proposals queued.
- [ ] R3. Register the opt-in nightly schedule (`05:30` daily) in `config/config.example.yaml`, add a `rsi-loop` entry to `config/pipeline-budgets.json`, rebuild bundled configs via `build:bundle`, and verify `spur workflow validate config/workflows/rsi-loop.yaml --json` passes with 0 errors.

### Acceptance Criteria

- [ ] AC1 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns
- [ ] AC2 — Nightly RSI loop stops cleanly when trial, cost, or wall-clock cap is reached

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Express the RSI outer loop as a standard declarative state-machine workflow in `config/workflows/rsi-loop.yaml` scheduled by existing `bootstrap.scheduler.jobs` + `JobWorkerService`, rather than adding a bespoke daemon loop.
- **Rejected alternative:** Hard-coding a background `setInterval` loop in `apps/server` — rejected because workflow traces, pause/resume, ADR-115 validation, and Board observability come for free in `ts-dual-workflow-engine`.
- **Invariants:** Single-flight exclusive key `RSI_LOOP_EXCLUSIVE_KEY` prevents overlapping nightly runs; workflow has zero new top-level CLI nouns and passes `spur workflow validate`.

### Plan

1. Author `config/workflows/rsi-loop.yaml` with single-flight guard, `canary-settle`, `select-proposal`, `ratchet-trial`, budget-cap exit edges, and `summary`.
2. Add opt-in `rsi-nightly` scheduler entry in `config/config.example.yaml` and coverage entry in `config/pipeline-budgets.json`.
3. Rebuild bundled configs with `bun run --filter @gobing-ai/spur build:bundle` and verify `spur workflow validate config/workflows/rsi-loop.yaml --json`.
4. Add workflow definition and budget-cap termination tests under `packages/app/tests/workflow/` proving clean stop on trial/USD/wall-clock cap exhaustion.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
