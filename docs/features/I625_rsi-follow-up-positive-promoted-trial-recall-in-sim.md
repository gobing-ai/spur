---
schema_version: 1
id: "I625"
name: "RSI Follow-up: Positive Promoted-Trial Recall in SIM"
status: done
priority: P2
tags: []
created_at: "2026-12-02T05:31:29.759Z"
updated_at: "2026-12-15T06:24:35.786Z"
---

# I625: RSI Follow-up: Positive Promoted-Trial Recall in SIM

## Goal

Extend Spur's Self-Improvement Memory (SIM) from negative-only avoidance (`rejected`/`reverted`/`error` trials and cooldowns) to **positive + negative trial recall** by querying already-persisted promoted and PR-opened trials (`evolution_trials.outcome IN ('promoted', 'pr-opened')`) and surfacing them through `EvolutionService.lookupMemory`, `spur workflow memory --json`, `sp:spur-doctor`, and the GEPA skill optimizer (`buildGepaSkillPrompt`).

Motivated by the Harness² evaluation ([arXiv:2610.14224](https://arxiv.org/abs/2610.14224)), which demonstrated that persistent positive + conditional experience recall materially improves recursive harness refinement, while keeping Spur's deterministic Pareto + holdout + Canary Watch gates, SQLite single-source-of-truth ledger, and zero-new-CLI-noun invariant intact.

## Scope

### In Scope
- Domain DAO (`packages/domain/src/dao/evolution-trial-dao.ts` and `packages/domain/src/dao/index.ts`): `POSITIVE_TRIAL_OUTCOMES` (`['promoted', 'pr-opened']`), `EvolutionPositiveTrial`, and `EvolutionTrialDao.listPositive(query)` with optional `findingKey`, `targetPath`, and `limit` filters and missing-table tolerance.
- Application service (`packages/app/src/services/evolution-service.ts`): additive `positiveTrials` field on `EvolutionMemoryResult` populated by `EvolutionService.lookupMemory`, preserving all negative-trial suppression and cooldown semantics.
- CLI (`apps/cli/src/commands/workflow/evolution.ts`): surface `positiveTrials` in `spur workflow memory` (`--json` and human output) with zero new top-level nouns or breaking flag changes.
- GEPA skill optimizer (`packages/app/src/evolution/gepa-skill-optimizer.ts` and `packages/app/src/evolution/production-deps.ts`): pass bounded recent `positiveTrials` into `buildGepaSkillPrompt` alongside rejected hypotheses.
- Documentation & skill sync: `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-cli/references/workflows.md`, and `docs/design/rsi-proposal-queue-and-sim.md`, plus unit tests across domain, app, and CLI.

### Out of Scope
- Any SQLite schema migration or separate `EXPERIENCE.md` prose store (`evolution_trials` already persists promoted/PR-opened outcomes and `measured_delta_json`).
- Any new top-level CLI noun (ADR-130).
- Online per-task recursion, LLM-judged behavioral contrast gating, or multi-candidate LLM diff composition.
- Scoped `invariant` vs. `domain-specific` editor role splitting (deferred until live `rsi-loop` receipts show generic GEPA mutations conflating project-local and shared edits).

## Acceptance Criteria

```gherkin
Feature: I625 — RSI Follow-up: Positive Promoted-Trial Recall in SIM

  @core
  Scenario: AC1 — DAO lists promoted and pr-opened trials newest first with optional filters
    Given a migrated SQLite database containing evolution_proposals and mixed promoted, pr-opened, rejected, and reverted evolution_trials
    When EvolutionTrialDao.listPositive is called with optional findingKey, targetPath, and limit filters
    Then only rows with outcome in ('promoted', 'pr-opened') are returned newest first with joined proposal metadata and measured_delta_json
    And missing evolution tables return an empty array without throwing

  @core
  Scenario: AC2 — EvolutionService.lookupMemory returns positiveTrials without altering negative suppression
    Given proposals with both promoted and rejected/reverted trials in the ledger
    When EvolutionService.lookupMemory is called
    Then the result includes positiveTrials alongside negativeTrials, cooldowns, cooldownActive, and cooldownUntil
    And ingestProposals continues to suppress only cooldown-active and repeated-negative hypotheses identically to before

  @core
  Scenario: AC3 — spur workflow memory exposes positiveTrials in JSON and human output
    Given recorded promoted and rejected trials in .spur/spur.db
    When spur workflow memory --json is executed
    Then the JSON payload includes positiveTrials alongside negativeTrials, cooldowns, cooldownActive, and cooldownUntil
    And human output prints promoted trials cleanly without adding any new CLI noun or breaking existing flags

  @core
  Scenario: AC4 — GEPA skill optimizer injects bounded positive trial guidance when available
    Given SIM memory containing prior promoted hypotheses with measured deltas and prior rejected hypotheses
    When buildGepaSkillPrompt constructs the reflective mutation prompt
    Then the prompt includes a bounded section of prior promoted patterns alongside the prior rejected hypotheses section
    And when positiveTrials is empty, the prompt remains valid and preserves existing negative-memory constraints

  @edge
  Scenario: AC5 — Skill, CLI reference, and RSI design docs stay synchronized with the SIM contract
    Given the updated positiveTrials field in EvolutionMemoryResult and spur workflow memory
    When plugins/sp/skills/spur-doctor/SKILL.md, plugins/sp/skills/spur-cli/references/workflows.md, and docs/design/rsi-proposal-queue-and-sim.md are inspected
    Then all three document positiveTrials[] and how spur-doctor consumes promoted-trial evidence
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1509 | Extend SIM lookupMemory with positive promoted-trial recall | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-02T06:34:17.890Z backlog → active (system)
- 2026-12-15T06:24:34.820Z active → verifying (system)
- 2026-12-15T06:24:35.786Z verifying → done (system)

