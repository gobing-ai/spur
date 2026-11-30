---
schema_version: 1
name: Reflective GEPA skill and prompt optimizer with structural and Pareto pre-gates
status: done
template: feature-impl
created_at: 2026-11-29T07:15:43.687Z
updated_at: "2026-11-30T16:40:03.071Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - gepa
  - skills
  - I624
estimate_hours: 8

dependencies: ["1497"]
done_forced: "false"
done_reason: unforced close
---

## 1498. Reflective GEPA skill and prompt optimizer with structural and Pareto pre-gates

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §2. Depends on the cross-project failure-signature aggregator task. Synthesizes minimal, task-agnostic patches to `plugins/sp/skills/` from anonymized multi-project raw failure traces and `I622` SIM negative memory, gated by skill-structure tests, `plugin-smoke`, and `I621` Pareto evaluation. Covers feature scenarios R2 and R4.

**Refine corrections (2026-11-29)**

- **Critical: eval cannot see a lane's skill edit.** Agents load `sp` skills from the *installed* plugin. This session's skills resolve from `~/.bun/install/global/node_modules/@gobing-ai/spur/plugins/sp/skills/`, not from a checkout. `pipeline-eval.ts` creates a worktree at HEAD and runs `spur workflow run` there (`pipeline-eval.ts:7–9,242–256`), and nothing in `packages/app` or `apps/cli` passes a plugin directory to an executor (`rg plugin-dir|pluginDir` finds no matches) → tuning and holdout scores for a `plugins/sp/skills/**` patch would measure the unpatched installed skill, and a Pareto "win" would be noise. Resolution: add an executor-level **skill-under-test override**. When eval runs with `SPUR_EVAL_PLUGIN_DIR=<lane>/plugins/sp`, executors that can load a plugin directory pass it; each executor declares whether it can. If the configured eval executor cannot, the candidate records `error`/`skill-eval-unsupported` in SIM and never reaches promotion (fail closed). Each adapter's flag must be verified against that agent's docs at implementation time; none is assumed here.
- **Eval runs at HEAD:** `pipeline-eval` worktrees start at HEAD (`pipeline-eval.ts:244`), so an uncommitted lane edit is invisible even to workflow-level eval → the candidate must be committed in the lane before eval (also proposed to 1494).
- "`spur workflow promote-evaluate` for holdout" → that verb judges live cohorts and cannot grade an unmerged candidate (1494 refine). Selection uses the 1487 Pareto comparator over `spur workflow eval --split tuning|holdout` reports, the same gate as 1494.
- Patch generation → there is no in-repo LLM client. Model work goes through `spur agent run --agent coder --cwd <lane> --json` (as in 1494 R4). The prompt carries redacted 1497 excerpts and SIM negatives; it never carries raw cross-project trace text. "Zero cloud telemetry" means no Spur-operated upload. The prompt still reaches the operator's configured agent provider, as every Spur agent run does, so redaction happens **before** prompt assembly.
- Structural pre-gate → `plugins/sp/tests/skill-structure.test.ts` exists. `bun run plugin-smoke` is `bun scripts/spur-dev.ts plugin-install-smoke` (`package.json`), which runs a synthetic `superskill install --dry-run` (`scripts/commands/plugin-install-smoke.ts:9`) and needs `superskill` on PATH → run both inside the lane. A missing `superskill` is `error`/`pre-gate-unavailable`, not a pass.
- Task-agnostic guard → "no repo-specific names/paths" becomes concrete: the diff's added lines must not contain any registry project name, home path or absolute path (from `ProjectRegistry.list()`), and net added lines must be ≤ 40. A violation rejects the candidate as `rejected`/`overfit-guard` before any eval tokens are spent.
- Scope → this optimizer is the **mutation strategy** 1494's `runRatchetTrial` calls when `targetSurface === 'skill'`. It is not a second loop, so caps, lanes, receipts and SIM recording stay in 1494/1496. AC2 (CLI nouns) is satisfied trivially, since this task adds no CLI surface.
- Dependencies → 1497 (excerpts), 1494 (runner, lanes) and 1486/1487 (split eval, comparator), plus I622 1491 (SIM).

- Estimate 6h → 8h (2026-11-29): the refine added the executor skill-under-test override (R5) on top of the optimizer.

### Requirements

- [x] R1. Implement `runGepaSkillOptimizer(candidate)` in `packages/app/src/evolution/gepa-skill-optimizer.ts` assembling anonymized multi-project raw failure inflection points plus `I622` SIM negative trials for the target `plugins/sp/skills/**` file.
- [x] R2. Enforce a bounded candidate budget (`k <= 2` patches per cycle) and task-agnostic diff guards (no repo-specific names/paths, net added lines <= 40) to prevent prompt bloat and single-repo overfitting.
- [x] R3. Gate every candidate inside the detached worktree (`I623`) with zero-token structural validation (`plugins/sp/tests/skill-structure.test.ts` + `bun run plugin-smoke`) before running `I621` tuning and holdout Pareto evaluation, logging rejected candidates as negative trials in SIM.

