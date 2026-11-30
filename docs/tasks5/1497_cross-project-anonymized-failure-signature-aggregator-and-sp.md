---
schema_version: 1
name: Cross-project anonymized failure-signature aggregator and spur projects signals verb
status: done
template: feature-impl
created_at: 2026-11-29T07:15:43.684Z
updated_at: "2026-11-30T16:17:47.315Z"
feature_id: I624
priority: P2
tags:
  - rsi
  - gateway
  - projects
  - I624
estimate_hours: 5

done_forced: "false"
done_reason: unforced close
---

## 1497. Cross-project anonymized failure-signature aggregator and spur projects signals verb

### Background

Feature I624 (RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning), design doc `docs/design/rsi-cross-project-compounding-and-gepa.md` §1. Enables local-first cross-project failure-signature aggregation across all local projects registered in `~/.config/spur/projects.json` without any cloud upload or new top-level CLI noun. Covers feature scenarios R1, R4, R5, and R6.

**Refine corrections (2026-11-29)**

- "Reuse the local project registry loader from `projects-summary.ts`" → `projects-summary.ts` collects a live HTTP health view (`collectProjectsView`, `fetch` to `/api/health`). It does not load the registry. The loader is `ProjectRegistry.list()` (`packages/app/src/services/project-registry.ts:125,318`), whose entries are `{ name, path, host, port }` (`~/.config/spur/projects.json`, 19 entries today) → use `ProjectRegistry`, keep entries whose `isLocalHost(host)` is true, and drop the rest with a `remote` skip reason.
- Project identity → names are not unique: the live registry lists `knowledge-kit` twice, plus six `kk-editor-project-*` entries → a project is identified by `realpath(path)`. Entries sharing a git root commit (`git rev-list --max-parents=0 HEAD`, i.e. clones or template copies) collapse into one for `projectCount`, so a copied repo cannot manufacture "cross-project" recurrence.
- "Open each `.spur/spur.db` read-only with a short busy timeout" → ts-db has no read-only open. `openExistingDb(url)` (`packages/domain/src/db.ts:50`) opens without migrating but read-write, creates a missing file, and sets no `busy_timeout` → check the file exists before opening (a missing DB means skip reason `missing`), issue only `SELECT`s, and close in `finally`. A `SQLITE_BUSY` error means skip reason `locked`. A true `mode=ro` open is a ts-db facade change, proposed separately rather than worked around here (AGENTS.md: fix facades upstream).
- Sources "`evolution_proposals`, `verified-outcome`, `rule_runs`, `decision_logs`" →
  - `rule_runs` holds only aggregate counts; per-rule rows are in `rule_eval_runs` (`rule_id`, `status ∈ done|failed|running`, `findings_json`; `drizzle/0002_spur_cli_rule_history.sql:25`).
  - `decision_logs.outcome` takes `accepted|fallback|rejected` (live DB).
  - `verified-outcome` is a per-project scalar rate (`deriveVerifiedOutcome`, needing `fs`/`cwd`/task corpus), not a signature.
  - `evolution_proposals` exists only in projects on a Spur build carrying I622 (1490).

  Resolution, v1 signature sources:
  - (a) `rule_eval_runs` with `status = 'failed'` (the rule itself broke) → `('rule-error', rule_id)`;
  - (b) `decision_logs` with fallback+rejected share ≥ 50% and n ≥ 5 per `decision_id` → `('decision-unreliable', decision_id)`;
  - (c) `evolution_proposals.finding_key` where the table exists → `('proposal', finding_key)`.

  A missing table skips that source for that project, with a per-source warning; it does not skip the project. Verified-outcome is reported per project as context only. Rule *findings* (a project violating a rule) are not signatures, because they say nothing about a rule defect.
