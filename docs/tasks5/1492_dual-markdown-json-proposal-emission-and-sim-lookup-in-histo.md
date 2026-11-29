---
schema_version: 1
name: Dual Markdown+JSON proposal emission and SIM lookup in history-anatomy and spur-doctor
status: todo
template: feature-impl
created_at: 2026-11-29T06:59:06.321Z
updated_at: "2026-11-29T07:00:19.413Z"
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

### Requirements

- [ ] R1. Update `config/workflows/history-anatomy.yaml` to query `spur workflow memory --json` before enrichment, emit a sibling JSON proposals sidecar (`.spur/run/${vars.__runId}-anatomy-proposals.json`) alongside the Markdown report, and ingest it deterministically via `spur workflow proposal-ingest --file ... --json` at publish.
- [ ] R2. Update `plugins/sp/skills/spur-doctor/SKILL.md` and `plugins/sp/skills/history-anatomy/SKILL.md` so `spur-doctor` queries `spur workflow memory --json` before reflecting and emits a structured JSON proposal payload matching `evolutionProposalInputSchema` alongside its 6-column Markdown table.
- [ ] R3. Update `docs/design/spur-artifact-evolution.md` §5 to document the typed SQLite proposal ledger seam while preserving `spur-doctor`'s read-only boundary (ingestion via CLI), and regenerate bundled configs with `build:bundle`.

### Acceptance Criteria

- [ ] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [ ] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [ ] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Keep human-readable Markdown reports intact and add sibling JSON emission + deterministic CLI ingestion at the workflow publish boundary, so existing report readers never break while Phase 3 (`I623`) consumes typed SQLite rows directly.
- **Rejected alternative:** Scraping Markdown tables from `docs/report/*.md` with regex — rejected as brittle and unable to enforce schema validation or SIM dedupe.
- **Invariants:** `spur-doctor` remains strictly read-only on disk (never mutates corpus/code directly); `history-anatomy.yaml` remains within ADR-115 composition budgets (`spur workflow validate` passes with 0 errors).

### Plan

1. Update `config/workflows/history-anatomy.yaml` to query SIM memory, emit `.spur/run/${vars.__runId}-anatomy-proposals.json`, and run `spur workflow proposal-ingest` at publish.
2. Update `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/history-anatomy/SKILL.md`, and `docs/design/spur-artifact-evolution.md` §5 to specify SIM pre-lookup and dual Markdown+JSON proposal output.
3. Rebuild bundled configs via `bun run --filter @gobing-ai/spur build:bundle` and verify `spur workflow validate config/workflows/history-anatomy.yaml --json` passes.
4. Add/update workflow definition and skill structure tests covering the new sidecar/ingest wiring.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
