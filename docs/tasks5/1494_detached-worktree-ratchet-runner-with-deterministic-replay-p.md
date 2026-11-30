---
schema_version: 1
name: Detached worktree ratchet runner with deterministic replay, Pareto eval, and Tier 1-2 dispatch
status: done
template: feature-impl
created_at: 2026-11-29T07:09:39.320Z
updated_at: "2026-11-30T19:47:17.059Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - worktree
  - ratchet
  - I623
estimate_hours: 6

dependencies: ["1493"]
done_forced: "false"
done_reason: unforced close
---

## 1494. Detached worktree ratchet runner with deterministic replay, Pareto eval, and Tier 1-2 dispatch

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §2. Depends on the Tier 0-3 autonomy policy task. Executes candidate mutations in detached git worktrees, gates them through deterministic replay and I621 Pareto evaluation, discards failures cleanly, and dispatches winners to Tier 1 snapshot promotion or Tier 2 PR/task creation. Covers feature scenarios R2, R3, and R5.

**Refine corrections (2026-11-28)**

- "Detached git worktree" via `worktree-lane-service.ts` → `WorktreeLaneService.open(wbs, attempt)` creates a **branch** `sp/run-<wbs>-<attempt>` under `../<repo>.spur-lanes` and emits `fleet.lane.*` events (`worktree-lane-service.ts:16–35,115–160`). It is not detached. `reconcile` prunes a lane that has no attempt row and no commits past HEAD (`:190–197`) → reuse it with `wbs = rsi-<proposalId>` and `attempt = prior trial count + 1`, and **commit** the candidate in the lane so a retained Tier 2 lane survives reconcile. A branch is needed for Tier 2 anyway.
- "Pareto gate via `spur workflow promote-evaluate`" → that verb grades a `workflow-candidates.json` record on the **live** run cohort after a cutover (1487 R6, `promotion-evaluation.ts:176`). A candidate that exists only in a lane has no live runs, so `candidate.runs > 0` can never pass → the pre-promotion gate compares `spur workflow eval --split tuning|holdout --json` reports (1486) run in the lane against the same reports from a HEAD baseline. It uses the pure Pareto comparator that 1487 extracts, without the verb. Live-cohort judgment is the Canary Watch (1495).
- Proposals carry no patch → the I622 row has only `hypothesis`, `target_path` and `expected_delta_json` (`rsi-proposal-queue-and-sim.md` §1.1) → for Tier 1/2, the mutate step is `spur agent run --agent coder --cwd <lane> --json` with a prompt built from hypothesis and target. Afterwards, `git -C <lane> status --porcelain` must touch only `targetPath`; any other path rejects the trial (`scope-violation`).
- Gitignored Tier 1 targets → `.spur/context/{learnings,pitfalls}.md` are ignored (`.gitignore:152`), so a HEAD lane lacks them → copy the live bytes into the lane before mutating, and record their sha256 for the live-change guard.
- "Tier 1 snapshot + override" also in 1495's plan (overlap) → 1495 depends on this task, yet this task's Tier 1 promotion needs the snapshot and watch record → snapshot capture/restore primitives and opening the watch record move **here** (`packages/app/src/evolution/snapshot.ts`). 1495 owns settlement only.
- Snapshot location `.spur/evolution/` → not gitignored today (`git check-ignore` is silent) → add `/.spur/evolution` to `.gitignore`.
- "Tier 2 opens a Git PR" → a push plus `gh pr create` is an outward publish, which AGENTS.md says needs explicit authorization → by default Tier 2 retains the lane and runs `spur task create` with the receipt path and lane branch. A PR is opened only when `evolution.rsi.tier2Pr: true` (1493 R5), which is the operator's durable opt-in.
- Tier 0 apply → there is no deterministic handler for `pipeline-budgets.json` or `anatomy.md`. `workflow-candidates.json` has `promote-resolve`, but a proposal has no candidate id/decision field → v1 runs Tier 1/2 only, matching feature R2 ("a queued Tier 1 or Tier 2 evolution proposal"). Tier 0 stays classified but unexecuted, and 1496's selection skips it.
- Dependencies → besides 1493, this task needs 1486 (`--split`), 1487 (Pareto comparator) and 1491 (`EvolutionService.lookupMemory`/`recordTrial`). The CLI has no dependency flag, so they are recorded here.
- AC3 (scheduled loop) and feature R5 → owned by 1496 → AC3 is not this task's (AC4–AC7 replace it).

