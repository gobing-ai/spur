---
schema_version: 1
name: Extend SIM lookupMemory with positive promoted-trial recall
status: done
template: standard
created_at: 2026-12-02T05:25:18.701Z
updated_at: "2026-12-02T06:49:50.150Z"

tags: ["rsi", "sim"]
ac_altitude: graduating
ac_numbering: task-local
feature_id: I625
estimate_hours: 3
done_forced: "false"
done_reason: unforced close
---

## 1509. Extend SIM lookupMemory with positive promoted-trial recall

### Background

Follow-up from reviewing **Harness²: Recursive Agent Harnessing for an Open World** (arXiv:2610.14224, Google Cloud AI Research & Northwestern University, Oct 2026; popularized in *"Forget Harness Agent. Recursive Agent Harness² 10x Better"*, Data Science Collective / Medium) against Spur's shipped RSI stack (`I621`–`I624`).

Spur already implements deterministic worktree isolation, Pareto promotion, Tier 0–3 blast-radius policy, Canary Watch rollback, and cross-project failure aggregation. However, Self-Improvement Memory (SIM) in `EvolutionService.lookupMemory` (`packages/app/src/services/evolution-service.ts:99-105`) currently returns **only negative trials** (`rejected` / `reverted` / `error`) and active cooldowns. Promoted and PR-opened trials (`outcome IN ('promoted', 'pr-opened')`) and their `measured_delta_json` are already persisted in `evolution_trials` (`drizzle/0059_spur_cli_evolution_ledger.sql`), yet are never queried or fed back to `sp:spur-doctor` or the GEPA skill optimizer (`buildGepaSkillPrompt`).

Harness²'s ablation studies showed that removing persistent positive + conditional experience recall (`EXPERIENCE.md`) drops benchmark performance (~3.1 pts). Surfacing positive promoted trials through Spur's existing SQLite SIM seam closes this gap with zero new files, zero schema migrations, and zero new CLI nouns.

**Trigger condition:** Implement once live `/sp:dev-rsi` cycles have accumulated real promoted/PR-opened trials (≥3–5 rows in `evolution_trials`) so positive recall can be validated against real ledger data.

### Requirements

- [x] R1. Add `POSITIVE_TRIAL_OUTCOMES` (`['promoted', 'pr-opened']`), `EvolutionPositiveTrial` (joining `evolution_trials` to `evolution_proposals` with `source`, `finding_key`, `target_surface`, `target_path`, `hypothesis`, `measured_delta_json`, `outcome`, `created_at`), and `EvolutionTrialDao.listPositive(query)` in `packages/domain/src/dao/evolution-trial-dao.ts`, tolerating missing tables like `listNegative`.
- [x] R2. Extend `EvolutionMemoryResult` and `EvolutionService.lookupMemory` (`packages/app/src/services/evolution-service.ts`) to return `positiveTrials: EvolutionPositiveTrial[]` alongside `negativeTrials`, `cooldowns`, `cooldownActive`, and `cooldownUntil`, preserving all existing negative-suppression and cooldown semantics unchanged.
- [x] R3. Surface `positiveTrials` in `spur workflow memory` (`apps/cli/src/commands/workflow/evolution.ts`) in both `--json` output (additive field on the existing object) and human-readable output, without adding new CLI nouns or breaking existing flags (`--finding-key`, `--target`, `--limit`, `--json`, `--json-envelope`).
- [x] R4. Extend `GepaSkillMemory` (formerly `GepaNegativeMemory`) and `buildGepaSkillPrompt` (`packages/app/src/evolution/gepa-skill-optimizer.ts`) plus its production wiring (`packages/app/src/evolution/production-deps.ts`) to include bounded recent positive promoted hypotheses and measured deltas (when present) as prior-success guidance alongside prior rejected hypotheses.
- [x] R5. Update `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-cli/references/workflows.md`, and `docs/design/rsi-proposal-queue-and-sim.md` to document `positiveTrials[]` in `spur workflow memory --json` and instruct `spur-doctor` to use promoted-trial patterns when drafting new proposals.
- [x] R6. Add/update unit tests across `packages/domain`, `packages/app`, and `apps/cli` covering `listPositive`, `lookupMemory` (empty DB, mixed positive/negative trials, `findingKey`/`targetPath`/`limit` filters), CLI JSON/human output, and GEPA prompt rendering with and without positive trials.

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

Additive positive-trial recall over the existing SQLite SIM seam — no schema change, no new noun.

