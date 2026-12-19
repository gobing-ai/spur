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
  - `outcome TEXT NOT NULL` (`'promoted' | 'pr-opened' | 'evaluating' | 'rejected' | 'reverted' | 'error'`); `evaluating` is the neutral intake outcome (task 1621) and stays out of both recall sets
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


## SIM feedback loop — review writeback and recurrence attribution (task 1621, feature I628)

**Review writeback (`EvolutionService.recordReviewTrialOnce`).** Improvement Review outcomes feed the
ledger receipt-first (the review receipt is persisted before any DB effect):

- **Rejected** review disposition → one `rejected` trial + `rejected` proposal status with a
  default 336-hour (14-day) cooldown, overrideable by the internal workflow var
  `reviewCooldownHours`. Deferred, stale and pending decisions never learn.
- **Applied direct effect** (certified: `result.status === 'passed'` and every approved check exit
  code 0) → one `promoted` trial; the proposal moves to `promoted` with its cooldown preserved.
- **Filed or linked task** → one neutral `evaluating` trial (intake, never a measured success);
  `evaluating` is excluded from `positiveTrials[]` / `negativeTrials[]` until real certification.
- Trial identity is deterministic — `evt_` + SHA-256 of `(reviewId, actionKey, disposition)` — so a
  repeated stage, a finalize replay or a cancelled/continued run can never duplicate a trial or
  extend a cooldown. Only the exact active proposal (`findActive(findingKey, targetPath)`) with a
  matching normalized hypothesis learns; anything else skips with a diagnostic.
  `measured_delta_json` carries `kind: 'review-effect-v1'` with the review/action/task/check
  evidence and `effectiveAt`. A missing/unmigrated DB or a failed write is an advisory
  `simDiagnostics` entry on the review result — the receipt stays authoritative.

**Daily observation ledger (`evolution_daily_observations`, migration 0067).** One immutable row per
validated daily history-anatomy publication: `day` (local calendar date), `time_zone`, the window
bounds, `report_digest`, `run_id`, `finding_keys_json` (sorted unique exact §4 finding keys — an
empty array is a real observed day; a missing row is unknown) and `recorded_at`. A cache-hit replay
with the same digest is a no-op; a later differing report for an already-observed day is a
diagnostic and never rewrites the day. Ad-hoc, provisional or unvalidated reports are ignored.

**7-day recurrence attribution (`EvolutionAttributionService`).** For every `promoted`
`review-effect-v1` trial whose application local day D is complete and inside D+7…D+14, compare the
finding's presence over the seven local days before D with the seven after it (D itself excluded)
once all 14 observations exist for one timezone. `post < pre` records one positive `promoted`
attribution trial; otherwise one negative `rejected` attribution trial (with a factual root cause).
Attribution preserves the proposal's status and cooldown — it is evidence, never an automatic
revert or new operator rejection. Trial identity is deterministic by the effect trial id; the
delta envelope is `kind: 'recurrence-v1'` with the bounds, counts, delta and source report digests.
Incomplete windows, zero baseline, mixed timezones, unmatched proposals or missing tables skip with
typed diagnostics. The pass runs as the `evolution.daily-attribution` action in
`history-anatomy.yaml`'s `publish` state (also on the cache-hit path) — deterministic, no LLM, no new
CLI verb, and never a publication gate.
