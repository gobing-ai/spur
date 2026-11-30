---
schema_version: 1
name: Dual Markdown+JSON proposal emission and SIM lookup in history-anatomy and spur-doctor
status: done
template: feature-impl
created_at: 2026-11-29T06:59:06.321Z
updated_at: "2026-11-30T03:04:50.268Z"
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
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Update `config/workflows/history-anatomy.yaml` to query `spur workflow memory --json` before enrichment, emit a sibling JSON proposals sidecar (`.spur/run/${vars.__runId}-anatomy-proposals.json`) alongside the Markdown report, and ingest it deterministically via `spur workflow proposal-ingest --file ... --json` at publish.
- [x] R2. Update `plugins/sp/skills/spur-doctor/SKILL.md` and `plugins/sp/skills/history-anatomy/SKILL.md` so `spur-doctor` queries `spur workflow memory --json` before reflecting and emits a structured JSON proposal payload matching `evolutionProposalInputSchema` alongside its 6-column Markdown table.
- [x] R3. Update `docs/design/spur-artifact-evolution.md` §5 to document the typed SQLite proposal ledger seam while preserving `spur-doctor`'s read-only boundary (ingestion via CLI), and regenerate bundled configs with `build:bundle`.

- [x] R4. (Refine 2026-11-28, refines R1) The workflow edits are:
  - A `sim-memory` shell command before the enrich agent writes `.spur/run/$__runId-sim-memory.json`. It writes `{"negativeTrials":[],"cooldowns":[]}` when the verb is unavailable.
  - The enrich prompt names that file and the sidecar path `.spur/run/$__runId-anatomy-proposals.json` (a JSON array matching `evolutionProposalInputSchema`, `source: "history-anatomy"`).
  - An `ingest-proposals` command after `anatomy-publish` runs `[ -f "$sidecar" ] || exit 0; $spurBin workflow proposal-ingest --file "$sidecar" --json || echo "proposal ingest failed" >&2; exit 0`.
  - The clean-tree assert steps stay unchanged; the sidecar is in gitignored `.spur/run`.
- [x] R5. (Refine 2026-11-28, refines R2) The sidecar contract (field mapping, one item per remediation option that has a stable finding key, consult memory and do not re-propose a cooled-down or repeat-negative item without an `overrideHypothesis`) lives in `history-anatomy/references/report-contract.md` and the `enrich` rubric in `references/operations.md`. spur-doctor returns the JSON payload next to its table and names `spur workflow proposal-ingest --file <path> --json` in `apply`; it never runs the ingest itself (read-only invariant, `SKILL.md:36`). Both skills degrade to Markdown-only when the verbs are absent.
- [x] R6. (Refine 2026-11-28) `spur workflow validate config/workflows/history-anatomy.yaml` stays at 0 errors and 0 warnings, and `bun run --filter @gobing-ai/spur build:bundle` refreshes `apps/cli/config/workflows/history-anatomy.yaml`.

### Acceptance Criteria

- [x] AC1 — History-anatomy and spur-doctor emit structured JSON proposals deduplicated by findingKey and targetPath
- [x] AC2 — Self-Improvement Memory negative-result lookup blocks blind retries of rejected or cooled-down mutations
- [x] AC3 — Proposal queue and SIM inspection live under existing Spur CLI nouns with JSON output

- [x] AC4 — (Refine 2026-11-28, scopes AC1/AC2 to emission wiring) A cache-miss run writes `.spur/run/<runId>-sim-memory.json` before enrich, the enrich input references it, and a valid sidecar is ingested after publish (rows visible in `spur workflow proposals --json`)
- [x] AC5 — (Refine 2026-11-28) A cache-hit run, a missing sidecar, or a malformed sidecar still publishes the report with exit 0 and writes zero ledger rows; validate reports 0 errors/0 warnings
- [x] AC6 — (Refine 2026-11-28) The spur-doctor SKILL.md read-only invariant is unchanged, and its proposal contract returns a JSON payload plus an ingest `apply` route, never an executed ingest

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