| Change | Where |
| --- | --- |
| `POSITIVE_TRIAL_OUTCOMES = ['promoted','pr-opened']` | `packages/domain/src/dao/evolution-trial-dao.ts:11` |
| `EvolutionPositiveTrial` + `EvolutionPositiveTrialQuery` (no `negative_root_cause`) | `packages/domain/src/dao/evolution-trial-dao.ts:64` |
| `EvolutionTrialDao.listPositive` (join, `targetSurface` filter, newest first, missing-table tolerant) | `packages/domain/src/dao/evolution-trial-dao.ts:204` |
| Shared `outcome IN (…)` predicate behind both list verbs | `packages/domain/src/dao/evolution-trial-dao.ts:232` |
| DAO re-exports (`POSITIVE_TRIAL_OUTCOMES`, positive types) | `packages/domain/src/dao/index.ts:60` |
| `EvolutionMemoryResult.positiveTrials` | `packages/app/src/services/evolution-service.ts:102` |
| `lookupMemory` populates positives beside negatives; suppression path untouched | `packages/app/src/services/evolution-service.ts:196` |
| `GepaSkillMemory` (+ `GepaPositiveMemory`, `GepaNegativeMemory` alias) | `packages/app/src/evolution/gepa-skill-optimizer.ts:61` |
| Prompt renders a bounded (≤5) prior-success block with measured deltas | `packages/app/src/evolution/gepa-skill-optimizer.ts:147` |
| Production GEPA wiring passes promoted trials from `lookupMemory` | `packages/app/src/evolution/production-deps.ts:474` |
| `spur workflow memory` human output prints the promoted section | `apps/cli/src/commands/workflow/evolution.ts:217` |
| `--json` gains `positiveTrials` additively (same memory object) | `apps/cli/src/commands/workflow/evolution.ts:196` |
| `spur-doctor` reads promoted-trial evidence before proposing | `plugins/sp/skills/spur-doctor/SKILL.md:215` |
| CLI reference documents the widened SIM payload | `plugins/sp/skills/spur-cli/references/workflows.md:125` |
| RSI design doc owns the positive-recall contract | `docs/design/rsi-proposal-queue-and-sim.md:60` |