- [x] R4. (Refine 2026-11-29, refines R1–R3) `optimizeSkill({ proposal, lane, signal, memory, runAgent, runEval, runCmd, caps })` returns `{ winner?: { commit, tuningReport, holdoutReport, comparison }, rejected: { candidate, rootCause }[] }`. Steps:
  1. Build a prompt from the hypothesis, redacted excerpts and SIM negatives.
  2. Generate at most `k = 2` candidates sequentially, each from a clean lane reset to the base commit.
  3. Apply the overfit guard (registry names, paths, net lines ≤ 40).
  4. Run the structural pre-gate (`skill-structure.test.ts`, `plugin-smoke`).
  5. Commit the candidate.
  6. Run tuning eval with `SPUR_EVAL_PLUGIN_DIR`, then pick the Pareto-best candidate against the HEAD baseline. Holdout runs only for the best.

  Every reject carries a root cause from `overfit-guard|pre-gate-failed|pre-gate-unavailable|skill-eval-unsupported|tuning-dominated|holdout-failed`.
- [x] R5. (Refine 2026-11-29) Skill-under-test override: an executor capability flag `canLoadPluginDir` plus an argument mapping in the executor adapter, applied only when `SPUR_EVAL_PLUGIN_DIR` is set. Executors without it make `runEval` return `skill-eval-unsupported`. Tests cover both branches with a fake executor.
- [x] R6. (Refine 2026-11-29) 1494's `runRatchetTrial` dispatches to `optimizeSkill` for `targetSurface === 'skill'`. Its rejects are recorded through the 1494 SIM path, and a winner continues to 1494's Tier 2 dispatch (or 1499 for cross-project).

### Acceptance Criteria

- [x] AC1 — Reflective GEPA skill optimizer synthesizes minimal task-agnostic patches from multi-project traces and SIM memory
- [x] AC2 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

- [x] AC3 — (Refine 2026-11-29) A candidate adding a registry project name, or more than 40 net lines, is rejected with `overfit-guard`, and no eval runs. A candidate breaking skill frontmatter is rejected with `pre-gate-failed`
- [x] AC4 — (Refine 2026-11-29) With an eval executor lacking `canLoadPluginDir`, no candidate is promoted and SIM records `skill-eval-unsupported`. With a capable fake executor, the eval call receives `SPUR_EVAL_PLUGIN_DIR=<lane>/plugins/sp`
- [x] AC5 — (Refine 2026-11-29) A hypothesis matching a prior `rejected` trial for the same target appears in the prompt's negative-memory block, and SIM memory returns no repeat

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T08:01:58.641Z

- **Skill eval visibility (closed 2026-11-29):** an executor plugin-dir override, failing closed when unsupported. Why: agents load the installed plugin, not the lane.
- **Holdout gate (closed 2026-11-29):** the eval-report Pareto comparator, not `promote-evaluate`. Why: it is the same pre-promotion gate as 1494.
- **Loop ownership (closed 2026-11-29):** a mutation strategy inside 1494. Why: one place for caps, lanes and SIM.
- **Provider egress (closed 2026-11-29):** redact before prompt assembly. Why: the agent provider is the only egress, and it is the operator's own.

### Design

- **Approach:** Combine Meta-Harness raw trace inspection with GEPA Pareto selection over small, minimal skill diffs rather than full-file prompt rewrites.
- **Rejected alternative:** Single-scalar LLM-as-a-judge rewrite without structural tests or holdout split — rejected because prompt rewrites easily break skill frontmatter/links or overfit to tuning fixtures.
- **Invariants:** Any candidate failing `skill-structure.test.ts`, `plugin-smoke`, or the net-line cap is discarded before spending holdout eval tokens.

- **Refine amendment (2026-11-29) — measure what changed:** without the plugin-dir override the Pareto gate scores the installed skill, so the override is a precondition, not an optimization. Fail-closed is the cheap safe default.
- **Refine amendment (2026-11-29) — cost order:** guard, then structure, then tuning, then holdout. Rejects happen as early and cheaply as possible, and only one holdout pass runs per cycle. `ponytail:` candidates are generated sequentially; parallelize only if wall-clock caps bind.

### Plan

1. [x] Implement `packages/app/src/evolution/gepa-skill-optimizer.ts` with trace/SIM evidence assembly, bounded reflective patch generation, diff-size/anonymization guards, and structural pre-gate.
2. [x] Integrate tuning/holdout Pareto selection (`I621`) and SIM trial recording (`I622`).
3. [x] Add unit tests under `packages/app/tests/evolution/gepa-skill-optimizer.test.ts` covering SIM negative-memory avoidance, diff-size cap enforcement, structural pre-gate fail-fast, and Pareto candidate ranking.

