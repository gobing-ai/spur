---
kind: design
title: "RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory (feature I622)"
created_at: 2026-11-28
updated_at: 2026-12-01
related: [I6, I62, I621, I622, I623, I624, I625]
tags: [system, rsi, sim, sqlite, workflow, history, I622]
---

# RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory (feature I622)

**Area:** SQLite persistence (`evolution_proposals`, `evolution_trials`), Zod proposal contract, `EvolutionService` (dedupe + SIM positive/negative recall), dual Markdown+JSON proposal emission from `history-anatomy` and `sp:spur-doctor`, and flat `--json` CLI inspection/recording verbs under existing nouns.
**Program:** Parent feature **I62** (under **I6**), building on **I621** (Eval & Measurement Spine) and feeding **I623** (Worktree Ratchet & Canary Rollback) and **I624** (Cross-Project Compounding & GEPA Skill Tuning).
**Surface constraint:** Zero new top-level CLI nouns (ADR-130, A35 two-level conformance). Persistence lives in `.spur/spur.db` via `@gobing-ai/spur-domain` (ADR-011).

---

## 1. SQLite Schema & Domain DAOs (`drizzle/0059_spur_cli_evolution_ledger.sql`, `packages/domain`)

### 1.1 Tables
- **`evolution_proposals`**:
  - `id TEXT PRIMARY KEY` (UUID/ULID)
  - `source TEXT NOT NULL` (`'history-anatomy' | 'workflow-profile' | 'rule-trace' | 'decision-reliability' | 'spur-doctor' | 'canary-rollback' | 'cross-project-aggregator'`; the last is I624's aggregator)
  - `finding_key TEXT NOT NULL` (stable dedupe key)
  - `target_surface TEXT NOT NULL` (`'rule' | 'workflow' | 'decision' | 'skill' | 'budget' | 'code'`)
  - `target_path TEXT NOT NULL`
  - `autonomy_tier INTEGER NOT NULL` (`0 | 1 | 2 | 3`)
  - `hypothesis TEXT NOT NULL`
  - `expected_delta_json TEXT NOT NULL` (JSON object of expected metric deltas)
  - `status TEXT NOT NULL` (`'queued' | 'evaluating' | 'promoted' | 'pr-opened' | 'rejected' | 'reverted' | 'suppressed'`)
  - `cooldown_until TEXT` (RFC3339 or NULL)
  - `evidence_ref TEXT` (report path, run ID, or trace ref)
  - `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
  - Partial unique / lookup index on `(finding_key, target_path)` for active (`queued`, `evaluating`) proposals and index on `(target_path, cooldown_until)`.
- **`evolution_trials`**:
  - `id TEXT PRIMARY KEY`
  - `proposal_id TEXT NOT NULL REFERENCES evolution_proposals(id) ON DELETE CASCADE`
  - `run_id TEXT` (workflow/eval run ID when applicable)
  - `measured_delta_json TEXT NOT NULL`
  - `outcome TEXT NOT NULL` (`'promoted' | 'pr-opened' | 'rejected' | 'reverted' | 'error'`)
  - `negative_root_cause TEXT` (required when `outcome` is `'rejected' | 'reverted' | 'error'`)
  - `created_at TEXT NOT NULL`
  - Index on `(proposal_id, created_at DESC)`.

### 1.2 Domain Layer (`packages/domain`)
- Add `EvolutionProposalDao` and `EvolutionTrialDao` extending `BaseDao` from `@gobing-ai/ts-db`, as `InboxDao` does (`packages/domain/src/dao/inbox-dao.ts:237`). They use raw SQL like the other recent CLI-owned tables, so a Drizzle table definition is only needed if a DAO uses `BaseDao.query`/`EntityDao`. Row and insert interfaces live in the DAO files and are exported from `packages/domain/src/index.ts`.
- The DB enforces only `CHECK (autonomy_tier BETWEEN 0 AND 3)`, FK cascade, and a partial unique index on `(finding_key, target_path) WHERE status IN ('queued','evaluating')`. The enum columns are validated by TypeScript unions and Zod, because SQLite cannot alter a CHECK when later phases add values.
- Register `EVOLUTION_LEDGER_SCHEMA_SQL` as `0059_spur_cli_evolution_ledger` in `CLI_MIGRATIONS` (`packages/domain/src/migrations.ts`). Its SQL must byte-match `drizzle/0059_spur_cli_evolution_ledger.sql`, and it needs an index assertion in `packages/domain/tests/dao/migrations.test.ts`.

---

## 2. Application Service & SIM Lookup (`packages/app/src/services/evolution-service.ts`)

### 2.1 Fail-Closed Proposal Schema & Deduplication
- Zod schema `evolutionProposalInputSchema` validates every incoming proposal (`findingKey`, `targetSurface`, `targetPath`, `autonomyTier` in `0..3`, non-empty `hypothesis`, structured `expectedDelta`). Invalid payloads throw a typed `ValidationError` and write zero rows.
- Deduplication: on `ingestProposals(items)`, if an active (`queued` | `evaluating`) proposal already exists for `(findingKey, targetPath)`, update its `evidenceRef` / `updatedAt` in place rather than inserting a duplicate.

### 2.2 Self-Improvement Memory (SIM) Lookup
- `lookupMemory({ findingKey, targetPath, now, limit })` returns:
  - `positiveTrials[]`: prior `promoted` / `pr-opened` trials for the same `(findingKey, targetPath)` or `targetPath` with their `hypothesis`, `measuredDeltaJson`, and `targetPath` (task 1509). Prior-success recall, never suppression.
  - `negativeTrials[]`: prior `rejected` / `reverted` / `error` trials for the same `(findingKey, targetPath)` or `targetPath` with their `hypothesis`, `measuredDelta`, and `negativeRootCause`.
  - `cooldownActive: boolean` and `cooldownUntil: string | null`.
- `EvolutionTrialDao.listPositive(query)` is the read behind `positiveTrials[]`: `POSITIVE_TRIAL_OUTCOMES = ('promoted', 'pr-opened')`, newest first, optional `findingKey` / `targetPath` / `targetSurface` / `limit`, tolerant of a database without the evolution tables (mirroring `listNegative`).
- Consumers: `sp:spur-doctor` reads `positiveTrials[]` to build on what already won, and the GEPA skill optimizer injects up to five newest promoted hypotheses (with measured deltas) into its reflective prompt via `GepaSkillMemory.positiveTrials`.
- During `ingestProposals`, if `cooldownActive` is true OR an identical `(findingKey, targetPath, hypothesis)` was previously `rejected`/`reverted`, the proposal is rejected/suppressed with reason `'sim-cooldown'` or `'sim-repeat-negative'` unless `overrideHypothesis: true` is explicitly supplied with a distinct hypothesis. A promoted hypothesis never suppresses a follow-up proposal.

---

## 3. Dual Emission from `history-anatomy` and `sp:spur-doctor`

- **`config/workflows/history-anatomy.yaml`:** At the `enrich` / `publish` boundary, emit a sibling JSON proposal sidecar (`.spur/run/<runId>-anatomy-proposals.json`) alongside `docs/report/<date>-history-anatomy.md` and ingest it deterministically via the CLI verb into `evolution_proposals`.
- **`plugins/sp/skills/spur-doctor/SKILL.md`:** Update the reflection contract so `spur-doctor` queries SIM lookup first (passing positive and negative memory into its reflection context) and emits a structured JSON proposal payload matching `evolutionProposalInputSchema` alongside its 6-column Markdown table. Update `docs/design/spur-artifact-evolution.md` §5 to reflect the typed ledger seam (retiring the "no artifact store" restriction for proposals while keeping `spur-doctor` itself read-only — ingestion happens through the CLI).

---

## 4. CLI Surface (Zero New Top-Level Nouns — ADR-130 / A35)

Expose flat two-level verbs under existing `spur workflow` (or `spur history`) — recommended under **`spur workflow`** because proposals govern workflow/rule/decision/skill evolution and pair directly with `spur workflow eval` and `spur workflow promote-*`:
- `spur workflow proposals [--status <s...>] [--target <path>] [--json]` — list/inspect queued and historical proposals.
- `spur workflow proposal-ingest --file <json> [--json]` — validate, SIM-check, dedupe, and persist proposals from `history-anatomy` or `spur-doctor`.
- `spur workflow memory [--finding-key <k>] [--target <path>] [--json]` — query SIM `positiveTrials[]` (promoted/PR-opened) and `negativeTrials[]` plus active cooldowns (used by `spur-doctor`, `spur-composer`, the GEPA skill optimizer, and future `rsi-loop.yaml`).
- `spur workflow trial-record --proposal <id> --outcome <o> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--json]` — record an evaluation/canary trial and update proposal status + cooldown.

All four verbs follow A35 two-level `spur <noun> <verb>` conformance, emit `--json` (and `--json-envelope`), and add zero new top-level CLI nouns.

---

## 5. Seams for Follow-Up Phases (I623, I624)

- **I623 (Worktree Ratchet & Canary Rollback):** Pops highest-priority `queued` proposals via `spur workflow proposals --status queued --json`, checks `autonomyTier`, runs worktree eval (`I621`), and records promoted/rejected/reverted outcomes via `spur workflow trial-record`.
- **I624 (Cross-Project Compounding):** Queries `evolution_proposals` and `evolution_trials` across projects registered in `~/.config/spur/projects.json` via the gateway daemon.
