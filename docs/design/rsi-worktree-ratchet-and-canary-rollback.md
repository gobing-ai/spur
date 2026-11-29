---
kind: design
title: "RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0-3), and Canary Rollback (feature I623)"
created_at: 2026-11-28
updated_at: 2026-11-28
related: [I6, I62, I621, I622, I623, I624]
tags: [system, rsi, worktree, canary, rollback, workflow, I623]
---

# RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0–3), and Canary Rollback (feature I623)

**Area:** 4-tier blast-radius autonomy policy (`packages/app`), detached worktree mutate→replay→Pareto-eval ratchet, Canary Watch + automatic snapshot rollback + `evolution.rollback` EventBus event, and scheduled `config/workflows/rsi-loop.yaml`.
**Program:** Parent feature **I62** (under **I6**), consuming **I621** (Golden/Holdout `workflow eval` + Pareto `promote-evaluate`) and **I622** (`evolution_proposals` / `evolution_trials` / SIM), and feeding **I624** (Cross-Project Compounding & GEPA Skill Tuning).
**Surface constraint:** Zero new top-level CLI nouns (ADR-130, A35). Uses existing `spur workflow`, `spur self`, `spur task`, `EventBus`, and `bootstrap.scheduler.jobs`.

---

## 1. Tier 0–3 Autonomy & Blast-Radius Policy (`packages/app/src/evolution/autonomy-policy.ts`)

Deterministic path-and-surface classifier evaluated **before** any mutation worktree is created and again **before** any promotion write:

| Tier | Path / Surface Globs | Allowed Action |
| --- | --- | --- |
| **Tier 3 (Hard-Blocked)** | `config/rules/boundary/**`, `**/security/**`, `packages/app/src/workflow/tripwire.ts`, `packages/config/**`, `.github/workflows/**`, `docs/99_PROJECT_CONSTITUTION.md`, `.env*` | **Refused immediately**; proposal marked `rejected` with `negative_root_cause: 'tier-3-protected'`. Never mutated. |
| **Tier 0 (Mechanical)** | `config/pipeline-budgets.json` (measured baseline refresh), `config/workflow-candidates.json` (verdict resolution), `decision.outcome` backfills, `.spur/context/anatomy.md` | Deterministic non-LLM apply + test/schema check. |
| **Tier 1 (Local `.spur/` Overrides)** | `.spur/rules/**`, `.spur/workflows/**`, `.spur/decisions/**`, `.spur/context/{learnings,pitfalls}.md` | Auto-promote on Pareto PASS + open Canary Watch window (`N=5` runs or `48h`). |
| **Tier 2 (Shared Harness & Code)** | `config/workflows/**`, `config/rules/**` (non-Tier-3), `config/decisions/**`, `plugins/sp/**`, `packages/app/**` | Never auto-merged; open Git PR (via `gh pr create` when remote available) or Spur task with attached Pareto eval receipt for 1-click operator merge. |

Tier-3 rules are evaluated **first** (deny-overrides-allow) so no glob overlap can downgrade a protected path.

---

## 2. Detached Worktree Ratchet Runner (`packages/app/src/evolution/ratchet-runner.ts`)

Reuses `worktree-lane-service.ts` and `spur workflow eval` / `spur workflow promote-evaluate`:
1. **Pre-check:** Verify SIM lookup (`I622`) shows `cooldownActive === false` and no identical negative trial, and autonomy policy != Tier 3.
2. **Isolate:** Create a detached git worktree off `HEAD`. Never touch the operator's working tree.
3. **Mutate:** Apply the candidate patch (Tier 0 deterministic transform, or bounded single-step composer/proposer pass for Tier 1/2).
4. **Fast Deterministic Replay Gate (zero LLM tokens):**
   - `spur workflow validate` (ADR-115, 0 errors) / `spur rule validate` / relevant unit & truth-table tests.
   - Any failure aborts early, discards worktree, and logs a `rejected` trial in `evolution_trials` with `negative_root_cause`.
5. **Pareto Eval Gate (`I621`):**
   - Run `spur workflow eval --split tuning` then `--split holdout` and `spur workflow promote-evaluate --eval-report ... --json`.
   - If verdict != `promote`: discard worktree, record `rejected` trial + 72h cooldown in SIM.
   - If verdict == `promote`: dispatch to Tier 1 (snapshot + auto-promote + Canary Watch) or Tier 2 (branch push / PR or Spur task with eval receipt), then clean up worktree.

---

## 3. Canary Watch & Automatic Snapshot Rollback (`packages/app/src/evolution/canary-watch.ts`)

- **Snapshot on Tier-1 Promote:** Before overwriting a `.spur/` file, copy the prior bytes (or a `absent` sentinel if newly created) to `.spur/evolution/snapshots/<trialId>/` and persist a `canary` watch record (linked to `proposalId`, `trialId`, `targetPath`, `baselineMetrics`, `windowRuns: 5`, `windowExpiresAt: +48h`).
- **Event-Driven Settlement:** Hooked into `history.refresh` / `workflow.completed` on `EventBus` (zero polling daemon overhead):
  - Computes rolling live metrics for runs executed after `promotedAt`.
  - **Regression trigger:** `verifiedRate < baseline.verifiedRate`, OR `tripwire` fire rate `>= 2x baseline` (or `>= 2` trips when baseline is `0`).
  - **On Regression:** Atomically restore the pre-mutation snapshot to `.spur/` (or delete newly added file), mark `evolution_trials` outcome `'reverted'` with failing run IDs as `negative_root_cause`, set `cooldown_until = now + 72h`, and emit `evolution.rollback` on `EventBus` (registered in `packages/app/src/services/event-names.ts` so it renders in Spur Board System Events).
  - **On Healthy Completion (`runs >= windowRuns` or `now >= windowExpiresAt` with 0 regressions):** Retire snapshot, lock new baseline, mark proposal `'promoted'`, and emit `evolution.promoted`.

---

## 4. Closed-Loop Scheduled Workflow (`config/workflows/rsi-loop.yaml`)

- **Schedule:** Registered as an opt-in `bootstrap.scheduler.jobs` entry in `config/config.example.yaml` (default nightly at `05:30`, 30 min after `history-anatomy`) executed by `spur self serve`'s `JobWorkerService` with single-flight exclusive key `RSI_LOOP_EXCLUSIVE_KEY` and `job.await` (`wait: daemon`, ADR-155) for long eval runs.
- **Hard Cycle Budgets (configurable under `evolution.rsi` in `.spur/config.yaml`):**
  - `maxTrialsPerCycle: 3`
  - `maxCostUsdPerCycle: 2.0`
  - `maxWallClockMsPerCycle: 1200000` (20 min)
  - `cooldownHours: 72`
- **State Graph (ADR-115 compliant):** `start` (single-flight + budget init) → `canary-settle` (settle any active Canary Watches first) → `select-proposal` (pop highest-priority eligible `queued` proposal passing SIM + Tier check; stop cleanly if none or cap reached) → `ratchet-trial` (worktree mutate → replay → Pareto eval → Tier 1/2 dispatch) → loop to `select-proposal` while under caps → `summary` → `done`.
- **CLI Surface:** Exposed via existing `spur workflow run rsi-loop.yaml` and `spur workflow proposals|memory|trial-record` (`I622`), plus optional `spur workflow canary-check --json` under `spur workflow` (zero new top-level CLI nouns).