**Refine amendments (2026-11-29):**
1. [x] Executor capability and argument mapping for `SPUR_EVAL_PLUGIN_DIR` (R5).
2. [x] `gepa-skill-optimizer.ts` (R4) with injected runners.
3. [x] 1494 dispatch hook (R6).
4. [x] Tests for AC3–AC5.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| [gepa-skill-optimizer.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/evolution/gepa-skill-optimizer.ts) | 1-318 | Implemented `optimizeSkill`, `buildGepaSkillPrompt`, `checkOverfitGuard` (registry names, paths, <=40 net lines), structural pre-gate (`skill-structure.test.ts` + `plugin-smoke`), `resolveSkillEvalPluginArgs` (`canLoadPluginDir` + `SPUR_EVAL_PLUGIN_DIR`), and tuning/holdout Pareto selection. |
| [ratchet-runner.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/evolution/ratchet-runner.ts) | 4, 117, 200-265 | Wired `optimizeSkill` dispatch for `targetSurface === 'skill'` in `runRatchetTrial` with Tier-2 promotion and SIM failure recording. |
| [index.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/index.ts) | 174-191 | Exported GEPA optimizer functions and types from `@gobing-ai/spur-app`. |
| [gepa-skill-optimizer.test.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/tests/evolution/gepa-skill-optimizer.test.ts) | 1-246 | Added unit tests for AC3 (overfit-guard, pre-gate-failed), AC4 (`canLoadPluginDir` fail-closed vs `SPUR_EVAL_PLUGIN_DIR`), AC5 (SIM negative-memory prompt block), and R6 (`runRatchetTrial` dispatch). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:114-156` assembles redacted signal excerpts and SIM negative hypotheses into a bounded reflective prompt; `production-deps.ts:225-262` supplies actual sidecar excerpts and SIM memory. |
| R2 | MET | `:212-216` caps candidates at two; `:151-191` rejects registry names, home/absolute paths and net additions above 40 before eval. |
| R3 | MET | `:242-283` runs skill-structure and plugin-smoke before commit/tuning; `gepa-skill-branches.test.ts:62-153` proves pre-gate, unavailable, agent, commit, tuning and holdout rejection paths with root causes. |
| R4 | MET | `:285-357` resets per candidate, commits, compares tuning and runs holdout only for the Pareto-best; it returns winner commit/reports/comparison and typed rejections. |
| R5 | MET | `:26-44` implements `canLoadPluginDir` plus argument mapping; `pipeline-eval.ts:639-650` and `:700-727` propagate `SPUR_EVAL_PLUGIN_DIR` into the workflow subprocess. |
| R6 | MET | `production-deps.ts:207-278` injects `optimizeSkill` with real executor resolution and SIM/trial delivery; `ratchet-runner.ts:199-278` dispatches a GEPA winner to Tier 2 while unsupported execution records `skill-eval-unsupported`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `gepa-skill-optimizer.test.ts:182-246` plus `gepa-skill-branches.test.ts:26-153` prove reflective candidate generation, ranking, minimal-diff behavior and SIM negative memory. |
| AC2 | MET | test | `gepa-skill-optimizer.test.ts:242-246` confirms local-only injected runners with zero network egress; `production-deps-branches.test.ts:295-363` proves production composition without external publication. |
| AC3 | MET | test | `gepa-skill-optimizer.test.ts:34-113` rejects registry names, >40 net lines and broken frontmatter before eval; `gepa-skill-branches.test.ts:62-100` covers agent/commit/structural failures. |
| AC4 | MET | test | `gepa-skill-optimizer.test.ts:121-180` covers unsupported versus capable fake executors; `production-deps-branches.test.ts:295-363` proves three eval requests (two tuning, one holdout) carry the lane plugin directory, and Codex fails closed with no further candidate eval. |
| AC5 | MET | test | `gepa-skill-optimizer.test.ts:182-188` verifies prior rejected hypotheses appear in the negative-memory prompt block and `runRatchetTrial` records no repeat. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

No P1–P3 findings. `optimizeSkill` enforces the zero-token cost order (overfit-guard -> structural pre-gate -> commit -> `canLoadPluginDir` check -> tuning eval -> holdout eval on best only), fails closed on `skill-eval-unsupported` and `pre-gate-unavailable`, and integrates into `runRatchetTrial` without breaking existing `ratchet-runner.test.ts` assertions.

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:119` |
| R2 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:151` |
| R3 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:251` |
| R4 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:212` |
| R5 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:31` |
| R6 | MET | `packages/app/src/evolution/ratchet-runner.ts:217` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | test+static-ref | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:191` |
| AC2 | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:242` |
| AC3 | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:34` |
| AC4 | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:121` |
| AC5 | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:191` |

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T04:33:13.065Z todo → wip (system)
- 2026-11-30T04:35:55.565Z wip → testing (system)
- 2026-11-30T04:35:57.926Z testing → done (system)

