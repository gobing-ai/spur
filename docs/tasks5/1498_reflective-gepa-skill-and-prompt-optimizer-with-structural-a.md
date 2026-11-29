---
schema_version: 1
name: Reflective GEPA skill and prompt optimizer with structural and Pareto pre-gates
status: todo
template: feature-impl
created_at: 2026-11-29T07:15:43.687Z
updated_at: "2026-11-29T07:16:32.218Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - gepa
  - skills
  - I624
estimate_hours: 6

dependencies: ["1497"]
---

## 1498. Reflective GEPA skill and prompt optimizer with structural and Pareto pre-gates

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §2. Depends on the cross-project failure-signature aggregator task. Synthesizes minimal, task-agnostic patches to `plugins/sp/skills/` from anonymized multi-project raw failure traces and `I622` SIM negative memory, gated by skill-structure tests, `plugin-smoke`, and `I621` Pareto evaluation. Covers feature scenarios R2 and R4.

### Requirements

- [ ] R1. Implement `runGepaSkillOptimizer(candidate)` in `packages/app/src/evolution/gepa-skill-optimizer.ts` assembling anonymized multi-project raw failure inflection points plus `I622` SIM negative trials for the target `plugins/sp/skills/**` file.
- [ ] R2. Enforce a bounded candidate budget (`k <= 2` patches per cycle) and task-agnostic diff guards (no repo-specific names/paths, net added lines <= 40) to prevent prompt bloat and single-repo overfitting.
- [ ] R3. Gate every candidate inside the detached worktree (`I623`) with zero-token structural validation (`plugins/sp/tests/skill-structure.test.ts` + `bun run plugin-smoke`) before running `I621` tuning and holdout Pareto evaluation, logging rejected candidates as negative trials in SIM.

### Acceptance Criteria

- [ ] AC1 — Reflective GEPA skill optimizer synthesizes minimal task-agnostic patches from multi-project traces and SIM memory
- [ ] AC2 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Combine Meta-Harness raw trace inspection with GEPA Pareto selection over small, minimal skill diffs rather than full-file prompt rewrites.
- **Rejected alternative:** Single-scalar LLM-as-a-judge rewrite without structural tests or holdout split — rejected because prompt rewrites easily break skill frontmatter/links or overfit to tuning fixtures.
- **Invariants:** Any candidate failing `skill-structure.test.ts`, `plugin-smoke`, or the net-line cap is discarded before spending holdout eval tokens.

### Plan

1. Implement `packages/app/src/evolution/gepa-skill-optimizer.ts` with trace/SIM evidence assembly, bounded reflective patch generation, diff-size/anonymization guards, and structural pre-gate.
2. Integrate tuning/holdout Pareto selection (`I621`) and SIM trial recording (`I622`).
3. Add unit tests under `packages/app/tests/evolution/gepa-skill-optimizer.test.ts` covering SIM negative-memory avoidance, diff-size cap enforcement, structural pre-gate fail-fast, and Pareto candidate ranking.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
