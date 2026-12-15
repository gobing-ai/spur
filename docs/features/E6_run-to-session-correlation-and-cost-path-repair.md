---
schema_version: 1
id: "E6"
name: "Run-to-session correlation and cost-path repair"
status: done
priority: P2
tags: []
created_at: "2026-08-14T02:43:12.670Z"
updated_at: "2026-12-15T06:22:28.352Z"
---

# E6: Run-to-session correlation and cost-path repair

## Goal

A `spur agent run` invocation and the session file its coding agent wrote are **correlated**, so that
anything measured about a run — tokens, duration, tool loops — can be attributed to the role, task,
and executor that caused it.

Today nothing connects them. Measured against the live `.spur/spur.db` on 2026-08-13:

| Measured | Value |
| --- | --- |
| `history_message` rows | 1,296,633 |
| …carrying token data | 166,162 (`omp`, `pi`, `opencode`, `gemini`, `grok` — **`claude` and `codex` contribute 0**) |
| …carrying `run_id` | **0** |
| All 10 `history_etl_*` tables | **0 rows** |

The `run_id` column and its `(provenance, run_id)` index (migration `0009`) exist; nothing writes
them. `provenance` is not launch provenance at all — `detectProvenance(cwd)`
(`~/xprojects/ts-libs/packages/llm-jsonl-importer/src/mappers.ts:61-64`) is a **cwd path-substring
match** (`cwd.includes('/spur')`), so its 52,692 `spur-run` rows include every ambient session that
happened to run inside a spur directory.

Meanwhile the entire ETL payload path — `loadAllEtlPayloads`, `SOURCE_TABLES`,
`payloadToCostRecord`, `extractClaudeTokens` — scans ten empty tables, so `spur workflow trace`
run-cost attribution is blind to every source including the default agent.

This feature closes the correlation gap and repairs the cost path onto the data that actually exists.

## Scope

- In:
    - **Observe-at-spawn correlation (primary).** Spur watermarks the agent's session root at
      `agent.invoke.start` and resolves the produced session at `agent.invoke.exit`, recording a
      `run_id ↔ (source, session_id)` mapping. Works for every agent because spur controls the spawn
      boundary.
    - **Dictate-when-offered (opportunistic).** Where an agent's CLI accepts a session id, pass one
      and take the exact mapping for free — the existing `sessionId` / `--session-id` path.
    - **Retroactive run correlation (fallback).** Time-window matching over already-imported rows,
      always marked **estimated**, never presented as exact.
    - **Transcript-evidence task attribution (fallback).** During history import, correlate an
      imported `(source, session_id)` directly to every task it demonstrably operated on when no
      surviving task→run→session chain exists. The relation is many-to-many and evidence-backed.
    - Repointing cost attribution at `history_message`'s typed token columns.
    - Retiring the dead `history_etl_*` path once confirmed unused, and correcting `detectProvenance`
      so `provenance` means what its name says.
- Out:
    - Copying or consolidating `.spur/spur.db` files across Git worktrees. Agent JSONL is stored in
      source-owned user-home roots and remains the import authority.
    - Treating a plain four-digit mention, pasted roster, task specification, or feature context as
      proof that a session operated on that task.
    - Synthesizing fake workflow run ids to fit imported ambient sessions into `task_run_links`.
    - **Any dollar figure.** `history_message.cost_usd` exists as a column and stays unread;
      `MODEL_PRICING` gains no new consumer. Tokens, never prices (operator ruling 2026-08-13).
    - Adding source support for `gemini`, `opencode`, `antigravity-ide`, `openclaw`, `hermes`
      (2026-08-06 ruling).
    - Investigating **why** `claude` and `codex` capture no token rows — recorded as a finding and a
      bound on coverage; the mapper fix is feature E1/E5 territory, not this feature's.
    - Changing the role model, the routing decision, or what feature J6 records.
    - Forensic primitives, derived variables, and report modes — feature E5.

### Approved follow-up — 2026-11-05

