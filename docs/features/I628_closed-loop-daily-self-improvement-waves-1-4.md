---
schema_version: 1
id: "I628"
name: "Closed-Loop Daily Self-Improvement (Waves 1-4)"
status: done
priority: P2
tags: []
created_at: "2026-12-18T21:22:47.316Z"
updated_at: "2026-12-24T04:56:18.459Z"
---

# I628: Closed-Loop Daily Self-Improvement (Waves 1-4)

## Goal

Transform Spur's daily self-improvement pipeline from a write-only telemetry backlog into a reliable, closed-loop, operator-governed engineering improvement system that preserves Option A human approval (`executor=host`), grounds daily findings in real verifier failures, feeds operator decisions and post-fix outcomes back into Self-Improvement Memory (SIM), and bridges accepted Tier-2 skill/rule/workflow proposals to measured replay evaluation (`/sp:dev-improve`).

## Scope

**In scope:**
- Preserving Option A human approval in `improvement-review.yaml` (`executor=host`, no unattended direct mutation or auto-merge).
- Wave 1: Stabilizing `history-anatomy`'s deterministic arithmetic gate (`1e-4` non-integer tolerance, `## Positive patterns` coverage, inline backticked `calc:` extraction), feeding active queued `findingKey`s into `enrich`, and enforcing a non-empty §7 remediation vs. empty `anatomy-proposals.json` sidecar guard.
- Wave 2: Closing the SIM feedback loop by wiring `improvement-review` approve/reject/apply-direct/file-task outcomes into `evolution_proposals` and `evolution_trials` (with rejection cooldowns) plus a deterministic 7-day post-fix recurrence attribution check recording measured deltas as `positiveTrials`/`negativeTrials`.
- Wave 3: Multi-producer verifier-grounded signal funnel combining existing `spur projects signals` (`rule_eval_runs` errors and `decision_logs` reliability drops) with a deterministic SQL failure-clustering fold over `task_run_links`, `action_runs`, `rule_eval_runs`, and `history_tool_call` errors (with contrastive pass/fail run references) surfaced in `history-anatomy` JSON and daily improvement review.
- Wave 4: Bridging accepted Tier-2 `skill`/`rule`/`workflow` proposals in `improvement-review` `file-task` to `/sp:dev-improve` (`measured-improvement.yaml`) via a replay-eval contract skeleton referencing failing run IDs and `config/templates/pipeline-eval/` holdout fixtures.
- End-to-end Phase 1 Option A live verification on a complete 24h daily window.

**Out of scope:**
- Reviving the retired unattended `rsi-loop.yaml` / `gepa-skill-optimizer` / `ratchet-runner` mutation daemon (I626).
- Unattended auto-apply or auto-merge onto `main` or branches (Option B).
- New top-level public `spur` CLI nouns (ADR-130) or external SaaS observability backends.

**Daily improvement-review follow-up (2026-12-21, task 1663).** Enforce contract-aware interpretation of UTC bucket labels, count and telemetry semantics, verify existing-target ownership without discarding legitimate new-file proposals, and reconcile recurring findings against the filed tasks and native review/SIM receipts. Preserve exact operator decisions and Option A. Evidence: review `ir-d02fcae29e8856123a9f5cbf7` and the earlier December 19–20 pending review receipts.

## Acceptance Criteria

