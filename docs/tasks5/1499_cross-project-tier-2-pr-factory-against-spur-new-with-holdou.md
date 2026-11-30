---
schema_version: 1
name: Cross-project Tier-2 PR factory against spur-new with holdout eval receipts
status: done
template: feature-impl
created_at: 2026-11-29T07:15:43.688Z
updated_at: "2026-11-30T17:18:50.558Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - pr
  - tier-2
  - I624
estimate_hours: 4

dependencies: ["1498"]
done_forced: "false"
done_reason: unforced close
---

## 1499. Cross-project Tier-2 PR factory against spur-new with holdout eval receipts

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §3. Depends on the reflective GEPA skill optimizer task. Extends `I623`'s Tier-2 promotion path so cross-project (`>= 2` projects) Pareto-winning skill/workflow patches automatically open a Git PR (or offline Spur task) against `spur-new` carrying the anonymized recurrence summary, SIM check, and holdout eval receipt — never auto-merging. Covers feature scenarios R3, R4, and R6.

**Refine corrections (2026-11-29)**

- "Opens a Git PR (or Spur task when offline)" → 1494's refined Tier 2 path (R6) creates a Spur task by default and pushes plus runs `gh pr create` only when `evolution.rsi.tier2Pr: true`, because a push or PR is an outward publish (AGENTS.md) → this task follows the same rule: task by default, PR on opt-in, task fallback when `gh` or the remote fails. The feature's "PR or task" wording is satisfied.
- Branch `rsi/gepa-<sig>` "from `main` in a detached worktree" → lanes are `WorktreeLaneService` branches `sp/run-<wbs>-<attempt>` (1494). Only when publishing, push the lane branch under the remote name `rsi/gepa-<signatureKey[0:12]>` (`git push origin <lane>:refs/heads/rsi/gepa-…`). No second worktree pipeline.
- "Against `spur-new`" → the upstream repo is whichever checkout runs the loop. The cross-project step runs only when `repoRoot/package.json` has `name === '@gobing-ai/spur'` (true here). Elsewhere it is skipped with `not-source-repo`, so a downstream project never files PRs against itself.
- `projectCount ≥ 2` at promotion → the I622 proposal row has no project-count column. 1497 R5 writes `.spur/evolution/signals/<signatureKey>.json` as the `evidenceRef` → the factory re-reads that sidecar and re-verifies `projectCount ≥ 2` and `crossProject === true` at publish time. A missing or stale sidecar refuses with `cross-project-evidence-missing`.
- "No auto-merge" → enforced structurally: the factory's `gh` runner allowlists only `pr create` (no `pr merge`, no `--auto`) and never calls the GitHub API directly. A test asserts the exact argv.
- R3 "wire the optional cross-project compounding step into rsi-loop.yaml" → 1496 made the loop thin with builtin actions → add one builtin step `cross-project-ingest` (`evolution.cross-project-ingest`) between `canary-settle` and `cycle`. It runs 1497 `aggregateCrossProjectSignals`, then `toUpstreamProposals`, then `EvolutionService.ingestProposals`, so the normal `cycle` picks them up and 1498 handles skill targets. It is gated by the source-repo check and by `evolution.rsi.crossProject: false` by default (a 1493 config key added here).
- `tier-promotion.ts` → created by 1494 (R5/R6). This task adds the cross-project receipt renderer and gate there.
- Feature R4 (CLI nouns) → this task adds no CLI surface. The AC3 check is that `spur --help` is unchanged.

### Requirements

- [x] R1. Extend `packages/app/src/evolution/tier-promotion.ts` to verify `projectCount >= 2` and holdout Pareto PASS before opening a Tier-2 PR (`rsi/gepa-<sig>`) or offline Spur task against `spur-new`.
- [x] R2. Attach a structured receipt to the PR/task body containing anonymized cross-project recurrence counts, SIM negative-memory verification, and the full `I621` tuning + holdout Pareto eval table.
- [x] R3. Enforce a hard no-auto-merge invariant on Tier-2 shared `plugins/sp/` and `config/` branches and wire the optional cross-project compounding step into `config/workflows/rsi-loop.yaml` (rebuilding bundled configs via `build:bundle`).