### Requirements

- [x] R1. Implement `runRatchetTrial(proposal)` in `packages/app/src/evolution/ratchet-runner.ts` reusing `worktree-lane-service.ts` to isolate every candidate mutation in a detached worktree without mutating the live working tree.
- [x] R2. Run fast zero-token deterministic replay (`spur workflow validate`, `spur rule validate`, targeted tests) before invoking `spur workflow eval --split tuning|holdout` and `spur workflow promote-evaluate`; on any failure, discard the worktree and record a `rejected` trial with `negativeRootCause` and 72-hour cooldown via `EvolutionService` (`I622`).
- [x] R3. Implement `packages/app/src/evolution/tier-promotion.ts` so Pareto-winning Tier 1 candidates snapshot `.spur/` and apply the override, while Tier 2 winners leave main untouched and open a Git PR or Spur task carrying the attached Pareto eval receipt.

- [x] R4. (Refine 2026-11-28, refines R1–R2) `runRatchetTrial({ proposal, caps, now })` → `{ outcome: 'promoted'|'pr-opened'|'rejected'|'error', rootCause?, costUsd, wallClockMs, laneBranch?, receiptPath }`. Order:
  1. Recompute the tier (1493). Tier 0 or 3 → return without a lane (Tier 3 records `rejected`/`tier-3-protected`).
  2. Check `lookupMemory` for this key and target.
  3. Open the lane. Copy in any gitignored target.
  4. Agent mutate, then the scope check.
  5. Replay: `spur workflow validate` / `spur rule validate` for the affected surface, plus targeted tests.
  6. Tuning eval; holdout eval only if tuning passes.
  7. Pareto compare against the HEAD baseline reports.
  8. Dispatch.

  Every non-promote exit records a trial via `recordTrial` with root cause and `cooldownHours`, and disposes the lane in `finally` unless it is retained for Tier 2.
- [x] R5. (Refine 2026-11-28, refines R3; moved here from 1495) Tier 1 promotion:
  - Refuse with `error`/`live-target-changed` if the live target is dirty in `git status` or its sha256 differs from the trial-start copy.
  - Snapshot the prior bytes, or an `absent` sentinel, to `.spur/evolution/snapshots/<trialId>/`, plus `watch.json` (`proposalId`, `trialId`, `targetPath`, `baselineMetrics`, `windowRuns`, `windowExpiresAt`, `promotedAt`).
  - Write the lane's bytes to the live target atomically (temp file + rename).
  - Record trial outcome `promoted` while the proposal status stays `evaluating` until 1495 settles it.

  `snapshot.ts` exports `capture`, `restore` (idempotent; the sentinel means unlink) and `listWatches`.
- [x] R6. (Refine 2026-11-28) Tier 2: commit in the lane and retain it. Create a Spur task through `spur task create` whose body carries the finding key, receipt path and lane branch. Record trial `pr-opened`. Only when `evolution.rsi.tier2Pr` is true, push the branch and run `gh pr create`; a failure there falls back to the task and still records the trial.
- [x] R7. (Refine 2026-11-28) The receipt `.spur/evolution/receipts/<trialId>.json` holds both eval reports, the comparator breakdown, the cost and the lane branch. A cost that is not reported counts as `maxCostUsdPerCycle / maxTrialsPerCycle`, so an unknown cost cannot dodge the cap.