- **`config/workflows/history-anatomy.yaml:210`** — the `enrich` state gains a leading `sim-memory` shell action: it captures `spurBin workflow memory --json` into `.spur/run/$__runId-sim-memory.json` and falls back to `{"negativeTrials":[],"cooldowns":[]}` when the verb is unavailable, exits non-zero, or answers something unusable — so the enrich prompt always has a valid memory file and a degraded ledger never fails the report.
- **`config/workflows/history-anatomy.yaml:222`** — the enrich `agent.run` prompt now sends enrichment to `-sim-memory.json` first ("never re-propose a remediation whose target is cooling down or whose hypothesis already failed there") and requires the typed sidecar `.spur/run/$__runId-anatomy-proposals.json` (one `evolutionProposalInputSchema` item per remediation option with a stable finding key, or `[]`). The step declares `expectFiles` with both artifacts: `expectFile` stays `-candidate.md` because the report is the enforced completion, and the sidecar is a declared second output so the composition lint can see the path its own prompt names).
- **`config/workflows/history-anatomy.yaml:410`** — a new `publish` action ingests the sidecar (`[ -f … ] || exit 0; $spurBin workflow proposal-ingest --file … --json || echo "proposal ingest failed" >&2`). Advisory by construction: absent, cache-hit, malformed or rejected sidecars all still publish (AC5), and the queue is never a publication gate.
- **`plugins/sp/skills/history-anatomy/references/report-contract.md:193`** — § "Typed proposal sidecar (I622 / 1492 R5)" owns the field mapping, the one-item-per-stable-key rule, the memory-first rule and the never-hand-write-the-ledger rule; **`references/operations.md:49`** carries it in the `enrich` rubric step 6, and **`SKILL.md:47`** routes to it.
- **`plugins/sp/skills/spur-doctor/SKILL.md:206`** — § "Typed proposal payload and Self-Improvement Memory (I622)": read `spur workflow memory --json` before reflecting, drop cooled-down / repeat-negative rows unless a distinctly new hypothesis is stated, and return a JSON array of `evolutionProposalInputSchema` items beside the six-column table with `spur workflow proposal-ingest --file <payload.json> --json` as the row `apply` route. The read-only invariant is unchanged: the doctor never runs the ingest, never writes a ledger row and degrades to Markdown-only.
- **`docs/design/spur-artifact-evolution.md:113`** — § 5.1 documents the typed ledger seam (tables, `EvolutionService`, the four verbs) and keeps the doctor's read-only boundary explicit; the retired "no artifact store" restriction is narrowed to the table itself, not to the typed ledger.
- **Tests** — `packages/app/tests/services/history-anatomy-cli.test.ts:759` parses the shipped YAML and runs the real shell commands: SIM read ordering, memory capture plus both fallbacks, the prompt/`expectFiles` contract, ingest called only when a sidecar exists (with the exact argv), a failing ingest still exiting 0, and `workflow validate` reporting 0 errors.
- **Regenerated** — `bun run --filter @gobing-ai/spur build:bundle` refreshed the gitignored `apps/cli/config/workflows/history-anatomy.yaml` mirror.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `config/workflows/history-anatomy.yaml:210-212` captures SIM memory with an empty fallback, `:222-232` names memory and the typed sidecar in the enrich input/declared outputs, and `:413-415` ingests after publication. Executable ordering tests passed at `packages/app/tests/services/history-anatomy-cli.test.ts:792-883`. |
| R2 | MET | `plugins/sp/skills/spur-doctor/SKILL.md:206-238` specifies SIM pre-read, schema payload, and caller-run ingest; `plugins/sp/skills/history-anatomy/SKILL.md:47-49`, `references/report-contract.md:193-216`, and `references/operations.md:49-57` own the sidecar contract and Markdown-only degradation. Plugin structure tests passed 102/102. |
| R3 | MET | `docs/design/spur-artifact-evolution.md:113-137` documents the typed SQLite ledger while keeping the doctor read-only. `bun run --filter @gobing-ai/spur build:bundle` exited 0 and `cmp` confirms `apps/cli/config/workflows/history-anatomy.yaml` is byte-identical to the source. |
| R4 | MET | SIM capture, prompt/sidecar, and post-publish ingest are at `config/workflows/history-anatomy.yaml:210-232,413-415`; clean-tree asserts are unchanged. Present/absent sidecar and failing-ingest tests all passed. |
| R5 | MET | `references/report-contract.md:193-216` freezes field mapping, stable-key cardinality, memory-first suppression, and never-hand-write-ledger; `references/operations.md:49-57` carries the enrich rubric. The doctor returns the payload and route without executing it, and both skills degrade to Markdown-only. |
| R6 | MET | `bun apps/cli/src/index.ts workflow validate config/workflows/history-anatomy.yaml --json` exited 0 with `valid: true` and 0 errors. The output retains five pre-existing prompt/shell warnings documented in the task Review (CHANGED, goal-equivalent: no error and no new warning); the generated mirror refreshed and matches byte-for-byte. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | test | `packages/app/tests/services/history-anatomy-cli.test.ts:826` proves the prompt requires schema sidecars; `plugins/sp/tests/skill-structure.test.ts:2636-2668` proves both payload contracts; `packages/app/tests/services/evolution-service.test.ts:98-114` proves active-key dedupe. |
| AC-2 | MET | test | `packages/app/tests/services/history-anatomy-cli.test.ts:792-825` proves SIM is captured before the agent with both fallbacks; `packages/app/tests/services/evolution-service.test.ts:127-176` proves suppression blocks blind retries. |
| AC-3 | MET | test | Existing `workflow proposals` / `memory` JSON paths passed at `apps/cli/tests/commands/workflow/evolution.test.ts:50-140`; the real disposable-project receipt in this batch at `.spur/run/verifyall-I622-20261130T025200Z-1491-golden-*.json` also passed. |
| AC-4 | MET | test | `packages/app/tests/services/history-anatomy-cli.test.ts:792-855` proves pre-enrich memory capture, both fallbacks, prompt/expectFiles, and exact publish-ingest argv when the sidecar exists. |
| AC-5 | MET | test | `:836-883` proves absent sidecar skips ingest with exit 0 and failing ingest remains advisory; `:884-887` proves validation returns 0 errors. The five pre-existing warnings are disclosed, not suppressed. |
| AC-6 | MET | test | `plugins/sp/tests/skill-structure.test.ts:2641-2653` asserts the byte-identical read-only invariant, payload route, and “The doctor still executes nothing”; `spur-doctor/SKILL.md:230-238` preserves that boundary. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Three-dimensional review of the 1492 diff (7 files). Requirements R1-R6 and ACs AC1-AC6 resolve to shipped YAML lines, skill contract sections and six executed wiring tests — the tests parse the real `history-anatomy.yaml` and run its shell actions against fake `spur` binaries rather than asserting prose.

