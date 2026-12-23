---
kind: design
title: "RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0-3), and Canary Rollback (feature I623)"
created_at: 2026-11-28
updated_at: 2026-11-30
related: [I6, I62, I621, I622, I623, I624]
tags: [system, rsi, worktree, canary, rollback, workflow, I623]
---

# RSI Phase 3: Worktree Ratchet, Tiered Autonomy (Tier 0–3), and Canary Rollback (feature I623)

**Area:** a 4-tier blast-radius autonomy policy (`packages/app`), a worktree-lane ratchet (mutate → replay → Pareto eval), Canary Watch settlement with automatic snapshot rollback, and a scheduled `config/workflows/rsi-loop.yaml`.
**Program:** Parent feature **I62** (under **I6**). It consumes **I621** (split `workflow eval` and the Pareto comparator) and **I622** (`evolution_proposals` / `evolution_trials` / SIM), and feeds **I624** (Cross-Project Compounding & GEPA Skill Tuning).
**Surface constraint:** No new CLI nouns and no new public verbs (ADR-130, A35). Loop steps are builtin workflow actions registered in `packages/app/src/workflow/builtins.ts`.
**Tasks:** 1493 (§1), 1494 (§2), 1495 (§3), 1496 (§4). The tasks own detail; this document owns the shape.

> **Historical.** I626 retired the mutation cycle: `rsi-loop.yaml` and the autonomy-policy and ratchet
> modules are deleted. Canary watch, cohort and snapshot remain in `packages/app/src/evolution/`.

---

## 1. Tier 0–3 Autonomy & Blast-Radius Policy (`packages/app/src/evolution/autonomy-policy.ts`, task 1493)

`classifyAutonomyTier({ repoRoot, targetPath, targetSurface })` is a deterministic classifier. It runs **before** a lane is created and again **before** any promotion write. The tier stored on a proposal is advisory, because the ingest payload is model-authored; the classifier result is authoritative.

| Tier | Path / Surface Globs | Allowed Action |
| --- | --- | --- |
| **Tier 3 (Hard-Blocked)** | `config/rules/boundary/**`, `**/security/**` (a forward guard; no such directory exists today), `packages/app/src/workflow/tripwire.ts`, `packages/config/**`, `.github/workflows/**`, `docs/99_PROJECT_CONSTITUTION.md`, `.env*` | Refused before any lane exists; the trial records `rejected` with `tier-3-protected`. |
| **Tier 0 (Mechanical)** | `config/pipeline-budgets.json`, `config/workflow-candidates.json`, `.spur/context/anatomy.md` | Classified only. v1 does not execute Tier 0, because no proposal carries a deterministic handler payload. |
| **Tier 1 (Local `.spur/` Overrides)** | `.spur/rules/**`, `.spur/workflows/**`, `.spur/decisions/**`, `.spur/context/{learnings,pitfalls}.md` | Auto-promote on Pareto PASS, with a snapshot and a Canary Watch (`N=5` runs or `48h`). |
| **Tier 2 (Shared Harness & Code)** | `config/workflows/**`, `config/rules/**` (non-Tier-3), `config/decisions/**`, `plugins/sp/**`, `packages/app/**` | Never merged automatically. By default the lane is retained and a Spur task is created with the eval receipt; a push plus PR happens only when `evolution.rsi.tier2Pr: true`. |

Path resolution rules:

- Tier 3 globs are evaluated first.
- An unmatched path is Tier 3 (`unclassified`), and a path escaping the repo root is Tier 3 (`outside-repo`).
- **Symlinks:** `.spur/rules` links to `../config/rules` and `.spur/plugins` to `../config/plugins` in this repo. The classifier therefore classifies both the lexical path and its `realpath` (using the nearest existing ancestor for a new file) and takes the **higher** tier. Without this, `.spur/rules/boundary/**` would read as Tier 1.

