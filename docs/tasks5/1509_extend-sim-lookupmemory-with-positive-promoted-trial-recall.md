---
schema_version: 1
name: Extend SIM lookupMemory with positive promoted-trial recall
status: todo
template: standard
created_at: 2026-12-02T05:25:18.701Z
updated_at: "2026-12-02T05:32:16.152Z"

tags: ["rsi", "sim"]
ac_altitude: graduating
ac_numbering: task-local
feature_id: I625
estimate_hours: 3
---

## 1509. Extend SIM lookupMemory with positive promoted-trial recall

### Background

Follow-up from reviewing **Harness²: Recursive Agent Harnessing for an Open World** (arXiv:2610.14224, Google Cloud AI Research & Northwestern University, Oct 2026; popularized in *"Forget Harness Agent. Recursive Agent Harness² 10x Better"*, Data Science Collective / Medium) against Spur's shipped RSI stack (`I621`–`I624`).

Spur already implements deterministic worktree isolation, Pareto promotion, Tier 0–3 blast-radius policy, Canary Watch rollback, and cross-project failure aggregation. However, Self-Improvement Memory (SIM) in `EvolutionService.lookupMemory` (`packages/app/src/services/evolution-service.ts:99-105`) currently returns **only negative trials** (`rejected` / `reverted` / `error`) and active cooldowns. Promoted and PR-opened trials (`outcome IN ('promoted', 'pr-opened')`) and their `measured_delta_json` are already persisted in `evolution_trials` (`drizzle/0059_spur_cli_evolution_ledger.sql`), yet are never queried or fed back to `sp:spur-doctor` or the GEPA skill optimizer (`buildGepaSkillPrompt`).

Harness²'s ablation studies showed that removing persistent positive + conditional experience recall (`EXPERIENCE.md`) drops benchmark performance (~3.1 pts). Surfacing positive promoted trials through Spur's existing SQLite SIM seam closes this gap with zero new files, zero schema migrations, and zero new CLI nouns.

**Trigger condition:** Implement once live `/sp:dev-rsi` cycles have accumulated real promoted/PR-opened trials (≥3–5 rows in `evolution_trials`) so positive recall can be validated against real ledger data.

### Requirements

- [ ] R1. Add `POSITIVE_TRIAL_OUTCOMES` (`['promoted', 'pr-opened']`), `EvolutionPositiveTrial` (joining `evolution_trials` to `evolution_proposals` with `source`, `finding_key`, `target_surface`, `target_path`, `hypothesis`, `measured_delta_json`, `outcome`, `created_at`), and `EvolutionTrialDao.listPositive(query)` in `packages/domain/src/dao/evolution-trial-dao.ts`, tolerating missing tables like `listNegative`.
- [ ] R2. Extend `EvolutionMemoryResult` and `EvolutionService.lookupMemory` (`packages/app/src/services/evolution-service.ts`) to return `positiveTrials: EvolutionPositiveTrial[]` alongside `negativeTrials`, `cooldowns`, `cooldownActive`, and `cooldownUntil`, preserving all existing negative-suppression and cooldown semantics unchanged.
- [ ] R3. Surface `positiveTrials` in `spur workflow memory` (`apps/cli/src/commands/workflow/evolution.ts`) in both `--json` output (additive field on the existing object) and human-readable output, without adding new CLI nouns or breaking existing flags (`--finding-key`, `--target`, `--limit`, `--json`, `--json-envelope`).
- [ ] R4. Extend `GepaSkillMemory` (formerly `GepaNegativeMemory`) and `buildGepaSkillPrompt` (`packages/app/src/evolution/gepa-skill-optimizer.ts`) plus its production wiring (`packages/app/src/evolution/production-deps.ts`) to include bounded recent positive promoted hypotheses and measured deltas (when present) as prior-success guidance alongside prior rejected hypotheses.
- [ ] R5. Update `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-cli/references/workflows.md`, and `docs/design/rsi-proposal-queue-and-sim.md` to document `positiveTrials[]` in `spur workflow memory --json` and instruct `spur-doctor` to use promoted-trial patterns when drafting new proposals.
- [ ] R6. Add/update unit tests across `packages/domain`, `packages/app`, and `apps/cli` covering `listPositive`, `lookupMemory` (empty DB, mixed positive/negative trials, `findingKey`/`targetPath`/`limit` filters), CLI JSON/human output, and GEPA prompt rendering with and without positive trials.

### Acceptance Criteria