- [x] R4. (Refine 2026-11-29, refines R1) `publishCrossProjectTier2({ proposal, trial, sidecar, caps })` re-verifies, in order: the source-repo check, sidecar `crossProject && projectCount ≥ 2`, the holdout Pareto PASS in the 1494 receipt, and SIM has no repeat. It then calls 1494's Tier 2 dispatch with the rendered receipt. Any failure records `rejected` with its root cause and leaves the lane disposed.
- [x] R5. (Refine 2026-11-29, refines R2) The receipt body (Markdown, ≤ 60 kB) contains the `signatureKey`, category, `projectCount`, first/last seen, up to 3 redacted excerpts (no `projectRef`), the SIM check result, and the tuning and holdout comparison table, with links to receipt and sidecar paths. A render test pins it and asserts no registry name or absolute path appears.
- [x] R6. (Refine 2026-11-29, refines R3) Add the `evolution.cross-project-ingest` builtin and the `cross-project-ingest` step in `config/workflows/rsi-loop.yaml`, gated by `evolution.rsi.crossProject` (default `false`) and the source-repo check. Then run `build:bundle` and `spur workflow validate`, and keep the `composition-baseline.test.ts` green.
- [x] R7. (Refine 2026-11-29) The `gh` runner allowlist is `['pr', 'create', …]` only. A test drives a publish with `tier2Pr: true` and asserts that no argv contains `merge` or `--auto`.

### Acceptance Criteria

- [x] AC1 — Cross-project Pareto winners open Tier-2 PRs or tasks against spur-new with attached holdout eval receipts
- [x] AC2 — Single-project failure signatures do not trigger upstream Tier-2 PRs
- [x] AC3 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

- [x] AC4 — (Refine 2026-11-29) A winner whose sidecar shows `projectCount: 1`, or whose sidecar is missing, is refused with a recorded root cause, and no task or PR is created
- [x] AC5 — (Refine 2026-11-29) A two-project winner creates a Spur task whose body contains the receipt sections and no registry names or absolute paths. With `tier2Pr: true` and a fake `gh`, exactly one `pr create` runs, and a `gh` failure still yields the task
- [x] AC6 — (Refine 2026-11-29) Running rsi-loop outside the Spur source repo, or with `crossProject: false`, skips `cross-project-ingest` with a reason and ingests nothing

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T08:02:29.546Z

- **Delivery default (closed 2026-11-29):** a Spur task by default, a PR only with `tier2Pr: true`. Why: same outward-publish rule as 1494.
- **Upstream repo (closed 2026-11-29):** only when running in the `@gobing-ai/spur` checkout. Why: downstream projects must not self-file.
- **Project count source (closed 2026-11-29):** the 1497 signal sidecar, re-read at publish. Why: there is no ledger column.
- **Cross-project ingest default (closed 2026-11-29):** off. Why: it reads all registered projects' DBs.

### Design

- **Approach:** Reuse `I623`'s detached worktree and Tier-2 PR/task emitter rather than building a second Git/PR pipeline, adding only the `projectCount >= 2` gate and cross-project receipt renderer.
- **Rejected alternative:** Direct commits or auto-merges to `spur-new`'s `main` branch — explicitly excluded by operator policy.
- **Invariants:** Single-project (`projectCount < 2`) signatures are rejected by the upstream PR factory; no auto-merge flag or API call is ever issued.

- **Refine amendment (2026-11-29) — re-verify at the edge:** the publish step trusts nothing from earlier steps. Sidecar, receipt and SIM are re-read at publish time, so stale state cannot open a PR.
- **Refine amendment (2026-11-29) — default off:** cross-project ingestion is opt-in (`crossProject: false`) because it reads every registered project's DB.

