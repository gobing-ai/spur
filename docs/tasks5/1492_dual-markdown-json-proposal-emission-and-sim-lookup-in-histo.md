---
schema_version: 1
name: Dual Markdown+JSON proposal emission and SIM lookup in history-anatomy and spur-doctor
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.321Z
updated_at: "2026-11-29T07:47:54.647Z"
feature_id: I622
priority: P1
tags:
  - rsi
  - sim
  - history-anatomy
  - spur-doctor
  - I622
estimate_hours: 5

dependencies: ["1491"]
---

## 1492. Dual Markdown+JSON proposal emission and SIM lookup in history-anatomy and spur-doctor

### Background

Feature I622 (RSI Phase 2: Typed Proposal Queue and Self-Improvement Memory), design doc `docs/design/rsi-proposal-queue-and-sim.md` §3. Depends on `EvolutionService` and the `spur workflow` ledger verbs task. Wires `config/workflows/history-anatomy.yaml` and `plugins/sp/skills/spur-doctor/SKILL.md` to query SIM before proposing and emit structured JSON proposals alongside Markdown. Covers feature scenarios R2, R3, and R4.

**Refine corrections (2026-11-28)**

- "Query memory before enrichment" (R1) → `enrich` (`config/workflows/history-anatomy.yaml:193`) is an `agent.run` step with no shell pre-hook for extra inputs; the cache-hit path (cache-probe → refresh-provenance → publish) skips enrich entirely → add a shell command ahead of the enrich agent that writes `spur workflow memory --json > .spur/run/$__runId-sim-memory.json` (keyless; 1491 R4), and reference that file in the enrich prompt.
- Sidecar vs the clean-tree gate → `anatomy-assert-clean --expect <path>` (`:215`, `:329`) compares git porcelain against a baseline. `/.spur/run` is gitignored (`.gitignore:136`), so a sidecar there never appears in porcelain and needs no extra `--expect` → no change to the assert steps.
- "Ingest at publish" → publish also runs on cache hits with no fresh sidecar, and feature R5 says malformed payloads write zero rows. It does not say report publication fails → the ingest step runs after `anatomy-publish` and is best-effort: `[ -f sidecar ] || exit 0`. An ingest failure logs to stderr and exits 0, so a published report is never rolled back by the ledger.
- R2 names only the two SKILL.md files → the enrich contract an agent actually follows lives in `plugins/sp/skills/history-anatomy/references/operations.md` (`enrich` rubric, `:23`) and `report-contract.md` (frozen finding key `:38`, remediation options `:173`) → the sidecar contract goes in those references. SKILL.md gets a pointer only.
- spur-doctor "6-column Markdown table" → verified, `plugins/sp/skills/spur-doctor/SKILL.md:187–196` (key, evidence, action, change, apply, verify).
- spur-doctor read-only invariant (`SKILL.md:36`: "writes nothing and executes no mutating verb") → `spur workflow memory` is a read and allowed. `proposal-ingest` mutates the ledger, so the doctor must **return** the JSON payload and name the ingest route in its `apply` cell; the caller or operator runs it → R2 constrained accordingly.
- Field mapping unstated → the anatomy key `<category>:<owner-surface>:<signal>` is `findingKey`; `source` is `history-anatomy` or `spur-doctor`; `evidenceRef` is the report path (anatomy) or the row's `evidence` cell (doctor).
- Portability → `plugins/sp` skills run in other repos whose installed `spur` may predate the 1491 verbs → skills treat an unknown-verb failure of `spur workflow memory` as "no memory" and still emit Markdown.
- Drift found while auditing (not this task's scope): `docs/design/spur-artifact-evolution.md:111` and `spur-doctor/SKILL.md:44` say `docs/reports/`, while the workflow publishes to `reportDir: docs/report` → raised as a cross-task proposal.
- AC2/AC3 duplicate 1491's ledger behaviour (suppression, CLI verbs) → rescoped below to what this task makes observable: the enrich input carries memory, and ingestion is wired and fail-soft.

- Correction to the drift line above (2026-11-28): `docs/report/` vs `docs/reports/` is **not** drift. `docs/reports/` holds dated evidence and audits (`docs/99_PROJECT_CONSTITUTION.md:72`), and that is where spur-doctor's table belongs. `docs/report/` is history-anatomy's daily cache (`docs/design/history-anatomy.md:80`). Both paths are correct, and nothing changes.

### Requirements

- [ ] R1. Update `config/workflows/history-anatomy.yaml` to query `spur workflow memory --json` before enrichment, emit a sibling JSON proposals sidecar (`.spur/run/${vars.__runId}-anatomy-proposals.json`) alongside the Markdown report, and ingest it deterministically via `spur workflow proposal-ingest --file ... --json` at publish.
- [ ] R2. Update `plugins/sp/skills/spur-doctor/SKILL.md` and `plugins/sp/skills/history-anatomy/SKILL.md` so `spur-doctor` queries `spur workflow memory --json` before reflecting and emits a structured JSON proposal payload matching `evolutionProposalInputSchema` alongside its 6-column Markdown table.
- [ ] R3. Update `docs/design/spur-artifact-evolution.md` §5 to document the typed SQLite proposal ledger seam while preserving `spur-doctor`'s read-only boundary (ingestion via CLI), and regenerate bundled configs with `build:bundle`.

- [ ] R4. (Refine 2026-11-28, refines R1) The workflow edits are:
  - A `sim-memory` shell command before the enrich agent writes `.spur/run/$__runId-sim-memory.json`. It writes `{"negativeTrials":[],"cooldowns":[]}` when the verb is unavailable.
  - The enrich prompt names that file and the sidecar path `.spur/run/$__runId-anatomy-proposals.json` (a JSON array matching `evolutionProposalInputSchema`, `source: "history-anatomy"`).
  - An `ingest-proposals` command after `anatomy-publish` runs `[ -f "$sidecar" ] || exit 0; $spurBin workflow proposal-ingest --file "$sidecar" --json || echo "proposal ingest failed" >&2; exit 0`.
  - The clean-tree assert steps stay unchanged; the sidecar is in gitignored `.spur/run`.
- [ ] R5. (Refine 2026-11-28, refines R2) The sidecar contract (field mapping, one item per remediation option that has a stable finding key, consult memory and do not re-propose a cooled-down or repeat-negative item without an `overrideHypothesis`) lives in `history-anatomy/references/report-contract.md` and the `enrich` rubric in `references/operations.md`. spur-doctor returns the JSON payload next to its table and names `spur workflow proposal-ingest --file <path> --json` in `apply`; it never runs the ingest itself (read-only invariant, `SKILL.md:36`). Both skills degrade to Markdown-only when the verbs are absent.
- [ ] R6. (Refine 2026-11-28) `spur workflow validate config/workflows/history-anatomy.yaml` stays at 0 errors and 0 warnings, and `bun run --filter @gobing-ai/spur build:bundle` refreshes `apps/cli/config/workflows/history-anatomy.yaml`.

### Acceptance Criteria

- [ ] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [ ] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [ ] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output

- [ ] AC4 — (Refine 2026-11-28, scopes AC1/AC2 to emission wiring) A cache-miss run writes `.spur/run/<runId>-sim-memory.json` before enrich, the enrich input references it, and a valid sidecar is ingested after publish (rows visible in `spur workflow proposals --json`)
- [ ] AC5 — (Refine 2026-11-28) A cache-hit run, a missing sidecar, or a malformed sidecar still publishes the report with exit 0 and writes zero ledger rows; validate reports 0 errors/0 warnings
- [ ] AC6 — (Refine 2026-11-28) The spur-doctor SKILL.md read-only invariant is unchanged, and its proposal contract returns a JSON payload plus an ingest `apply` route, never an executed ingest

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:45:43.418Z

- **Ingest failure policy (closed 2026-11-28):** best-effort after publish, exit 0. Why: the report is the deliverable; 1491's atomic ingest already guarantees zero rows on a bad payload.
- **Doctor ingestion (closed 2026-11-28):** the doctor returns the payload and names the route; the caller ingests. Why: `SKILL.md:36` forbids mutating verbs.
- **Contract location (closed 2026-11-28):** `history-anatomy/references/{report-contract,operations}.md`. Why: that is where the enrich agent's binding rules live.
- **Old-spur installs (closed 2026-11-28):** degrade to Markdown-only. Why: plugin skills run against arbitrary installed spur versions.

### Design

- **Approach:** Keep human-readable Markdown reports intact and add sibling JSON emission + deterministic CLI ingestion at the workflow publish boundary, so existing report readers never break while Phase 3 (`I623`) consumes typed SQLite rows directly.
- **Rejected alternative:** Scraping Markdown tables from `docs/report/*.md` with regex — rejected as brittle and unable to enforce schema validation or SIM dedupe.
- **Invariants:** `spur-doctor` remains strictly read-only on disk (never mutates corpus/code directly); `history-anatomy.yaml` remains within ADR-115 composition budgets (`spur workflow validate` passes with 0 errors).

- **Refine amendment (2026-11-28) — fail-soft ledger:** the report is the product and the ledger is a side channel. Ingest runs after publish and cannot fail the run; the 1491 all-or-nothing ingest keeps a bad sidecar from writing partial rows. `ponytail:` stderr log only; add a trace event if silent ingest failures become a real problem.
- **Refine amendment (2026-11-28) — memory as advisory input:** the enrich agent reads memory to avoid proposing blocked work. Enforcement stays deterministic in `ingestProposals` (1491 R5), so a model that ignores memory still cannot re-queue a suppressed item.

### Plan

1. Update `config/workflows/history-anatomy.yaml` to query SIM memory, emit `.spur/run/${vars.__runId}-anatomy-proposals.json`, and run `spur workflow proposal-ingest` at publish.
2. Update `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/history-anatomy/SKILL.md`, and `docs/design/spur-artifact-evolution.md` §5 to specify SIM pre-lookup and dual Markdown+JSON proposal output.
3. Rebuild bundled configs via `bun run --filter @gobing-ai/spur build:bundle` and verify `spur workflow validate config/workflows/history-anatomy.yaml --json` passes.
4. Add/update workflow definition and skill structure tests covering the new sidecar/ingest wiring.

**Refine amendments (2026-11-28):**
1. Workflow: add the `sim-memory` command before the enrich agent and `ingest-proposals` after `anatomy-publish` (R4). Leave the assert-clean steps alone. Re-run `spur workflow validate`.
2. Skill contracts: `report-contract.md` (sidecar section) and `operations.md` (`enrich` rubric step: read memory, write sidecar); a pointer in `history-anatomy/SKILL.md`; the spur-doctor proposal-table section gains the JSON payload and ingest `apply` route, with the invariant untouched (R5).
3. `spur-artifact-evolution.md` §5: replace "There is no new artifact store" (`:111`) with the ledger seam (ingest via CLI by the caller; doctor stays read-only).
4. `build:bundle`, then a test in `apps/cli/tests/` covering AC4/AC5 against a stub sidecar (valid, malformed, absent).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