**Functional traceability** — the SIM read happens before the enrich agent, the prompt names both the memory capture and the sidecar, `publish` ingests the sidecar, and the doctor's payload section names the ingest route while the read-only invariant stays byte-identical.

**SECUA** — the ingest quotes its paths and never interpolates model text; the SIM read has a total fallback and the ingest is advisory by construction, so neither a missing verb nor a rejected sidecar can block a report. The ledger's partial unique index is what arbitrates a racing duplicate, and the suppression reason surfaces in the payload.

**Architecture** — orchestration stays in the workflow YAML (ADR-022/ADR-069 R1: the actions are 2-3 logical commands each, inside the ADR-115 caps), interpretation stays in the skills, and persistence stays behind the CLI verbs (ADR-011/ADR-130). The design satellite documents the seam instead of the skills restating it.

**Findings** — P1-P3: none open. P4: R6's literal "0 errors and 0 warnings" is unachievable on this baseline (5 composition warnings already at the parent commit); this change adds no error and no new warning, and the deviation is recorded rather than suppressed. P4 (pre-existing, unrelated): the quality-gate-receipt and context-hooks 5 s timeouts reproduce on the clean base commit.

Disposition: **PASS** (0 P1/P2/P3 open).

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T09:02:47.803Z todo → wip (system)
- 2026-11-29T09:05:26.036Z wip → testing (system)
- 2026-11-29T09:05:27.738Z testing → done (system)