- `unmigrated` → defined as `.spur/spur.db` lacking every source table. Partially migrated projects contribute what they have.
- Redaction → `redactAndBound(value, secrets, maxChars)` exists (`packages/app/src/observability/agent-execution.ts:437`) for configured secrets. Path redaction replaces the project's realpath with `<project>` and the home directory with `~`, and drops registry names from excerpts. `signatureKey = sha256(category + '\0' + artifactId)` over identifiers only, so it is stable across projects by construction.
- Upstream eligibility → an artifact id counts toward `projectCount ≥ 2` only if it resolves to a bundled artifact in the Spur source repo: a rule id through the rule catalog, a decision id under `config/decisions/`, a proposal target under `plugins/sp/` or `config/`. Project-local artifacts stay local even when ids collide.
- R3 `spur projects signals` → a **new public verb** under the existing `projects` noun (current verbs: add, remove, clean|refresh, list, start, stop). AGENTS.md public-surface consent applies, so the operator's consent is a gate to record before implementation, as was done for 1491. This task keeps it read-only. Ingesting into the ledger belongs to 1499's loop step.
- Feature R6 (single-project PR suppression) is enforced at the PR factory (1499). This task provides `crossProject: false` on single-project signatures → AC3 rescoped (AC5).

- **Operator decisions (2026-11-29):** (1) consent **granted** for the public verb `spur projects signals` (R6), read-only, under the existing `projects` noun; (2) the read-only DB workaround (`openExistingDb` with an existence check and SELECT-only access) is **approved**. A ts-db `readonly` open is a non-blocking follow-up.

### Requirements

- [x] R1. Implement `aggregateCrossProjectSignals(options)` in `packages/app/src/evolution/cross-project-aggregator.ts` reading local projects from `~/.config/spur/projects.json`, opening each `.spur/spur.db` read-only, extracting normalized failure signatures from `evolution_proposals`, `verified-outcome`, `rule_runs`, and `decision_logs`, and redacting absolute paths, repo names, and secrets before computing `signatureKey`.
- [x] R2. Flag only signatures recurring across `>= 2` distinct local projects (`minProjects`, default 2) as cross-project compounding candidates while keeping single-project signatures local; skip missing, locked, or unmigrated project DBs with structured `skippedProjects[]` warnings instead of failing.
- [x] R3. Expose `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` under existing `apps/cli/src/commands/projects.ts` (zero new top-level CLI nouns, zero external network calls).

- [x] R4. (Refine 2026-11-29, refines R1) `aggregateCrossProjectSignals({ registry, sourceRepoRoot, windowDays = 30, minProjects = 2, now, secrets })` returns:
  - `signals[]`: `{ signatureKey, category, artifactId, upstreamPath | null, projectCount, occurrences, firstSeen, lastSeen, crossProject, excerpts[] }`, with excerpts redacted and capped at 3 × 500 chars;
  - `skippedProjects[]`: `{ projectRef, reason: 'remote'|'missing'|'locked'|'unmigrated'|'error', detail }`;
  - `sourceWarnings[]`;
  - `projects[]`: `{ projectRef, verifiedRate | null }`.

  `projectRef` is a short hash of the realpath, never the name or path. Identity collapses by realpath, then by git root commit. Only `SELECT`s run, through `openExistingDb` after an existence check.
- [x] R5. (Refine 2026-11-29) `toUpstreamProposals(signals)` is a pure mapper. It emits an `evolutionProposalInputSchema` item only for `crossProject && upstreamPath`, with `source: 'cross-project-aggregator'`, `findingKey = signatureKey`, `targetPath = upstreamPath` and `evidenceRef = .spur/evolution/signals/<signatureKey>.json`. It needs the I622 source union extended with `'cross-project-aggregator'`. The tier is left to 1493's classifier.
- [x] R6. (Refine 2026-11-29, refines R3; consent-gated) `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` prints R4. It is read-only, makes no network calls, and exits 0 even when projects are skipped. It exits nonzero only when the registry is unreadable.

### Acceptance Criteria

- [x] AC1 — Gateway cross-project aggregator collects anonymized failure signatures across registered local projects
- [x] AC2 — Cross-project aggregator tolerates missing, unmigrated, or locked project databases
- [x] AC3 — Single-project failure signatures do not trigger upstream Tier-2 PRs
- [x] AC4 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

- [x] AC5 — (Refine 2026-11-29) Given three temp projects where two share a failed `rule_eval_runs` row for a bundled rule id, the signal has `projectCount: 2` and `crossProject: true`. A third project's unique decision signal has `crossProject: false`. No output contains a temp path, home path or registry name
- [x] AC6 — (Refine 2026-11-29) A registry with one missing DB, one DB without any source table, one remote entry and two healthy projects yields three `skippedProjects` entries with the matching reasons, and still aggregates the healthy two. Two entries that are clones (same root commit) count as one project

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T08:01:19.465Z

