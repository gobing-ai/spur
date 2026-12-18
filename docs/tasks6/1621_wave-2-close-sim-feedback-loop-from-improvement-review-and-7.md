---
schema_version: 1
name: "Wave 2: Close SIM feedback loop from improvement-review and 7-day recurrence attribution"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.528Z
updated_at: "2026-12-18T21:27:28.860Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - sim
  - improvement-review
  - wave-2

dependencies: ["1620"]
---

## 1621. Wave 2: Close SIM feedback loop from improvement-review and 7-day recurrence attribution

### Background

Today .spur/spur.db holds 40 queued evolution_proposals and 0 promoted/rejected trials (only 8 stale error trials from 2026-12-01) because ImprovementReviewService never writes operator decisions or verified outcomes back to EvolutionService, and no post-fix check measures whether promoted changes actually reduced recurrence.

Depends on Wave 1 (stabilized history-anatomy gate and key reuse). Covers feature I628 scenarios: R4, R5, R10.

### Requirements

- [ ] R1. Wire optional EvolutionService into ImprovementReviewService and ImprovementReviewActionRunner so approve/finalize records rejected actions into evolution_trials (outcome='rejected', negativeRootCause, configurable cooldown default 14d).
- [ ] R2. Update matching evolution_proposals status on approved certified apply-direct ('promoted') and file-task ('evaluating' with linked task WBS in trial metadata), degrading gracefully when no matching proposal or evolution tables exist.
- [ ] R3. Implement a deterministic zero-LLM 7-day post-fix recurrence attribution check that inspects proposals promoted/applied 7-14 days earlier, compares post-fix vs. pre-fix recurrence of their findingKey in SQLite, and records measured_delta_json as positiveTrials or negativeTrials via EvolutionService.recordTrial.
- [ ] R4. Invoke the deterministic attribution check during daily history-anatomy without adding LLM calls or breaking publication on empty/unmigrated databases.

### Acceptance Criteria

- [ ] AC1 — Improvement review writes approve, reject, apply-direct, and file-task outcomes back to SIM
- [ ] AC2 — Deterministic 7-day post-fix recurrence check records positive or negative SIM trials
- [ ] AC3 — SIM writeback and failure clustering degrade safely when optional tables or matches are absent

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Chosen approach: Pass an optional evolutionService seam into ImprovementReviewServiceOptions (constructed lazily from ctx.getDb() in ImprovementReviewActionRunner) so unit tests remain isolated and production runs update evolution_proposals/evolution_trials atomically through EvolutionService.recordTrial. Add a pure deterministic attribution helper in packages/app/src/services/evolution-attribution.ts invoked via an existing spur workflow/history helper step.
- Rejected alternatives: Direct SQL writes from ImprovementReviewService (violates EvolutionService ownership from I622); LLM-judged post-fix attribution (wastes tokens and violates deterministic measurement).
- Invariants: Unmatched findingKeys or missing evolution tables never fail improvement-review; Option A human approval remains mandatory; zero new top-level CLI nouns (ADR-130).
- Key surfaces: packages/app/src/services/improvement-review.ts, packages/app/src/workflow/actions/improvement-review.ts, packages/app/src/services/evolution-service.ts, packages/app/src/services/evolution-attribution.ts, config/workflows/history-anatomy.yaml, docs/design/improvement-review.md, docs/design/rsi-proposal-queue-and-sim.md.

### Plan

1. Write failing tests in packages/app/tests/services/improvement-review.test.ts and evolution-attribution.test.ts covering rejection cooldown writeback, approved apply-direct/file-task status sync, missing-proposal graceful degradation, and 7-day positive/negative recurrence attribution.
2. Wire optional EvolutionService writeback into ImprovementReviewService (approve/apply-direct/file-task/finalize) and ImprovementReviewActionRunner.
3. Implement deterministic 7-day recurrence attribution helper and hook it into the daily history-anatomy flow.
4. Update owning design docs (docs/design/improvement-review.md, docs/design/rsi-proposal-queue-and-sim.md) and verify targeted tests, lint, typecheck, and bundle.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
