---
schema_version: 1
name: Cross-project anonymized failure-signature aggregator and spur projects signals verb
status: todo
template: feature-impl
created_at: 2026-11-29T07:15:43.684Z
updated_at: "2026-11-29T08:08:04.676Z"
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

- [ ] R1. Implement `aggregateCrossProjectSignals(options)` in `packages/app/src/evolution/cross-project-aggregator.ts` reading local projects from `~/.config/spur/projects.json`, opening each `.spur/spur.db` read-only, extracting normalized failure signatures from `evolution_proposals`, `verified-outcome`, `rule_runs`, and `decision_logs`, and redacting absolute paths, repo names, and secrets before computing `signatureKey`.
- [ ] R2. Flag only signatures recurring across `>= 2` distinct local projects (`minProjects`, default 2) as cross-project compounding candidates while keeping single-project signatures local; skip missing, locked, or unmigrated project DBs with structured `skippedProjects[]` warnings instead of failing.
- [ ] R3. Expose `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` under existing `apps/cli/src/commands/projects.ts` (zero new top-level CLI nouns, zero external network calls).

- [ ] R4. (Refine 2026-11-29, refines R1) `aggregateCrossProjectSignals({ registry, sourceRepoRoot, windowDays = 30, minProjects = 2, now, secrets })` returns:
  - `signals[]`: `{ signatureKey, category, artifactId, upstreamPath | null, projectCount, occurrences, firstSeen, lastSeen, crossProject, excerpts[] }`, with excerpts redacted and capped at 3 × 500 chars;
  - `skippedProjects[]`: `{ projectRef, reason: 'remote'|'missing'|'locked'|'unmigrated'|'error', detail }`;
  - `sourceWarnings[]`;
  - `projects[]`: `{ projectRef, verifiedRate | null }`.

  `projectRef` is a short hash of the realpath, never the name or path. Identity collapses by realpath, then by git root commit. Only `SELECT`s run, through `openExistingDb` after an existence check.
- [ ] R5. (Refine 2026-11-29) `toUpstreamProposals(signals)` is a pure mapper. It emits an `evolutionProposalInputSchema` item only for `crossProject && upstreamPath`, with `source: 'cross-project-aggregator'`, `findingKey = signatureKey`, `targetPath = upstreamPath` and `evidenceRef = .spur/evolution/signals/<signatureKey>.json`. It needs the I622 source union extended with `'cross-project-aggregator'`. The tier is left to 1493's classifier.
- [ ] R6. (Refine 2026-11-29, refines R3; consent-gated) `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` prints R4. It is read-only, makes no network calls, and exits 0 even when projects are skipped. It exits nonzero only when the registry is unreadable.

### Acceptance Criteria

- [ ] AC1 — Gateway cross-project aggregator collects anonymized failure signatures across registered local projects
- [ ] AC2 — Cross-project aggregator tolerates missing, unmigrated, or locked project databases
- [ ] AC3 — Single-project failure signatures do not trigger upstream Tier-2 PRs
- [ ] AC4 — All Phase 4 capabilities live under existing Spur CLI nouns with strictly local-first execution

- [ ] AC5 — (Refine 2026-11-29) Given three temp projects where two share a failed `rule_eval_runs` row for a bundled rule id, the signal has `projectCount: 2` and `crossProject: true`. A third project's unique decision signal has `crossProject: false`. No output contains a temp path, home path or registry name
- [ ] AC6 — (Refine 2026-11-29) A registry with one missing DB, one DB without any source table, one remote entry and two healthy projects yields three `skippedProjects` entries with the matching reasons, and still aggregates the healthy two. Two entries that are clones (same root commit) count as one project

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

1. Implement `packages/app/src/evolution/cross-project-aggregator.ts` with local registry traversal, read-only DB reads, redaction, signature grouping, and `skippedProjects[]` fault tolerance.
2. Wire `spur projects signals --json` in `apps/cli/src/commands/projects.ts`.
3. Add unit tests under `packages/app/tests/evolution/cross-project-aggregator.test.ts` covering >=2-project recurrence, single-project suppression, path/secret redaction, and missing/locked/unmigrated DB tolerance.

**Refine amendments (2026-11-29):**
1. `cross-project-aggregator.ts` implements R4 (registry, identity collapse, per-source queries, redaction) and R5 (mapper).
2. Extend the I622 proposal source union.
3. After consent, add the `projects signals` verb (R6) in `apps/cli/src/commands/projects.ts` and a CLI test.
4. Tests for AC5/AC6 under `packages/app/tests/evolution/`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