- **Signature sources (closed 2026-11-29):** rule evaluator failures, unreliable decisions, and proposal finding keys. Verified-outcome is context only. Why: those are the per-artifact failure records that exist in the schema.
- **Project identity (closed 2026-11-29):** realpath, collapsed by git root commit. Why: the registry has duplicate names and template copies.
- **Read-only open (closed 2026-11-29):** `openExistingDb` with an existence check and SELECT-only access; true `mode=ro` is proposed to ts-db. Why: there is no read-only facade today.
- **Ingestion owner (closed 2026-11-29):** 1499's loop step. Why: keeps the verb read-only.
- **`projects signals` verb (gate):** needs operator consent before implementation. Why: public-surface consent rule.

#### Q&A entry — 2026-11-29T08:08:04.675Z

- **`projects signals` verb (closed 2026-11-29):** operator consent granted; read-only. Supersedes the earlier "gate" entry.
- **ts-db read-only open (closed 2026-11-29):** workaround approved; the upstream facade fix is a follow-up, not a dependency.

### Design

- **Approach:** Reuse the local project registry loader from `packages/app/src/services/projects-summary.ts` and open each project SQLite DB read-only with a short busy timeout so aggregation never blocks active project writes.
- **Rejected alternative:** Pushing project telemetry into a central remote database — rejected as violating Spur's local-first principle.
- **Invariants:** Redaction runs before signature hashing and trace excerpt export; `projectCount < 2` never emits a cross-project upstream candidate.

- **Refine amendment (2026-11-29) — identifiers, not text:** signatures hash `(category, artifactId)` rather than normalized error text. Free-text normalization across repos is brittle and leaks content. Excerpts are evidence only and never feed the key.
- **Refine amendment (2026-11-29) — boundary:** this task reads and reports. Writes to `spur-new`'s ledger happen in 1499's loop step through `EvolutionService.ingestProposals`, so the verb stays side-effect free.
- **Test seams:** inject the registry (a fake list of temp dirs), `now` and the git root-commit resolver. Seed temp `.spur/spur.db` files with only the source tables each case needs.

### Plan

1. [x] Implement `packages/app/src/evolution/cross-project-aggregator.ts` with local registry traversal, read-only DB reads, redaction, signature grouping, and `skippedProjects[]` fault tolerance.
2. [x] Wire `spur projects signals --json` in `apps/cli/src/commands/projects.ts`.
3. [x] Add unit tests under `packages/app/tests/evolution/cross-project-aggregator.test.ts` covering >=2-project recurrence, single-project suppression, path/secret redaction, and missing/locked/unmigrated DB tolerance.