The caps live under `evolution.rsi` in `spurConfigSchema` (`packages/config/src/index.ts`): `maxTrialsPerCycle`, `maxCostUsdPerCycle`, `maxWallClockMsPerCycle`, `cooldownHours`, `canaryWindowRuns`, `canaryWindowHours`, `tier2Pr` and `crossProject` (I624).

---

## 2. Worktree-Lane Ratchet Runner (`packages/app/src/evolution/ratchet-runner.ts`, task 1494)

It reuses `WorktreeLaneService`. Lanes are **branches** `sp/run-<wbs>-<attempt>` outside the repo, opened with `wbs = rsi-<proposalId>`; they are not detached worktrees. `runRatchetTrial`:

1. **Pre-check:** recompute the tier (Tier 0 or 3 exits without a lane), then check SIM `lookupMemory` (cooldown, repeated negative trial).
2. **Isolate:** open a lane. Copy gitignored Tier 1 targets (e.g. `.spur/context/learnings.md`) into it, and record their sha256 values.
3. **Mutate:** proposals carry no patch, so `spur agent run --agent coder --cwd <lane>` works from the hypothesis. A `skill` target dispatches to the I624 GEPA optimizer instead. A diff touching anything besides `targetPath` is rejected (`scope-violation`).
4. **Commit** the candidate in the lane. `pipeline-eval` worktrees start at HEAD, so eval cannot see uncommitted work.
5. **Replay gate (no LLM tokens):** `spur workflow validate`, `spur rule validate` and targeted tests.
6. **Pareto gate:** `spur workflow eval --split tuning`, then `--split holdout` only if tuning passes. Both are compared against HEAD-baseline reports with the I621 comparator. `promote-evaluate` is not used here: it judges live cohorts, which an unmerged candidate cannot have.
7. **Dispatch:**
   - **Tier 1:** refuse if the live target changed since trial start. Otherwise snapshot it to `.spur/evolution/snapshots/<trialId>/`, write `watch.json`, and write the target atomically. Record the trial as `promoted` with `proposalStatus: 'evaluating'` so the proposal remains active until Canary settlement.
   - **Tier 2:** retain the lane and create a Spur task, or open a PR on opt-in.

Production composition lives in `packages/app/src/evolution/production-deps.ts`. It maps queued rows in `created_at` order, filters tiers, and supplies the real `WorktreeLaneService`, `EvolutionService`, replay/eval and delivery adapters to `runRatchetTrial`. `WorkflowEngineFactory` injects this bundle into the four builtins, so an enabled loop cannot silently finish as `evolution-not-configured`. Tier-2 review tasks are unscoped (portable across projects); outward PR publication still requires `tier2Pr: true`.

Every non-promote exit records a trial with a root cause and cooldown, and disposes the lane in `finally`. Receipts go to `.spur/evolution/receipts/<trialId>.json`; `/.spur/evolution` is gitignored. An unreported agent cost counts as `maxCost / maxTrials`.

**Measured cost is evidence, never a discount (1505 R5).** Every receipt carries `measuredCost`
(`basis: 'measured' | 'partial' | 'unavailable'`, `evalUsd`, `mutateUsd`) beside the charge.
`basis` is `measured` only when the eval and mutate legs both reported a priced value, `partial`
when exactly one did, and `unavailable` when neither did — an unpriced fixture or an unreported
agent cost stays `null`, never zero. The charge (`costUsd`) keeps the 1494 R7 rule and is taken from
the measured total **only** when `basis === 'measured'`; every other basis charges the fallback, so
a partial measurement can never undercount the cap.

**An eval split that failed everywhere is not a score (1505).** `toRatchetEvalReport` returns no
report when every fixture of the split errored, so a broken ladder is a failed trial instead of a
100%-failure candidate that reads like a regression. The HEAD baseline is measured once per cycle
and reused by that cycle's trials, not re-measured per trial.

**Lane commits are conventional and hook-free (1505).** The lane commit message is prefixed
`chore(rsi): <proposalId> attempt <n>`, and the ephemeral lane commits with
`git -c core.hooksPath=/dev/null`: the lane lives outside the main checkout, where repo-scoped hook
tools (for example a proto-managed `cog`) are untrusted. Hooks stay at the PR/merge boundary.