Why additive: `evolution_trials` already persists `outcome` and `measured_delta_json`, so positive
recall is a read over existing rows. Suppression stays driven by `negativeTrials` and cooldowns only
— a promoted hypothesis never blocks a follow-up proposal (asserted in the service test).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/domain/src/dao/evolution-trial-dao.ts:204` joins proposal metadata, filters positive outcomes, orders newest first and tolerates missing tables; exports at `packages/domain/src/dao/index.ts:61`. Fresh DAO tests: 8 pass, 0 fail. |
| R2 | MET | `packages/app/src/services/evolution-service.ts:196` recalls both outcome sets; suppression at `packages/app/src/services/evolution-service.ts:296` uses negatives and cooldowns. Fresh service tests plus same-target retry/filter probe passed. |
| R3 | MET | `apps/cli/src/commands/workflow/evolution.ts:194` JSON and `apps/cli/src/commands/workflow/evolution.ts:217` human output. CLI tests: 13 pass, 0 fail; source CLI workflow memory --json --limit 1 exited 0 and exposed all five fields. |
| R4 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:147` caps positives at five; compatibility alias at `packages/app/src/evolution/gepa-skill-optimizer.ts:68`; production mapping at `packages/app/src/evolution/production-deps.ts:474`. Fresh optimizer tests passed. |
| R5 | MET | `plugins/sp/skills/spur-doctor/SKILL.md:215`, `plugins/sp/skills/spur-cli/references/workflows.md:125`, `docs/design/rsi-proposal-queue-and-sim.md:60` document recall and consumer behavior. Fresh plugin structure/parity tests: 139 pass, 0 fail. |
| R6 | MET | Fresh workspace test commands: domain DAO suite 8 pass; app service/optimizer suites 25 pass; CLI evolution suite 13 pass. Repeatable same-target suppression/filter probe passed: local verify `.spur/run/1509-recall-probe.ts` line 1-35, result `.spur/run/1509-recall-probe.json` line 1. Refreshed answer `.spur/run/1509-verify-answer.txt` and CLI-derived `.spur/run/1509-verdict.json` contain the complete per-requirement and AC evidence. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — DAO lists promoted and pr-opened trials newest first with optional filters | MET | test | `packages/domain/tests/dao/evolution-trial-dao.test.ts:149` and missing-table case at `packages/domain/tests/dao/evolution-trial-dao.test.ts:203`; bun test tests/dao/evolution-trial-dao.test.ts inside packages/domain: 8 pass, 0 fail. |
| AC2 — EvolutionService.lookupMemory returns positiveTrials without altering negative suppression | MET | test | `packages/app/tests/services/evolution-service.test.ts:286`; bun test tests/services/evolution-service.test.ts tests/evolution/gepa-skill-optimizer.test.ts inside packages/app: 25 pass, 0 fail. Additional bun .spur/run/1509-recall-probe.ts exited 0, asserting same-target retry remains unsuppressed and key/path/limit filters work. |
| AC3 — spur workflow memory exposes positiveTrials in JSON and human output | MET | test | `apps/cli/tests/commands/workflow/evolution.test.ts:263`; bun test tests/commands/workflow/evolution.test.ts inside apps/cli: 13 pass, 0 fail. Source CLI workflow memory --json --limit 1 exited 0 with positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil. |
| AC4 — GEPA skill optimizer injects bounded positive trial guidance when available | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:264`; fresh app suite passed assertions for seven rows capped at five, measured deltas, retained negative guidance, and empty memory. |
| AC5 — Skill, CLI reference, and RSI design docs stay synchronized with the SIM contract | MET | command | bun test tests/skill-structure.test.ts tests/cli-surface-parity.test.ts inside plugins/sp: 139 pass, 0 fail. Inspected `plugins/sp/skills/spur-doctor/SKILL.md:215`, `plugins/sp/skills/spur-cli/references/workflows.md:125`, `docs/design/rsi-proposal-queue-and-sim.md:60`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1509
**Scope:** uncommitted worktree diff (`git status`: 15 files — 6 source, 5 test, 3 skill/reference docs, 1 design doc, 1 task file)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition |
|---|----------|-----------|---------|----------|-------------|
| 1 | P3 (minor) | usability | Class sweep of the R5 doc edit: two more SIM surfaces still describe the read as negative-only — the `memory` subcommand summary row, the `--json` field enumeration and the prose paragraph all omit `positiveTrials` | `docs/help/cmd_workflow.md:25,527,529-533`; `docs/help2/workflow.md:305-306` | DEFER(docs-only, zero behaviour drift, both files outside R5's three named surfaces and outside this stage's write scope) |
| 2 | P3 (minor) | correctness | The AC2 anti-leak assertion re-proposes the promoted hypothesis on `gate-red:0042` / `gate-x.ts` while the promoted row lives on `gate-red:0099` / the skill path, so a same-target leak of positive rows into suppression would still pass; the shipped path is clean — `suppressionReason` reads only `listNegative` | `packages/app/tests/services/evolution-service.test.ts:309-314`; `packages/app/src/services/evolution-service.ts:296-315` | DEFER(test-rigor only, no behaviour defect; same-target variant carried to the next test sweep) |
| 3 | P4 (advisory) | usability | Human output prints a `promoted (2)` header over `pr-opened` rows and appends the raw delta JSON unlabelled (probe line: `... hoist the eval gate {}`); the GEPA prompt instead renders `(measured delta: …)` and drops an empty delta | `apps/cli/src/commands/workflow/evolution.ts:217-222` | ACCEPTED |
| 4 | P4 (advisory) | efficiency | `suppressionReason` reaches `lookupMemory`, so every ingested proposal now also runs one bounded `listPositive` SELECT whose rows it never reads — one extra query per item on the ingest path | `packages/app/src/services/evolution-service.ts:295-315` | ACCEPTED |
| 5 | P4 (advisory) | usability | `--json-envelope` alone still returns human text for `spur workflow memory` (JSON is gated on `--json`); pre-existing and unchanged here, so R3's "no flag broken" holds as "behaves as before" | `apps/cli/src/commands/workflow/evolution.ts:194-197` | ACCEPTED |
| 6 | P4 (advisory) | — | `### Testing` still holds its placeholder comment and R1-R6 are unticked; the pipeline's record step owns both and its boxes follow this verdict | `docs/tasks5/1509_extend-sim-lookupmemory-with-positive-promoted-trial-recall.md:143-149` | ACCEPTED |
| 7 | P4 (advisory) | correctness | Positive recall has so far only met fixture ledgers: this worktree's `.spur/spur.db` answers `select outcome, count(*) from evolution_trials` with `[]`, so the background "3-5 real promoted rows" trigger is still unproven against live `/sp:dev-rsi` output | `packages/app/src/evolution/production-deps.ts:452-479` (production scoping) | ACCEPTED |

No open P1/P2/P3 row: findings 1-2 are DEFER-ed wrap residuals, 3-7 are accepted observations.

##### Verification re-run (fresh, this review)