W6: expose cost and outcomes using current run/task/session links and verified completion evidence. Show failures, rework, gate duration, measured attributable cost and unknown attribution with drill-through. No estimates represented as measurements, productivity inference from token counts, or autonomous routing.

## Acceptance Criteria

```gherkin
Feature: Run-to-session and task-to-session correlation

  @core
  Scenario: R1 — A completed agent run is mapped to the session it produced
    Given spur invokes a coding agent and the agent writes a session file
    When the invocation exits
    Then a mapping from that run id to the session's source and session id is recorded
    And the mapping is marked exact

  @core
  Scenario: R2 — An agent that accepts a session id yields the mapping without observation
    Given an agent whose CLI accepts a session id
    When spur supplies one for the invocation
    Then the mapping is taken from the supplied id rather than from file observation
    And it is marked exact

  @core
  Scenario: R3 — An unresolvable spawn degrades to estimated, never to a guess
    Given two runs of the same agent in the same working directory overlap
    When the boundary cannot attribute a session file to exactly one run
    Then no exact mapping is written for the ambiguous runs
    And they are left for retroactive correlation rather than assigned arbitrarily

  @core
  Scenario: R4 — Already-imported history is correlated retroactively and marked estimated
    Given history rows imported before correlation existed
    When retroactive correlation runs over a bounded window
    Then matched rows carry a run id marked estimated
    And an exact mapping is never overwritten by an estimated one

  @core
  Scenario: R5 — Cost attribution reads the columns that hold data
    Given token data lives in history_message typed columns and every history_etl_ table is empty
    When run cost is attributed for a workflow action
    Then the figures derive from the typed columns
    And no dollar value is computed or emitted

  @core
  Scenario: R6 — The dead ETL path is removed, not left dormant
    Given every history_etl_ table is confirmed empty and unwritten
    When the cost path no longer reads them
    Then the ETL payload loader and its source-table allowlist are deleted
    And no caller references them

  @core
  Scenario: R7 — provenance means launch provenance
    Given provenance is currently derived from a cwd substring match
    When a session is imported
    Then a session spur launched is distinguishable from one it did not
    And a session merely run inside a spur directory is not reported as spur-launched

  @core
  Scenario: R8 — Imported sessions recover task attribution from operational evidence
    Given an imported session has no surviving task-to-run-to-session mapping
    And its normalized transcript contains deterministic evidence that it operated on tasks 0703 and 0704
    When history import performs task attribution
    Then the session is correlated to both tasks without synthesizing a run
    And task-scoped analysis can query the session through either task

  @core
  Scenario: R9 — Ambiguous transcript references never become task links
    Given a session contains plain WBS mentions, pasted task specifications, or conflicting evidence
    When history import performs task attribution
    Then those references create no task-to-session correlation
    And the skipped and ambiguous evidence counts are reported

  @core
  Scenario: R10 — Full re-import repairs existing attribution idempotently
    Given raw agent JSONL was already imported without task attribution
    When source-local full history import runs twice
    Then the first run creates every evidence-backed task-to-session correlation
    And the second run creates no duplicate correlation
    And no Git worktree or sibling database is required

  @core
  Scenario: R11 — Outcome feedback reconciles measured cost and verified work
    Given known and unknown cost attribution, retries, rework and independently verified task completions
    When the operator opens the existing outcome or history surface
    Then verified outcomes and measured attributable costs reconcile to source totals with an explicit unknown bucket and evidence links
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 0558 | Correlate existing history retroactively by time window, marked estimated | done |
| 0722 | Recover task attribution from imported agent sessions | done |
| 0559 | Repoint cost attribution at typed columns and retire the dead ETL path | done |
| 0557 | Capture the run-to-session mapping at the agent invoke boundary | done |
| 1308 | Show verified outcomes and reconcilable measured cost through current run links | done |
| 1420 | Record the elected executor and model in history-anatomy run provenance | done |
| 1324 | History provenance and capture fidelity: worktree run merge and antigravity ETL | done |
<!-- END AUTO-GENERATED -->

## Notes

### Why observe rather than dictate (operator ruling, 2026-08-13)

Three mechanisms were compared. The ruling is **B primary + C retroactive, A opportunistically.**

| | Mechanism | Coverage | Exactness | Retroactive |
| --- | --- | --- | --- | --- |
| A | spur dictates the session id | only agents whose CLI accepts one | exact | no |
| **B** | spur observes the session file across the invoke boundary | **all agents** | exact | no |
| **C** | time-window inference at query time | all | probabilistic | **yes** |
| D | abandon per-run attribution | all | n/a | yes |

**B over A** because A's coverage is set by vendors, not by the operator. Spur's premise is that it
wraps agents you already run; building correlation on a CLI feature only some agents expose would
mean `claude` and `codex` — already contributing zero token rows — may never correlate. B works
uniformly because spur controls the spawn boundary. A is still taken where offered: it is nearly free
and strictly better than observation.

**C alongside, not instead.** B only helps future runs; 1,296,633 rows already exist. C is the only
way to attribute them, and is honest as long as it is marked estimated — a distinction `run-cost.ts`
already models (`actionCost` versus `actionCostEstimated`).

**Not D**, which would remove the role dimension that is feature J6's entire point.

### The existing half-design

`packages/app/src/services/agent-service.ts:195-201` already documents `sessionId` as *"the primary
join key connecting a workflow `agent.run` step to imported history ETL records (R1a) … the heuristic
time-window fallback (R1b) applies"* when absent. That is A-primary/C-fallback, designed and never
wired. This feature wires it, with B added because A alone leaves coverage to vendors.

### What this unblocks

Feature J6 task **0547** (tokens per role) is blocked on exactly this: its join over `run_id` returns
nothing today. Feature J7 task **0552** renders 0547's output and inherits the block.

### Known coverage bound

`claude` and `codex` carry **0** token-bearing rows despite being full-fidelity sources. Correlation
cannot manufacture data that was never captured, so those two will correlate but report unmeasured
tokens. Recorded as a finding here; the mapper investigation belongs to feature E1/E5.

### Approved simplification follow-up — 2026-11-05

Robin approved this plan and requested feature updates/new features and implementation tasks on 2026-11-05; continued the same corpus conversion in the next message. Approval covers planning this scope, not deployment, new public verbs, new dependencies, gate weakening, or production data changes.

Plan: `docs/plans/2026-11-05-simplification-and-product-enhancement.md`. Review: `docs/reports/2026-11-05-codebase-review.md`. Historical scenarios, completed tasks and verification receipts remain intact; new scenarios describe follow-up work and do not retroactively certify implementation. Conditional cleanup remains unscheduled until the named decision/evidence gate is met.

- Deferred 2026-11-22: status drift not applied — tasks are all terminal but no feature-scoped verification receipt exists for the current tree. Follow-up: `/sp-dev-verify-all` (runs `spur feature verify` per feature), then `spur feature sync E6`.

### A83 forced-verification reconciliation — 2026-11-22

Observed by the saved read-only feature-sync dry-run: `L4.feature-receipt-stale`; feature status was `active`. A valid completion receipt is not available for the current inputs. Running another feature’s full verification and repairing its implementation are outside this A83 corpus-reconciliation task; certification is explicitly deferred, not bypassed.

Follow-up: inspect the feature’s receipt findings, run `/sp-dev-verify --all --feature E6 --agent inline --auto --force --focus all --fix all`, then `spur feature sync E6`. No feature completion PASS or status override is asserted by this Notes entry.

## History

- 2026-08-14T06:04:41.907Z backlog → active (system)
- 2026-08-14T17:23:28.629Z active → verifying (system)
- 2026-08-14T17:26:25.929Z verifying → done (system)
- 2026-08-30T18:43:57.363Z done → active (system)
- 2026-10-08T08:15:26.777Z active → verifying (system)
- 2026-11-05T19:58:50.475Z verifying → active (system)
- 2026-11-07T02:22:08.580Z active → verifying (system)
- 2026-11-10T07:34:40.278Z verifying → active (system)
- 2026-12-15T06:22:27.177Z active → verifying (system)
- 2026-12-15T06:22:28.352Z verifying → done (system)

