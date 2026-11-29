---
schema_version: 1
name: Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.316Z
updated_at: "2026-11-29T07:09:39.417Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - autonomy
  - safety
  - I623
estimate_hours: 4

---

## 1493. Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §1. Before any autonomous mutation executes, Spur needs a deterministic path-and-surface classifier enforcing Tier 0-3 blast-radius boundaries with deny-overrides-allow protection for Tier 3 invariants. Covers feature scenarios R1 and R5.

### Requirements

- [ ] R1. Implement `classifyAutonomyTier(targetPath, targetSurface)` in `packages/app/src/evolution/autonomy-policy.ts` evaluating Tier 3 protected paths FIRST (`config/rules/boundary/**`, `**/security/**`, `packages/app/src/workflow/tripwire.ts`, `packages/config/**`, `.github/workflows/**`, `docs/99_PROJECT_CONSTITUTION.md`, `.env*`) and hard-blocking them from mutation.
- [ ] R2. Route Tier 0 mechanical targets, Tier 1 local `.spur/` overrides (`.spur/rules/**`, `.spur/workflows/**`, `.spur/decisions/**`, `.spur/context/{learnings,pitfalls}.md`), and Tier 2 shared surfaces (`config/workflows/**`, non-Tier-3 `config/rules/**`, `config/decisions/**`, `plugins/sp/**`, `packages/app/**`) to typed handler descriptors.
- [ ] R3. Add optional `evolution.rsi` config block (`maxTrialsPerCycle: 3`, `maxCostUsdPerCycle: 2.0`, `maxWallClockMsPerCycle: 1200000`, `cooldownHours: 72`, `canaryWindowRuns: 5`, `canaryWindowHours: 48`) to `@gobing-ai/spur-config` with safe defaults and zero new top-level CLI nouns.

### Acceptance Criteria

- [ ] AC1 — Tier 0-3 autonomy policy classifies surfaces and hard-blocks Tier 3 protected invariants
- [ ] AC2 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Centralize path classification in one pure function (`autonomy-policy.ts`) with deny-overrides-allow precedence so both pre-mutation and pre-promotion gates share identical rules.
- **Rejected alternative:** Embedding tier allowlists inside YAML workflow steps — rejected because path-glob bypass bugs in shell scripts are brittle and hard to unit-test exhaustively.
- **Invariants:** Unknown or unmatched paths fail closed as Tier 3 (hard-blocked); Tier 3 paths can never be downgraded by project config overrides.

### Plan

1. Add `evolution.rsi` schema defaults in `packages/config/src/` (keeping core Worker-safe per ADR-027).
2. Implement `packages/app/src/evolution/autonomy-policy.ts` with Tier 3-first glob evaluation and fail-closed default.
3. Add exhaustive unit tests in `packages/app/tests/evolution/autonomy-policy.test.ts` covering every Tier 0-3 path class, path-traversal normalization, and unknown-path fail-closed refusal.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
