---
schema_version: 1
name: Cross-project anonymized failure-signature aggregator and spur projects signals verb
status: todo
template: feature-impl
created_at: 2026-11-29T07:15:43.684Z
updated_at: "2026-11-29T07:15:43.764Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - gateway
  - projects
  - I624
estimate_hours: 5

---

## 1497. Cross-project anonymized failure-signature aggregator and spur projects signals verb

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §1. Enables local-first cross-project failure-signature aggregation across all local projects registered in `~/.config/spur/projects.json` without any cloud upload or new top-level CLI noun. Covers feature scenarios R1, R4, R5, and R6.

### Requirements

- [ ] R1. Implement `aggregateCrossProjectSignals(options)` in `packages/app/src/evolution/cross-project-aggregator.ts` reading local projects from `~/.config/spur/projects.json`, opening each `.spur/spur.db` read-only, extracting normalized failure signatures from `evolution_proposals`, `verified-outcome`, `rule_runs`, and `decision_logs`, and redacting absolute paths, repo names, and secrets before computing `signatureKey`.
- [ ] R2. Flag only signatures recurring across `>= 2` distinct local projects (`minProjects`, default 2) as cross-project compounding candidates while keeping single-project signatures local; skip missing, locked, or unmigrated project DBs with structured `skippedProjects[]` warnings instead of failing.
- [ ] R3. Expose `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` under existing `apps/cli/src/commands/projects.ts` (zero new top-level CLI nouns, zero external network calls).

### Acceptance Criteria

- [ ] AC1 — Gateway cross-project aggregator collects anonymized failure signatures across registered local projects
- [ ] AC2 — Cross-project aggregator tolerates missing, unmigrated, or locked project databases
- [ ] AC3 — Single-project failure signatures do not trigger upstream Tier-2 PRs
- [ ] AC4 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Reuse the local project registry loader from `packages/app/src/services/projects-summary.ts` and open each project SQLite DB read-only with a short busy timeout so aggregation never blocks active project writes.
- **Rejected alternative:** Pushing project telemetry into a central remote database — rejected as violating Spur's local-first principle.
- **Invariants:** Redaction runs before signature hashing and trace excerpt export; `projectCount < 2` never emits a cross-project upstream candidate.

### Plan

1. Implement `packages/app/src/evolution/cross-project-aggregator.ts` with local registry traversal, read-only DB reads, redaction, signature grouping, and `skippedProjects[]` fault tolerance.
2. Wire `spur projects signals --json` in `apps/cli/src/commands/projects.ts`.
3. Add unit tests under `packages/app/tests/evolution/cross-project-aggregator.test.ts` covering >=2-project recurrence, single-project suppression, path/secret redaction, and missing/locked/unmigrated DB tolerance.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
