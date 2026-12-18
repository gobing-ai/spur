---
schema_version: 1
name: "Wave 3: Add multi-producer verifier-grounded signal funnel and SQL failure-clustering fold"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.529Z
updated_at: "2026-12-18T21:27:29.874Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - analytics
  - signals
  - wave-3

dependencies: ["1621"]
---

## 1622. Wave 3: Add multi-producer verifier-grounded signal funnel and SQL failure-clustering fold

### Background

Live database inspection on 2026-12-18 showed 36 of 40 queued proposals targeted analytics/importer telemetry plumbing while active broken rules (coverage-cert Unknown evaluator, every-export-has-tsdoc ENOENT) and recurring task/tool failures never reached daily improvement-review.

Depends on Wave 2 (SIM writeback and cooldowns prevent noisy signals from spamming). Covers feature I628 scenarios: R6, R7, R10.

### Requirements

- [ ] R1. Add a bounded deterministic SQL failure-clustering fold in packages/domain/src/analytics/ over task_run_links, action_runs, rule_eval_runs, and history_tool_call errors scoped to [since, until], grouping by (errorSignature, ownerSurface, toolOrStage).
- [ ] R2. Include up to 3 failing run IDs and up to 3 contrastive passing run IDs (for the same workflow/stage/tool when present in the window) on each top failure cluster, degrading to an empty array when tables are absent or zero failures exist.
- [ ] R3. Surface failureClusters in the deterministic history-anatomy artifact (spur history analyze) and report contract so enrich prioritizes engineering/verifier failures alongside session telemetry.
- [ ] R4. Add a daily signal-curation adapter that normalizes local rule-error and decision-unreliable findings from spur projects signals into evolutionProposalInputSchema items (source rule-trace / decision-reliability) and ingests them via EvolutionService into the daily improvement-review funnel.

### Acceptance Criteria

- [ ] AC1 — Multi-producer signal funnel feeds projects signals into daily improvement review
- [ ] AC2 — Deterministic SQL failure-clustering fold surfaces recurring engineering failures with contrastive run refs
- [ ] AC3 — SIM writeback and failure clustering degrade safely when optional tables or matches are absent

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Chosen approach: Place the bounded SQL query in packages/domain/src/analytics/failure-clusters.ts (respecting ADR-011 domain-owns-SQL boundary, explicit time-window predicates and LIMIT caps so 10+ GB spur.db stays fast), surface it on the HistoryAnalyzeArtifact, and reuse packages/app/src/evolution/cross-project-aggregator.ts signal structures to emit local rule-trace / decision-reliability proposals via EvolutionService.ingestProposals.
- Rejected alternatives: Unbounded full-table scans across all historical messages (unacceptable latency on 10 GB SQLite DB); LLM-only log scraping (misses structured rule_eval_runs and decision_logs tables).
- Invariants: Missing tables or empty windows return failureClusters: []; redacted excerpts only; zero new top-level CLI nouns (ADR-130).
- Key surfaces: packages/domain/src/analytics/failure-clusters.ts, packages/domain/src/analytics/artifact.ts, packages/app/src/services/history-service.ts, packages/app/src/evolution/cross-project-aggregator.ts, config/workflows/history-anatomy.yaml, plugins/sp/skills/history-anatomy/references/report-contract.md.

### Plan

1. Write failing DAO/analytics tests in packages/domain/tests/analytics/failure-clusters.test.ts (time window bounds, error-signature clustering, contrastive passing run refs, empty/missing-table fallback) and app adapter tests for projects signals -> evolutionProposalInputSchema ingestion.
2. Implement failure-clusters fold in packages/domain/src/analytics/ and wire it into HistoryAnalyzeArtifact + history-service.
3. Implement local projects-signals -> EvolutionService ingestion adapter and wire it into the daily improvement-review pipeline.
4. Verify tests, lint, typecheck, and query runtime against real spur.db window.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