---

## 3. Canary Watch & Automatic Snapshot Rollback (`packages/app/src/evolution/canary-watch.ts`, task 1495)

- Snapshot capture and the watch record are written at Tier 1 promotion (§2). Canary Watch owns settlement only.
- **Settlement is pulled, not pushed.** Spur has no `history.refresh` or `workflow.completed` event: `history.refresh` is a queue job. `settleCanaries(now)` is idempotent and is called from the rsi-loop `canary-settle` step and, best-effort, at the end of the serve `history.refresh` job handler.
- The **cohort** is terminal non-dry runs started after `promotedAt`, narrowed to the exact run IDs used for verified-outcome. `verifiedRate` comes from verified-outcome. The tripwire rate is the share of runs with at least one `workflow.tripwire.fired` record in the run log. An optional exclusive `untilIso` reconstructs the equal-duration pre-promotion baseline when a legacy watch carries only Pareto keys instead of `verifiedRate` / `tripwireRate`.
- **Regression** is `verifiedRate < baseline`, or a tripwire rate of `≥ 2×` baseline (`≥ 2` fired runs when the baseline is 0). A null rate is never a regression. On regression: restore the snapshot (or unlink a newly created file), record a `reverted` trial with a cooldown, and emit `evolution.rollback`.
- **Healthy completion** happens after `windowRuns` runs, or at expiry. Expiry with zero runs settles `promoted` with `inconclusive: true`. Until this point the proposal stays `evaluating`; healthy settlement moves it to `promoted`, archives the watch and emits `evolution.promoted`.
- `SystemEventSource` gains `'evolution'`, with catalog entries in `packages/app/src/services/event-names.ts`. There is no `canary-check` verb; watch state is read through `spur workflow proposals` and `watch.json`.

---

## 4. Closed-Loop Scheduled Workflow (`config/workflows/rsi-loop.yaml`, task 1496)

- **Thin YAML:** `start` (`evolution.lease`) → `canary-settle` → `cross-project-ingest` (I624; off by default) → `cycle` (`evolution.cycle` → `RsiLoopService.runCycle`) → `summary` → `done`. `evolution.release` runs on every terminal path. The cap and cooldown loop lives in code, which keeps ADR-115 counts flat and makes it unit-testable. `job.await` is not used, because the cycle runs in-process, bounded by the wall cap.
- **Single-flight** uses an ADR-156 `ResourceLeaseDao` lease (`resource: 'rsi-loop'`, `max: 1`, TTL = wall cap + 5 min), since a manual run and serve are separate processes. A refused acquire sets `__evolutionLease=already-running` and follows the guarded `start → done` edge without starting a trial or cycle record; the terminal state records that token after release. There is no early `terminal: true` shortcut.
- **Production composition:** `WorkflowEngineFactory` supplies the lazy `production-deps.ts` bundle to every builtin. Empty queues still exercise the real lease and `RsiLoopService` instead of reporting a configuration skip.
- **Cycle record names what the autonomy table held back (1505 R4):** `RsiCycleSummary` carries
  `excludedTier3` — the queued proposal ids the Tier policy refused — so a Tier-3 proposal dropped
  from a cycle is visible instead of silent. One queue snapshot per cycle both selects the
  candidates and names the exclusions, so the two can never disagree.
- **Caps** (`evolution.rsi`): `maxTrialsPerCycle: 3`, `maxCostUsdPerCycle: 2.0`, `maxWallClockMsPerCycle: 1200000`, `cooldownHours: 72`. They are checked before each trial using the last trial's cost and wall clock as the projection.
- **Schedule:** an opt-in, commented-out `bootstrap.scheduler.jobs` entry in `config/config.example.yaml`: cron `30 5 * * *`, `timeoutMs: 1800000` (the scheduler default is 10 min). `config/pipeline-budgets.json` gains `budgets.rsi-loop` with `wallClockMs: null` until measured.
