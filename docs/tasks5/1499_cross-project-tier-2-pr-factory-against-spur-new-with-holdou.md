---
schema_version: 1
name: Cross-project Tier-2 PR factory against spur-new with holdout eval receipts
status: todo
template: feature-impl
created_at: 2026-11-29T07:15:43.688Z
updated_at: "2026-11-29T07:16:32.832Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - pr
  - tier-2
  - I624
estimate_hours: 4

dependencies: ["1498"]
---

## 1499. Cross-project Tier-2 PR factory against spur-new with holdout eval receipts

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §3. Depends on the reflective GEPA skill optimizer task. Extends `I623`'s Tier-2 promotion path so cross-project (`>= 2` projects) Pareto-winning skill/workflow patches automatically open a Git PR (or offline Spur task) against `spur-new` carrying the anonymized recurrence summary, SIM check, and holdout eval receipt — never auto-merging. Covers feature scenarios R3, R4, and R6.

### Requirements

- [ ] R1. Extend `packages/app/src/evolution/tier-promotion.ts` to verify `projectCount >= 2` and holdout Pareto PASS before opening a Tier-2 PR (`rsi/gepa-<sig>`) or offline Spur task against `spur-new`.
- [ ] R2. Attach a structured receipt to the PR/task body containing anonymized cross-project recurrence counts, SIM negative-memory verification, and the full `I621` tuning + holdout Pareto eval table.
- [ ] R3. Enforce a hard no-auto-merge invariant on Tier-2 shared `plugins/sp/` and `config/` branches and wire the optional cross-project compounding step into `config/workflows/rsi-loop.yaml` (rebuilding bundled configs via `build:bundle`).

### Acceptance Criteria

- [ ] AC1 — Cross-project Pareto winners open Tier-2 PRs or tasks against spur-new with attached holdout eval receipts
- [ ] AC2 — Single-project failure signatures do not trigger upstream Tier-2 PRs
- [ ] AC3 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Reuse `I623`'s detached worktree and Tier-2 PR/task emitter rather than building a second Git/PR pipeline, adding only the `projectCount >= 2` gate and cross-project receipt renderer.
- **Rejected alternative:** Direct commits or auto-merges to `spur-new`'s `main` branch — explicitly excluded by operator policy.
- **Invariants:** Single-project (`projectCount < 2`) signatures are rejected by the upstream PR factory; no auto-merge flag or API call is ever issued.

### Plan

1. Extend `packages/app/src/evolution/tier-promotion.ts` with `publishCrossProjectTier2Candidate()` enforcing `projectCount >= 2`, holdout receipt formatting, and PR/task fallback.
2. Wire optional cross-project compounding step into `config/workflows/rsi-loop.yaml` and run `bun run --filter @gobing-ai/spur build:bundle` + `spur workflow validate`.
3. Add unit tests verifying `projectCount < 2` rejection, PR/task receipt formatting, offline task fallback, and zero auto-merge calls.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