```gherkin
Feature: Closed-Loop Daily Self-Improvement (Waves 1-4)

  @core
  Scenario: R1 — Improvement review enforces Option A human approval across all waves
    # covers: I1
    Given a project with agent.fleet.enabled set to true and improvement-review.yaml declaring executor host
    When improvement-review.yaml is dispatched from daily-improvement-review or interactively
    Then the run preserves executor host without fleet override
    And no direct edit or task handoff is applied until an operator supplies explicit approval dispositions

  @core
  Scenario: R2 — History-anatomy arithmetic gate audits Findings and Positive patterns with 1e-4 tolerance and inline calc extraction
    # covers: I2
    Given a candidate history-anatomy Markdown report containing inline backticked calc assertions in Findings and Positive patterns
    When spur history anatomy-check runs against the candidate report
    Then non-integer calc ratios within 1e-4 relative tolerance pass while real arithmetic contradictions in either section fail
    And inline backticked calc expressions are extracted individually without trailing prose causing invalid-assertion errors

  @core
  Scenario: R3 — History-anatomy enrich receives active queued finding keys and flags non-empty remediations paired with an empty sidecar
    # covers: I2
    Given queued evolution_proposals exist in spur.db and a daily history-anatomy run executes enrich
    When enrich completes with section 7 remediation options carrying stable finding keys that are not suppressed by SIM
    Then active queued finding keys are supplied to enrich via a run-scoped snapshot for key reuse
    And an empty anatomy-proposals.json sidecar contradicting non-suppressed section 7 remediation options is surfaced as a structural guard finding without blocking report publication on missing sidecars

  @core
  Scenario: R4 — Improvement review writes approve, reject, apply-direct, and file-task outcomes back to SIM
    # covers: I3
    Given a prepared improvement-review receipt whose actions correspond to evolution_proposals in spur.db
    When the operator approves or rejects actions and improvement-review finalizes apply-direct or file-task
    Then rejected actions record an evolution_trials row with outcome rejected and activate a cooldown on the proposal
    And approved actions update matching evolution_proposals status to promoted or evaluating and record initial trial evidence

  @core
  Scenario: R5 — Deterministic 7-day post-fix recurrence check records positive or negative SIM trials
    # covers: I4
    Given an evolution_proposal promoted or applied between 7 and 14 days ago with a stable findingKey
    When the deterministic daily history-anatomy attribution pass runs over the completed 24h window
    Then it compares post-fix recurrence of that findingKey against the pre-fix baseline using SQLite data alone with zero LLM calls
    And it writes a measured_delta_json outcome row into evolution_trials classifying reduced recurrence as positive and persistent recurrence as negative

  @core
  Scenario: R6 — Multi-producer signal funnel feeds projects signals into daily improvement review
    # covers: I5
    Given spur projects signals detects active rule_eval_runs errors or unreliable decision_logs entries
    When the daily signal curation step runs before improvement-review
    Then eligible rule-error and decision-unreliable signals are normalized into evolutionProposalInputSchema items and ingested through EvolutionService
    And they appear alongside history-anatomy proposals in the daily improvement-review receipt

  @core
  Scenario: R7 — Deterministic SQL failure-clustering fold surfaces recurring engineering failures with contrastive run refs
    # covers: I6
    Given spur.db contains task_run_links, action_runs, rule_eval_runs, and history_tool_call records for a 24h window
    When spur history analyze computes the daily artifact
    Then a bounded deterministic SQL fold clusters recurring failures by error signature, owner surface, and tool or stage
    And each top failure cluster includes failing run IDs and contrastive passing run IDs when available in the window

  @core
  Scenario: R8 — Accepted Tier-2 skill, rule, and workflow tasks include a /sp:dev-improve replay-eval contract skeleton
    # covers: I7
    Given an operator approves a Tier-2 improvement-review action targeting a skill, rule, or workflow surface
    When improvement-review file-task creates the intake task via spur task create
    Then the created task body includes a valid measured-improvement contract skeleton referencing the evidence failing run IDs and config/templates/pipeline-eval holdout fixtures
    And no experiment is auto-executed until the operator explicitly invokes /sp:dev-improve

  @core
  Scenario: R9 — Phase 1 Option A daily loop completes end-to-end on a completed 24h window
    # covers: I8
    Given daily-improvement-review runs with date yesterday over a completed 24h local calendar day inside a bounded process group
    When history-anatomy publishes the validated report and dispatches improvement-review.yaml with --async --json
    Then the detached async worker survives parent process-group cleanup, writes a receipt under .spur/memory/improvement-reviews/, and pauses cleanly for operator review when proposals are present

  @edge
  Scenario: R10 — SIM writeback and failure clustering degrade safely when optional tables or matches are absent
    # covers: I3, I6
    Given a minimal project database lacking prior evolution_proposals matches or containing zero failures in the window
    When improvement-review finalizes or history analyze runs the failure-clustering fold
    Then improvement-review completes without error while skipping unmatched proposal updates
    And the failure-clustering fold emits an empty clusters array without crashing or scanning unbounded history

  @core
  Scenario: R11 — Daily review reconciles contract-aware findings with existing task lineage
    Given a closed local-day artifact with intentional UTC buckets explicit accounting and bounded telemetry gaps
    And prior review receipts containing repeated findings and stale or unresolved proposal targets
    When history anatomy validates the report and the existing improvement review workflow prepares task routes
    Then the report respects the owning history contracts and exposes unresolved evidence or target ownership
    And matching active tasks retain stable finding and target traceability without duplicate filings
    And native approval and SIM outcome handling preserve explicit fingerprint decisions freshness and pending states
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1622 | Wave 3: Add multi-producer verifier-grounded signal funnel and SQL failure-clustering fold | done |
| 1703 | Resolve low-severity code and design leftovers from the conflict audit | todo |
| 1663 | Make daily improvement review contract-aware and close recurring findings through task lineage | done |
| 1620 | Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E | done |
| 1621 | Wave 2: Close SIM feedback loop from improvement-review and 7-day recurrence attribution | done |
| 1623 | Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks | done |
| 1702 | Close feature verification receipts and parent status drift from the conflict audit | todo |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-18T23:31:41.014Z backlog → active (system)
- 2026-12-19T00:29:06.252Z active → verifying (system)
- 2026-12-19T00:41:36.309Z verifying → done (system)
- 2026-12-21T20:00:16.242Z done → active (system)
- 2026-12-24T04:56:14.893Z active → verifying (system)
- 2026-12-24T04:56:18.459Z verifying → done (system)