```gherkin
Feature: Positive promoted-trial recall in SIM lookupMemory

  Scenario: AC1 — DAO lists promoted and pr-opened trials newest first with optional filters (req: R1, R6)
    Given a migrated SQLite database containing evolution_proposals and mixed promoted, pr-opened, rejected, and reverted evolution_trials
    When EvolutionTrialDao.listPositive is called with optional findingKey, targetPath, and limit filters
    Then only rows with outcome in ('promoted', 'pr-opened') are returned newest first with joined proposal metadata and measured_delta_json
    And missing evolution tables return an empty array without throwing

  Scenario: AC2 — EvolutionService.lookupMemory returns positiveTrials without altering negative suppression (req: R2, R6)
    Given proposals with both promoted and rejected/reverted trials in the ledger
    When EvolutionService.lookupMemory is called
    Then the result includes positiveTrials alongside negativeTrials, cooldowns, cooldownActive, and cooldownUntil
    And ingestProposals continues to suppress only cooldown-active and repeated-negative hypotheses identically to before

  Scenario: AC3 — spur workflow memory exposes positiveTrials in JSON and human output (req: R3, R6)
    Given recorded promoted and rejected trials in .spur/spur.db
    When spur workflow memory --json is executed
    Then the JSON payload includes positiveTrials alongside negativeTrials, cooldowns, cooldownActive, and cooldownUntil
    And human output prints promoted trials cleanly without adding any new CLI noun or breaking existing flags

  Scenario: AC4 — GEPA skill optimizer injects bounded positive trial guidance when available (req: R4, R6)
    Given SIM memory containing prior promoted hypotheses with measured deltas and prior rejected hypotheses
    When buildGepaSkillPrompt constructs the reflective mutation prompt
    Then the prompt includes a bounded section of prior promoted patterns alongside the prior rejected hypotheses section
    And when positiveTrials is empty, the prompt remains valid and preserves existing negative-memory constraints

  Scenario: AC5 — Skill, CLI reference, and RSI design docs stay synchronized with the SIM contract (req: R5)
    Given the updated positiveTrials field in EvolutionMemoryResult and spur workflow memory
    When plugins/sp/skills/spur-doctor/SKILL.md, plugins/sp/skills/spur-cli/references/workflows.md, and docs/design/rsi-proposal-queue-and-sim.md are inspected
    Then all three document positiveTrials[] and how spur-doctor consumes promoted-trial evidence
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

#### Chosen Approach

Extend the existing SQLite SIM seam additively rather than introducing a separate `EXPERIENCE.md` artifact or meta-reflector agent:

1. **Domain (`packages/domain/src/dao/evolution-trial-dao.ts`):**
   - Export `POSITIVE_TRIAL_OUTCOMES = ['promoted', 'pr-opened'] as const` and `EvolutionPositiveTrial` (mirroring `EvolutionNegativeTrial` without `negative_root_cause`).
   - Add `listPositive(query?: EvolutionPositiveTrialQuery)` joining `evolution_trials t` with `evolution_proposals p` filtered by `t.outcome IN ('promoted', 'pr-opened')`, optional `findingKey` / `targetPath` / `targetSurface`, ordered by `t.created_at DESC, t.id DESC`, bounded by `limit`.
   - Zero schema changes: `evolution_trials` already stores `outcome` and `measured_delta_json`.
2. **Application Service (`packages/app/src/services/evolution-service.ts`):**
   - Add `positiveTrials: EvolutionPositiveTrial[]` to `EvolutionMemoryResult`.
   - Populate `positiveTrials` in `lookupMemory` using the same `findingKey`, `targetPath`, and `limit` query parameters.
   - Keep `suppressionReason` strictly dependent on `negativeTrials` and `cooldowns` (positive trials never block future proposals).
3. **CLI (`apps/cli/src/commands/workflow/evolution.ts`):**
   - `spur workflow memory --json` automatically returns the additive `positiveTrials` array.
   - In non-JSON mode, print a concise section/lines for `memory.positiveTrials` (timestamp, outcome, findingKey → targetPath, compact summary).
4. **GEPA Optimizer (`packages/app/src/evolution/gepa-skill-optimizer.ts` & `production-deps.ts`):**
   - Keep `GepaNegativeMemory` as a compatible type alias or optional `positiveTrials?: readonly { hypothesis: string; measuredDeltaJson?: string; targetPath?: string }[]` so existing callers and tests stay backward-compatible.
   - Cap injected positive examples (e.g., top 5 newest) in `buildGepaSkillPrompt` to avoid prompt bloat and respect the existing overfit guard.
   - Wire `production-deps.ts` (`optimizeSkill` caller) to pass recent `positiveTrials` (e.g., scoped by `targetPath` or `targetSurface: 'skill'`) from `evolution.lookupMemory`.
5. **Docs & Skills:**
   - Update `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-cli/references/workflows.md`, and `docs/design/rsi-proposal-queue-and-sim.md`.

#### Tradeoffs & Deferred Scope

- **No `EXPERIENCE.md` file:** SQLite (`evolution_trials`) is already Spur's authoritative, queryable ledger; adding a separate prose file would create drift and violate single-source-of-truth.
- **No online per-task recursion / LLM behavioral contrast / candidate composition:** Explicitly out of scope; Spur retains deterministic Pareto + holdout + Canary Watch gating and bounded offline `rsi-loop.yaml`.
- **No scoped `invariant` vs. `domain-specific` editor split yet:** Deferred until live `rsi-loop` receipts show generic GEPA mutations conflating project-local and shared skill edits.

### Plan

1. Add `POSITIVE_TRIAL_OUTCOMES`, `EvolutionPositiveTrial`, `EvolutionPositiveTrialQuery`, and `EvolutionTrialDao.listPositive` in `packages/domain/src/dao/evolution-trial-dao.ts`, re-export from `packages/domain/src/dao/index.ts`, and add DAO unit tests in `packages/domain/tests/dao/evolution-trial-dao.test.ts`.
2. Extend `EvolutionMemoryResult` and `EvolutionService.lookupMemory` in `packages/app/src/services/evolution-service.ts` to populate `positiveTrials` via `this.deps.trials.listPositive(...)` without changing `suppressionReason`; update `packages/app/tests/services/evolution-service.test.ts`.
3. Update `spur workflow memory` in `apps/cli/src/commands/workflow/evolution.ts` (lines 175–219) to emit `positiveTrials` in `--json` and human output; update `apps/cli/tests/commands/workflow/evolution.test.ts`.
4. Extend `GepaNegativeMemory` (or add optional `positiveTrials` on the memory input) and `buildGepaSkillPrompt` in `packages/app/src/evolution/gepa-skill-optimizer.ts` (lines 52–55, 119–148), cap injected positive examples at 5, wire `positiveTrials` in `packages/app/src/evolution/production-deps.ts` (lines 452–472), and update `packages/app/tests/evolution/gepa-skill-optimizer.test.ts`.
5. Sync `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-cli/references/workflows.md`, and `docs/design/rsi-proposal-queue-and-sim.md` with the `positiveTrials[]` contract.
6. Run targeted workspace tests (`packages/domain`, `packages/app`, `apps/cli`) and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Parent feature: `I625` (`docs/features/I625_rsi-follow-up-positive-promoted-trial-recall-in-sim.md`, under `I62`)
- External article: *"Forget Harness Agent. Recursive Agent Harness² 10x Better"* (Gao Dalie, Data Science Collective, Medium) — `https://medium.com/data-science-collective/forget-harness-agent-recursive-agent-harness%C2%B2-10x-better-f150c10ad683`
- Primary paper: **Harness²: Recursive Agent Harnessing for an Open World** — `https://arxiv.org/abs/2610.14224` (Google Cloud AI Research & Northwestern University, Oct 2026)
- Related Spur features (done): `I62`, `I622`, `I624`
- Owning design docs: `docs/design/rsi-proposal-queue-and-sim.md`, `docs/design/rsi-cross-project-compounding-and-gepa.md`
- Key source & test files:
  - `packages/domain/src/dao/evolution-trial-dao.ts` & `packages/domain/src/dao/index.ts`
  - `packages/domain/tests/dao/evolution-trial-dao.test.ts`
  - `packages/app/src/services/evolution-service.ts` & `packages/app/tests/services/evolution-service.test.ts`
  - `packages/app/src/evolution/gepa-skill-optimizer.ts` & `packages/app/tests/evolution/gepa-skill-optimizer.test.ts`
  - `packages/app/src/evolution/production-deps.ts` (lines 452–472)
  - `apps/cli/src/commands/workflow/evolution.ts` (lines 175–219) & `apps/cli/tests/commands/workflow/evolution.test.ts`
  - `plugins/sp/skills/spur-doctor/SKILL.md`
  - `plugins/sp/skills/spur-cli/references/workflows.md`

### History

- 2026-12-02T05:32:16.152Z backlog → todo (system)