### Plan

1. [x] Extend `packages/app/src/evolution/tier-promotion.ts` with `publishCrossProjectTier2()` enforcing `projectCount >= 2`, holdout receipt formatting, and PR/task fallback.
2. [x] Wire optional cross-project compounding step into `config/workflows/rsi-loop.yaml` and run `bun run --filter @gobing-ai/spur build:bundle` + `spur workflow validate`.
3. [x] Add unit tests verifying `projectCount < 2` rejection, PR/task receipt formatting, offline task fallback, and zero auto-merge calls.

**Refine amendments (2026-11-29):**
1. [x] Receipt renderer (R5) and `publishCrossProjectTier2` (R4) in `tier-promotion.ts`.
2. [x] `gh` allowlist (R7).
3. [x] `evolution.cross-project-ingest` builtin and YAML step plus the `crossProject` config key (R6), then `build:bundle` and validate.
4. [x] Tests for AC4–AC6.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| [tier-promotion.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/evolution/tier-promotion.ts) | 169-380 | Added `isSpurSourceRepo`, `renderCrossProjectReceipt` (<= 60 kB Markdown receipt), `createAllowlistedGhPrOpener` (`pr create` allowlist only, no `merge`/`--auto`), and `publishCrossProjectTier2` (re-verifying source repo, signal sidecar `projectCount >= 2`, holdout Pareto PASS, and SIM no-repeat at publish time). |
| [evolution.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/workflow/actions/evolution.ts) | 35-38, 100-121 | Added `EvolutionCrossProjectIngestActionRunner` (`evolution.cross-project-ingest`) gated by `evolution.rsi.crossProject` and `isSpurSourceRepo`. |
| [builtins.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/workflow/builtins.ts) | 22, 129 | Registered `EvolutionCrossProjectIngestActionRunner` in workflow builtins. |
| [rsi-loop.yaml](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/config/workflows/rsi-loop.yaml) | 26, 62-66, 112-119 | Added `cross-project-ingest` step between `canary-settle` and `cycle` and rebuilt bundled configs via `build:bundle`. |
| [index.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/src/index.ts) | 220-235 | Exported cross-project Tier-2 publish helpers and types from `@gobing-ai/spur-app`. |
| [cross-project-tier2.test.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/tests/evolution/cross-project-tier2.test.ts) | 1-208 | Added unit tests for AC4 (`projectCount: 1` and missing sidecar refusal), AC5/R5/R7 (receipt formatting, `gh pr create` allowlist, task fallback), and AC6 (`cross-project-ingest` gating). |
| [rsi-loop-definition.test.ts](file:///Users/robin/xprojects/spur-new-runall-1498-1499-b4d2/packages/app/tests/workflow/rsi-loop-definition.test.ts) | 34-43 | Updated `rsi-loop` builtin order assertion to include `evolution.cross-project-ingest`. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/tier-promotion.ts:297-374` re-verifies source repo, sidecar `crossProject && projectCount >= 2`, holdout Pareto PASS and SIM no-repeat before delivery; `production-deps-branches.test.ts:320-404` proves a two-project winner and `single-project-only` refusal. |
| R2 | MET | `:192-227` renders the bounded receipt with signature/category/project counts, first/last seen, up to three redacted excerpts, SIM result, and tuning/holdout comparison plus receipt/sidecar links. |
| R3 | MET | `packages/app/src/workflow/actions/evolution.ts:100-121` gates ingest by config and source repo; `config/workflows/rsi-loop.yaml:62-66` places `cross-project-ingest` between settle and cycle with no merge path; `build:bundle` and validation returned zero composition findings. |
| R4 | MET | `ratchet-runner.ts:246-310` re-reads `evidenceRef`, rejects missing/single-project sidecars, and invokes `publishCrossProjectTier2` with tuning/holdout, SIM, receipt and disposal handled once. |
| R5 | MET | `production-deps-branches.test.ts:398-404` proves the task body carries `Cross-Project RSI Candidate` and `Pareto Evaluation` without temp paths or registry names; `tier-promotion.ts:192-227` enforces the 60 kB cap and redaction. |
| R6 | MET | `production-deps.ts:466-479` writes `.spur/evolution/signals/<signatureKey>.json` then ingests only mapper-eligible proposals; `EvolutionCrossProjectIngestActionRunner` returns `cross-project-disabled` when off and `not-source-repo` outside `@gobing-ai/spur`. |
| R7 | MET | `createAllowlistedGhPrOpener` emits only `git push` + `gh pr create` for `rsi/gepa-<sig12>`; the production test proves no argv token is `merge` or `--auto`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `production-deps-branches.test.ts:320-404` proves a real two-project ingest/winner with an attached holdout receipt and an allowlisted PR; `cross-project-tier2.test.ts:135-208` covers task/PR fallback. |
| AC2 | MET | test | `production-deps-branches.test.ts:407-449` proves one-project signals ingest zero proposals and start no trial, hence no upstream PR. |
| AC3 | MET | test | `apps/cli/tests/commands/projects-signals.test.ts` passes under the existing noun; `spur workflow validate config/workflows/rsi-loop.yaml --json` returned `valid: true` with zero composition findings and no new noun. |
| AC4 | MET | test | `cross-project-tier2.test.ts:62-130` proves `projectCount: 1` and missing sidecars are refused with recorded root causes and no task/PR; the production single-project run also creates none. |
| AC5 | MET | test | `cross-project-tier2.test.ts:135-208` pins receipt sections, allowlisted `pr create`, and task fallback after a `gh` failure; the production run captures the same receipt shape and no auto-merge tokens. |
| AC6 | MET | test | `cross-project-tier2.test.ts:222-253` proves `crossProject: false` and non-source checkouts skip ingest; the production single-project case also leaves the queue empty. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

No P1–P3 findings. `publishCrossProjectTier2` re-verifies `@gobing-ai/spur`, sidecar `crossProject && projectCount >= 2`, holdout Pareto PASS, and SIM no-repeat before delivery; `createAllowlistedGhPrOpener` allowlists `pr create` only (no `merge`, no `--auto`); `evolution.cross-project-ingest` is wired into `config/workflows/rsi-loop.yaml`, bundled via `build:bundle`, and validated cleanly.

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/src/evolution/tier-promotion.ts:297` |
| R2 | MET | `packages/app/src/evolution/tier-promotion.ts:192` |
| R3 | MET | `config/workflows/rsi-loop.yaml:62` |
| R4 | MET | `packages/app/src/evolution/tier-promotion.ts:297` |
| R5 | MET | `packages/app/src/evolution/tier-promotion.ts:192` |
| R6 | MET | `packages/app/src/workflow/actions/evolution.ts:100` |
| R7 | MET | `packages/app/src/evolution/tier-promotion.ts:274` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | test+static-ref | `packages/app/tests/evolution/cross-project-tier2.test.ts:135` |
| AC2 | MET | test | `packages/app/tests/evolution/cross-project-tier2.test.ts:62` |
| AC3 | MET | test | `packages/app/tests/workflow/rsi-loop-definition.test.ts:30` |
| AC4 | MET | test | `packages/app/tests/evolution/cross-project-tier2.test.ts:62` |
| AC5 | MET | test | `packages/app/tests/evolution/cross-project-tier2.test.ts:135` |
| AC6 | MET | test | `packages/app/tests/evolution/cross-project-tier2.test.ts:222` |

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T04:38:43.708Z todo → wip (system)
- 2026-11-30T04:40:07.301Z wip → testing (system)
- 2026-11-30T04:40:09.360Z testing → done (system)