**Refine amendments (2026-11-29):**
1. [x] `cross-project-aggregator.ts` implements R4 (registry, identity collapse, per-source queries, redaction) and R5 (mapper).
2. [x] Extend the I622 proposal source union (already present in `evolution-service.ts`).
3. [x] After consent, add the `projects signals` verb (R6) in `apps/cli/src/commands/projects.ts` and a CLI test.
4. [x] Tests for AC5/AC6 under `packages/app/tests/evolution/`.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| [cross-project-aggregator.ts](file:///Users/robin/xprojects/spur-new-run-1497-9c4a/packages/app/src/evolution/cross-project-aggregator.ts) | 1-424 | Implemented `aggregateCrossProjectSignals` (local-host filtering, realpath + git root-commit identity collapse, `openExistingDb` SELECT-only reads, `rule_eval_runs`/`decision_logs`/`evolution_proposals` signature extraction, path/name/secret redaction, bundled catalog resolution) and `toUpstreamProposals` pure mapper. |
| [index.ts](file:///Users/robin/xprojects/spur-new-run-1497-9c4a/packages/app/src/index.ts) | 417-427 | Exported `aggregateCrossProjectSignals`, `toUpstreamProposals`, and related types from `@gobing-ai/spur-app`. |
| [projects.ts](file:///Users/robin/xprojects/spur-new-run-1497-9c4a/apps/cli/src/commands/projects.ts) | 5, 600-646 | Added `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` read-only CLI verb. |
| [cross-project-aggregator.test.ts](file:///Users/robin/xprojects/spur-new-run-1497-9c4a/packages/app/tests/evolution/cross-project-aggregator.test.ts) | 1-235 | Added unit tests covering AC5 (multi-project bundled rule recurrence, single-project suppression, redaction, `toUpstreamProposals`) and AC6 (missing/unmigrated/remote/locked skips, clone collapse). |
| [projects-signals.test.ts](file:///Users/robin/xprojects/spur-new-run-1497-9c4a/apps/cli/tests/commands/projects-signals.test.ts) | 1-65 | Added CLI tests for `spur projects signals --json` exit 0 with skipped projects and nonzero on invalid flags. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:336-577` aggregates rule/decision/proposal traces locally; `:252-254` and `:285-287` redact artifact IDs before hashing; `:219-249` redacts paths, registry names and secrets before excerpt export. |
| R2 | MET | `:547-574` flags only `upstreamPath && projectCount >= minProjects`; `:364-444` emits structured `skippedProjects[]` for remote/missing/locked/unmigrated/error instead of failing healthy aggregation. |
| R3 | MET | `apps/cli/src/commands/projects.ts:602-646` implements read-only `spur projects signals [--window-days] [--min-projects] [--json]` under the existing noun with no new top-level command. |
| R4 | MET | `:27-64` defines the exact result shape; `:285-312` groups occurrences/firstSeen/lastSeen and caps excerpts at three; `:578-588` sorts results deterministically. |
| R5 | MET | `:610-627` maps only `crossProject && upstreamPath` to the cross-project source, signature key, upstream target and `.spur/evolution/signals/<key>.json`; `cross-project-aggregator-branches.test.ts:90-154` covers every target surface. |
| R6 | MET | `:348-361` uses read-only `registry.peek()` and rejects unreadable registries. A SHA-256 comparison of `~/.config/spur/projects.json` before/after a real `spur projects signals` run was unchanged. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:96-169` proves two-project bundled rule recurrence, cross-project flagging and path/name/secret redaction. |
| AC2 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:171-235` covers missing, unmigrated, remote and locked DBs plus clone collapse; all five tests across both aggregator files pass. |
| AC3 | MET | test | `cross-project-aggregator-branches.test.ts:54-88` keeps a single-project decision local with zero upstream proposals; the multi-project eligibility tests separate bundled from local signatures. |
| AC4 | MET | test | `apps/cli/tests/commands/projects-signals.test.ts:22-65` passes JSON success and invalid-flag behavior; `spur projects signals --window-days 1 --min-projects 1 --json` returned 12 signals, 12 project contexts, 13 skips and one cross-project candidate with no registry mutation. |
| AC5 | MET | test | `cross-project-aggregator.test.ts:96-169` plus `cross-project-aggregator-branches.test.ts:157-214` prove recurrence and that paths, home, registry names and secrets are absent from output and signatures. |
| AC6 | MET | test | `cross-project-aggregator.test.ts:171-235` proves all three skip reasons and root-commit clone collapse; `cross-project-aggregator-branches.test.ts:157-214` additionally proves `peek()` is used instead of mutating `list()`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Findings

No P1–P3 findings. Read-only DB access uses `openExistingDb` after existence check with `finally` cleanup, redaction runs on paths/home/registry names/secrets before excerpt storage, and `raw-sql-only-in-domain`, `ts-db-only-in-domain`, `env-var-hygiene`, `sp-runtime-path`, and `no-direct-fs-io` rules all pass.

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:330` |
| R2 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:557` |
| R3 | MET | `apps/cli/src/commands/projects.ts:602` |
| R4 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:330` |
| R5 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:594` |
| R6 | MET | `apps/cli/src/commands/projects.ts:602` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | test+static-ref | `packages/app/tests/evolution/cross-project-aggregator.test.ts:96` |
| AC2 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:171` |
| AC3 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:144` |
| AC4 | MET | test+static-ref | `apps/cli/tests/commands/projects-signals.test.ts:40` |
| AC5 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:96` |
| AC6 | MET | test | `packages/app/tests/evolution/cross-project-aggregator.test.ts:171` |

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T03:41:09.141Z todo → wip (system)
- 2026-11-30T03:43:05.292Z wip → testing (system)
- 2026-11-30T03:43:09.419Z testing → done (system)