- `(cd packages/domain && bun test tests/dao/evolution-trial-dao.test.ts)` → 8 pass / 0 fail, including `AC1 (1509)`
- `(cd packages/app && bun test tests/services/evolution-service.test.ts tests/evolution/gepa-skill-optimizer.test.ts)` → 25 pass / 0 fail, including `AC2 (1509)` and `AC4 (1509)`
- `(cd apps/cli && bun test tests/commands/workflow/evolution.test.ts)` → 13 pass / 0 fail, including `AC3 (1509)`
- `bun run typecheck` in `packages/domain`, `packages/app` and `apps/cli` → clean (`tsc --noEmit`, no diagnostics)
- `bunx biome check` over the 11 changed TS files → "Checked 11 files in 21ms. No fixes applied."
- `(cd apps/cli && bun test tests/spur-cli-parity.test.ts)` → 10 pass / 0 fail; `(cd plugins/sp && bun test tests/cli-surface-parity.test.ts)` → 34 pass / 0 fail; `(cd plugins/sp && bun test tests/skill-structure.test.ts)` → 105 pass / 0 fail
- Prompt probe (`buildGepaSkillPrompt`, 2 positives then 0): bounded block renders `(measured delta: …)`, and the empty case stays valid with `(none)` plus the unchanged constraints
- CLI probe after recording `promoted`, `pr-opened` and `rejected` trials: `spur workflow memory --json` keys are `positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil`

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/domain/src/dao/evolution-trial-dao.ts:11` `POSITIVE_TRIAL_OUTCOMES`; `:64` `EvolutionPositiveTrial`; `:79` query type; `:204` `listPositive` (join, newest first, `targetSurface` filter, `isMissingTable` tolerance at `:221`); shared predicate `:227-242`; re-exports `packages/domain/src/dao/index.ts:61-69` |
| R2 | MET | `packages/app/src/services/evolution-service.ts:102` `positiveTrials` on the result; `:196-200` populated beside negatives in one `Promise.all`; `:218` returned; `listNegative` keeps identical SQL through the shared `outcomeFilter` (`packages/domain/src/dao/evolution-trial-dao.ts:178-190`, `:227-242`), and `suppressionReason` still reads negatives only (`:296-315`) |
| R3 | MET | `apps/cli/src/commands/workflow/evolution.ts:194-197` — `--json` emits the same memory object via `toEnvelopeJson`, so `positiveTrials` is additive; `:217-222` human section; probe keys `positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil`; no new noun, no flag changed |
| R4 | MET | `packages/app/src/evolution/gepa-skill-optimizer.ts:53` `GepaPositiveMemory`; `:61-68` `GepaSkillMemory` plus the `GepaNegativeMemory` alias; `:130` cap of 5; `:147-150` prompt block; `:172-181` `renderPositive`; `packages/app/src/evolution/production-deps.ts:452-457` scoped `lookupMemory` and `:471-479` wiring |
| R5 | MET | `plugins/sp/skills/spur-doctor/SKILL.md:214-220`; `plugins/sp/skills/spur-cli/references/workflows.md:125`; `docs/design/rsi-proposal-queue-and-sim.md:58-64,81` — all three name `positiveTrials[]`, and the doctor is told to build on promoted evidence |
| R6 | MET | `packages/domain/tests/dao/evolution-trial-dao.test.ts:149-203`; `packages/app/tests/services/evolution-service.test.ts:286-317`; `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:264-291`; `apps/cli/tests/commands/workflow/evolution.test.ts:263-310` — 46 targeted tests green this review |

##### Acceptance Criteria

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — DAO lists promoted and pr-opened trials newest first with optional filters | MET | test | `packages/domain/tests/dao/evolution-trial-dao.test.ts:149` — promoted and pr-opened newest first without `negative_root_cause`, `findingKey` / `targetPath` / `targetSurface` / `limit` filters, missing-table read at `:203` |
| AC2 — EvolutionService.lookupMemory returns positiveTrials without altering negative suppression | MET | test | `packages/app/tests/services/evolution-service.test.ts:286` — positives beside negatives and cooldowns, keyed and unkeyed; the pre-existing `sim-cooldown` / `sim-repeat-negative` tests still pass |
| AC3 — spur workflow memory exposes positiveTrials in JSON and human output | MET | test | `apps/cli/tests/commands/workflow/evolution.test.ts:263` — JSON `positiveTrials[0]` carries outcome, hypothesis and `measured_delta_json`; human output prints `promoted (1)` plus the delta; empty-ledger payload at `:62` |
| AC4 — GEPA skill optimizer injects bounded positive trial guidance when available | MET | test | `packages/app/tests/evolution/gepa-skill-optimizer.test.ts:264` — 7 positives capped at 5, deltas rendered, negative block and constraints unchanged, empty case renders `(none)` |
| AC5 — Skill, CLI reference, and RSI design docs stay synchronized with the SIM contract | MET | command | `(cd plugins/sp && bun test tests/skill-structure.test.ts)` 105 pass / 0 fail, plus the three-surface read cited under R5 |

**Next:** carry the two DEFER-ed P3s (help-doc surface sweep and the same-target suppression test) into the next docs/test pass; no shipped contract change is needed.

Verdict: PASS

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
- 2026-12-02T06:22:58.588Z todo → wip (system)
- 2026-12-02T06:34:09.457Z wip → testing (system)
- 2026-12-02T06:34:18.713Z testing → done (system)