- [x] R8. (Refine 2026-11-29, amends R4's order) Commit the candidate in the lane right after the scope check, **before** replay and eval, for every tier. `pipeline-eval` creates its worktree at HEAD (`packages/app/src/workflow/pipeline-eval.ts:244`), so an uncommitted lane edit would be invisible to the eval. The Tier 2 commit in R6 is then this same commit.
- [x] R9. (Refine 2026-11-29, cross-task from I624 1498) For `targetSurface === 'skill'`, step 4 (agent mutate) is replaced by I624's `optimizeSkill` (task 1498), which returns a committed winner or a list of rejects. Until 1498 lands, skill-target proposals are rejected with `skill-eval-unsupported`.

### Acceptance Criteria

- [x] AC1 — Detached worktree ratchet mutates, replays, and Pareto-evaluates candidates in isolation
- [x] AC2 — Tier 1 Pareto winners auto-promote to .spur/ with snapshot and Canary Watch while Tier 2 opens a PR or task
- [x] AC3 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

- [x] AC4 — (Refine 2026-11-28, scopes AC1) A trial whose agent edits a file other than `targetPath`, or fails replay, records `rejected` with that root cause and disposes the lane. `git status` of the live tree is unchanged
- [x] AC5 — (Refine 2026-11-28, scopes AC2 to dispatch) A Tier 1 winner writes the live target, leaves a snapshot and `watch.json`, and `restore` brings back the original bytes (or unlinks a new file). A dirty live target refuses with `live-target-changed`
- [x] AC6 — (Refine 2026-11-28) A Tier 2 winner leaves the live tree untouched, retains a lane branch with one commit, and creates a task carrying the receipt path. No push happens unless `tier2Pr` is true
- [x] AC7 — (Refine 2026-11-28) A Tier 3 or symlink-escaped target is refused before any lane is created

- [x] AC8 — (Refine 2026-11-29) The eval runner receives a lane whose HEAD contains the candidate commit, and a skill-target proposal without the 1498 optimizer records `skill-eval-unsupported`

Readiness recheck (2026-11-30): scheduled-loop criteria are delivered by task 1496 and reverified by `packages/app/tests/evolution/rsi-loop-service.test.ts` and `packages/app/tests/workflow/actions/evolution.test.ts` in the 213-test, zero-failure RSI readiness pass.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:54:19.303Z

- **Pre-promotion gate (closed 2026-11-28):** eval-report Pareto, not the `promote-evaluate` verb. Why: the verb needs live runs that a lane candidate cannot have.
- **Lane mechanism (closed 2026-11-28):** `WorktreeLaneService` with `wbs = rsi-<proposalId>`. Why: reuse; reconcile only prunes commit-less lanes.
- **Tier 2 delivery (closed 2026-11-28):** a Spur task by default, a PR only with `tier2Pr: true`. Why: a push or PR is an outward publish and needs durable operator opt-in.
- **Tier 0 (deferred 2026-11-28):** classified but not executed until a proposal carries a deterministic handler payload. Why: no handler input exists in the I622 schema.
- **Snapshot ownership (closed 2026-11-28):** here, not 1495. Why: Tier 1 promotion needs it, and 1495 depends on this task.

### Design

- **Approach:** Reuse `worktree-lane-service.ts` for worktree lifecycle and `I621` `evalPipeline` / `promoteEvaluate` for Pareto scoring rather than inventing a parallel sandbox or evaluator.
- **Rejected alternative:** Applying candidate edits directly in the active repo and running `git checkout` on failure — rejected because it risks clobbering concurrent operator edits.
- **Invariants:** Worktree cleanup runs in a `finally` block on every exit path; Tier 3 proposals are refused before worktree creation; Tier 2 never writes to `main` directly.

- **Refine amendment (2026-11-28) — gate split:** before promotion the gate is eval reports in the lane, since no live data exists for an unmerged candidate. After promotion it is the live cohort (1495). The same Pareto comparator from 1487 judges both, so there is one definition of "better".
- **Refine amendment (2026-11-28) — cost risk:** one eval pass runs agents over 8–12 fixtures per split, so a single trial can exceed the default $2 cycle cap. Tuning runs first, and holdout only when tuning passes. 1496 checks the cap before each trial using the last measured trial cost. `ponytail:` per-trial cost projection is the last observed cost; model per-fixture cost if caps misfire.
- **Test seams:** the agent runner, eval runner and `gh` runner are injected functions. Tests use a temp git repo with a real `WorktreeLaneService` and stub agents that write fixed bytes.

### Plan

1. Implement `packages/app/src/evolution/ratchet-runner.ts` orchestrating SIM pre-check, Tier check, detached worktree creation, mutation apply, deterministic replay, and Pareto eval.
2. Implement `packages/app/src/evolution/tier-promotion.ts` handling Tier 0 mechanical apply, Tier 1 snapshot + override write, and Tier 2 PR/task creation with eval receipt.
3. Add unit and integration tests under `packages/app/tests/evolution/` covering worktree isolation, replay fail-fast, Pareto rejection + SIM negative trial logging, Tier 1 snapshot promotion, and Tier 2 PR/task emission.

**Refine amendments (2026-11-28):**
1. `ratchet-runner.ts` implements R4 with injected runners.
2. `snapshot.ts` (capture/restore/listWatches) and `tier-promotion.ts` (R5/R6) are added; `.gitignore` gains `/.spur/evolution`.
3. The receipt writer implements R7.
4. Tests under `packages/app/tests/evolution/` cover AC4–AC7 on a temp repo.

### Solution

**Approach.** One trial = one deterministic pipeline whose order is the contract: recompute tier → SIM pre-check → lane → mutate → scope → **commit** → replay → tuning eval → holdout eval → Pareto → dispatch, with the lane disposed in `finally` unless a Tier-2 delivery retained it. Every collaborator is injected, so the whole order is testable without git, a model or a network.

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/evolution/snapshot.ts:1` | New. `capture` (bytes + sha256, or an `absent` sentinel), `restore` (idempotent; unlinks an absent target), `readSnapshot`, `openWatch`/`listWatches`/`settleWatch`, `writeAtomic` (temp + rename), plus `readTargetBytes`/`liveSha256`/`writeJsonFile` so the other evolution modules need no `node:fs` of their own. |
| `packages/app/src/evolution/tier-promotion.ts:1` | New. `promoteTier1` — dirty guard, sha256 live-change guard, snapshot, atomic write, watch record, all refused as `live-target-changed` before any mutation. `promoteTier2` — task delivery citing the receipt and lane, PR only under `tier2Pr`, a failed publish keeps the task. |
| `packages/app/src/evolution/ratchet-runner.ts:1` | New. `runRatchetTrial(proposal, deps)` with the order above; `reject()` records the trial (root cause + `cooldownHours`) and writes the receipt on every non-promotion path; `fallbackCostUsd` charges an unreported cost one cycle's share. |
| `:129-140` | Tier gate: Tier 3 → `tier-3-protected`, Tier 0 → `tier-0-unhandled` (deferred by Q&A), `targetSurface: 'skill'` → `skill-eval-unsupported` until 1498 — none of these open a lane. |
| `:170-186` | Scope line: any changed path other than `targetPath` rejects as `scope-violation` **before** the commit; a zero-change mutation rejects as `no-change`. |
| `:188-193` | Commit before replay and eval (R8): `pipeline-eval` cuts its worktree at HEAD, so an uncommitted lane edit would be invisible to the evaluation it is supposed to justify. |
| `:205-231` | Pareto gate on both splits with 1487's comparator; any regression on either split, or no strict improvement, rejects as `pareto-not-better` with the breakdown in the receipt. |
| `packages/app/src/workflow/promotion-evaluation.ts:410-460` | `compareParetoMetrics(baseline, candidate, options)` extracted from the live evaluator: 1487's axes and tolerance applied to any metric pair, so the lane gate and the live gate share one definition of "better". |
| `packages/app/src/index.ts` | Re-exports the runner, tier dispatch, snapshot primitives and the comparator. |
| `.gitignore:223` | `/.spur/evolution` — snapshots, watches and receipts are per-tree runtime state. |
| `config/rules/strict/runtime-boundaries.yaml` | One `no-direct-fs-io` entry for `snapshot.ts` (byte-exact capture and temp+rename publish, which the seam does not expose); the other evolution modules read and write only through it. |
| `packages/app/tests/evolution/{snapshot,tier-promotion,ratchet-runner}.test.ts` | 32 new cases: snapshot round-trip and absent-sentinel restore, watch listing/settlement, Tier-1 guards (dirty target, moved bytes, new file), Tier-2 delivery with and without the opt-in, the full trial order, all pre-lane refusals, scope violation, replay failure, Pareto rejection, cost fallback and a throwing collaborator. |
| `packages/app/tests/workflow/promotion-evaluation.test.ts` | Two cases pinning `compareParetoMetrics` (strict win = better; regression dominates; a null axis is unmeasured, not better). |

**Rationale.** The live tree is never the workspace of a trial, and the evidence that justifies a promotion is a committed lane HEAD plus two eval reports compared with the same rules the live gate uses. Every refusal is a recorded trial with a root cause and a cooldown, so a repeated dead end costs nothing twice.

**Cost discipline (R7).** Tuning runs first and holdout only after it passes; a trial that reports no cost is charged `maxCostUsdPerCycle / maxTrialsPerCycle`, so an unknown cost can never dodge the cycle cap.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/ratchet-runner.ts:67-119` defines the injected lane boundary and `:148-218` opens/stages every candidate outside the live tree; only a Tier-1 winner reaches the guarded live promotion. |
| R2 | MET | `packages/app/src/evolution/ratchet-runner.ts:282-333` orders commit → replay → tuning comparison → conditional holdout; `:156-188` records rejection root cause and configured cooldown. The documented eval-report comparator replaces the unsuitable live-only `promote-evaluate` verb. |
| R3 | MET | `packages/app/src/evolution/tier-promotion.ts:60-91` snapshots and atomically promotes Tier 1 with a watch; `:128-169` delivers Tier 2 by task or opt-in PR without writing main. |
| R4 | MET | `packages/app/src/evolution/ratchet-runner.ts:148-419` implements tier/SIM/lane/mutate/scope/commit/replay/eval/dispatch order, records non-promotion outcomes with root cause for both `rejected` and `error`, and disposes in `finally` unless `retain` completed. |
| R5 | MET | `packages/app/src/evolution/ratchet-runner.ts:210-212` captures the live hash before lane/eval work and `:350-372` passes it plus `proposalStatus: 'evaluating'` to promotion/recording; `tier-promotion.ts:60-91` enforces dirty/hash guards before snapshot/watch/write; `snapshot.ts:82-173` supplies capture/restore/list/atomic primitives; `evolution-service.ts:309-346` honors the probation override. |
| R6 | MET | `packages/app/src/evolution/ratchet-runner.ts:394-412` retains only after successful lane retention and records delivery; `tier-promotion.ts:128-169` includes finding, receipt and lane in the task, gates PR on `tier2Pr`, and keeps the task on publish failure. |
| R7 | MET | `packages/app/src/evolution/ratchet-runner.ts:131-140` writes receipts and applies one-cycle-share fallback cost; `:335-347` includes both reports, comparisons, cost and lane branch. |
| R8 | MET | `packages/app/src/evolution/ratchet-runner.ts:291-294` commits before replay/eval; `packages/app/tests/evolution/ratchet-runner.test.ts:150-185` explicitly proves that order. |
| R9 | MET | `packages/app/src/evolution/ratchet-runner.ts:199-201` fails closed without an optimizer and `:220-279` dispatches an injected GEPA winner; `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:182-260` exercises the post-1498 winner path. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `(cd packages/app && bun test tests/evolution tests/services/evolution-service.test.ts tests/services/workflow-engine-factory.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/rsi-loop-definition.test.ts tests/workflow/promotion-evaluation.test.ts)` — 125 pass / 0 fail; `packages/app/tests/evolution/production-deps.test.ts:25-120` additionally runs a real temporary-Git-worktree trial. |
| AC2 | MET | test | The same 125-test run passed; `packages/app/tests/evolution/tier-promotion.test.ts:27-189` covers snapshot/watch/restore and Tier-2 task/PR delivery, while `ratchet-runner.test.ts:187-209` proves the live watch and `proposalStatus: evaluating`. |
| AC3 | N/A | n/a | The scheduled `rsi-loop.yaml` is owned by 1496; 1494 ships the runner that the loop invokes. |
| AC4 | MET | test | `packages/app/tests/evolution/ratchet-runner.test.ts:276-324` covers scope violation, replay rejection, disposal and Pareto rejection; `:311-324` now also proves tuning failure skips holdout; `production-deps-branches.test.ts` proves `error` trials persist `trial-threw` rather than failing ledger validation. |
| AC5 | MET | test | `packages/app/tests/evolution/snapshot.test.ts:25-111` and `tier-promotion.test.ts:27-135` prove byte/absent restore and dirty/moved-target refusal; `ratchet-runner.test.ts:365-392` adds clean-concurrent-edit and deletion guards. |
| AC6 | MET | test | `packages/app/tests/evolution/tier-promotion.test.ts:138-189` proves task receipt/lane delivery, no push without opt-in, and PR-failure fallback; `ratchet-runner.test.ts:395-407` proves failed retain still disposes. |
| AC7 | MET | test | `packages/app/tests/evolution/ratchet-runner.test.ts:211-274` rejects Tier 3, symlink escape, missing skill optimizer, SIM cooldown and Tier 0 before lane mutation. |
| AC8 | MET | test | `packages/app/tests/evolution/ratchet-runner.test.ts:150-185` proves commit-before-eval; `gepa-skill-optimizer.test.ts:182-260` proves optimizer dispatch, while `ratchet-runner.test.ts:237-249` preserves the unsupported guard. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all nine requirements MET; AC1/AC2/AC4–AC8 MET and AC3 N/A because the scheduled loop is 1496 (`.spur/run/c2ce1695-1871-499f-91ec-49cb80279d2e-review-cert.md`).

Dimensions

- **Functional** — the order at `packages/app/src/evolution/ratchet-runner.ts:129-231` (tier → SIM → lane → mutate → scope → commit → replay → tuning → holdout → Pareto → dispatch), Tier-1/Tier-2 dispatch at `tier-promotion.ts:66-200`, snapshot primitives at `snapshot.ts:1`.
- **SECUA** — the live tree is never a trial workspace, both Tier-1 guards refuse instead of overwriting, every collaborator failure becomes a recorded error rather than a crash, and a PR requires the durable `tier2Pr` opt-in.
- **Architecture** — one function owns the order, every collaborator is an interface, and `compareParetoMetrics` gives the lane gate and the live gate one definition of "better".

Residual risk (none blocking)

- P3 — `promoteTier1` is sync while its neighbours are async; fine until the filesystem seam grows rename.
- P3 — the Tier-1 guard is sha256-only, so a same-bytes rewrite is indistinguishable (and harmless).
- P3 — a proposal that deletes its target rejects as `no-change`; deletion is out of v1.
- P4 — `priorAttempts` comes from the caller, so a wrong value reuses a lane name.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T03:17:56.742Z todo → wip (system)
- 2026-11-30T03:19:46.978Z wip → testing (system)
- 2026-11-30T03:19:51.013Z testing → done (system)

