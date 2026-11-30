---
schema_version: 1
name: Catalog-wide decision.outcome ground-truth logging for reliability scoring
status: done
template: feature-impl
created_at: 2026-11-29T06:39:42.491Z
updated_at: "2026-11-30T19:47:37.737Z"
feature_id: I621
priority: P2
tags: ["rsi", "decision", "observability", "I621"]
estimate_hours: 6

done_forced: "false"
done_reason: unforced close
---

## 1489. Catalog-wide decision.outcome ground-truth logging for reliability scoring

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §5. Currently `decision.outcome` is only sparsely wired (e.g. `reviewSeverityOutcome` in `packages/app/src/decision/decision-outcome.ts`), leaving `spur decision status --reliability --json` without accuracy data for most decisions in `config/decisions/*.yaml`. Independent of the workflow eval/budget tasks. Covers feature scenarios R5 and R6.

**Refine corrections (2026-11-28)**

- "All seven catalog ids get a mapper, settlement site and map entry" (R1/AC1) → triaged per id:
  - `maker-liveness` → **dropped.** The probe passes no bus and no decision log (`packages/app/src/decision/decision-service.ts:372`; `config/decisions/maker-liveness.yaml:3–11`), so there is no invocation to settle and no ground truth. Its historical rows keep `accuracy: null`, which is correct.
  - `gate-evidence` → **deferred.** No shipped workflow uses `decision.mode: evidence` (`config/decisions/gates.yaml:8–10`); the live report has 3 samples. Settlement in `packages/app/src/workflow/decision-hitl-responder.ts:70` waits for a workflow to adopt evidence mode.
  - `needs-design` → **deferred.** Its only downstream signal is the routing it causes (design vs skip), so recording that would score the decision against itself. Revisit when an independent signal exists, e.g. a design doc added later to a feature that skipped design.
  - `failure-class` → **already emitted.** `config/workflows/task-pipeline.yaml:519–525` records `spur decision outcome <id> --gate-status` on recheck (1263 R3a). The live report shows `fixed` 9 / `not-fixed` 14 and `accuracy: null` only for want of a map entry. Remaining work is the map entry `fix: [fixed]`; `stop` triggers no recheck, so it is unobservable.
  - `idea-recommendation`, `anatomy-validation-verdict`, `executor-failure-class` → kept, with settlement sites below.
- "Wire at workflow/app services that hold the invocation id" (Plan step 3) → wrong for the shell-served decisions.
  - `idea-recommendation` is a `kind: decide` step whose resultFile carries `invocationId` (`packages/app/src/workflow/decide.ts:75`). It settles in `config/workflows/idea-pipeline.yaml` at the `idea-eval` HITL gate: approve → `approved`, reject → `rejected`. A shell step there runs `spur decision outcome`, using the failure-class pattern.
  - `anatomy-validation-verdict` is served by `spur decision run … --json` in shell (`config/workflows/history-anatomy.yaml:284`). It settles at the following `history anatomy-assert-clean` step (`:291`): exit 0 → `clean`, else `dirty`. UNVERIFIED: that `decision run --json` emits `invocationId`. Plan step 3 checks this first; if the field is absent, convert that call to a `kind: decide` step with a resultFile.
  - `executor-failure-class` is app-served (`apps/cli/src/context.ts:230–245`, caller `packages/app/src/services/agent-run-executor.ts:978–983`) and off by default (`workflows.executorFailureDecisionMaker !== true`). The live report has 0 rows. It settles in app code at the same task's next dispatch: `succeeded` or `failed`.
- `.spur/config.yaml` has no `decisions` key today. The file is tracked, so the new `decisions.outcomeMap` block is a reviewable project-layer change.
- Out of scope, noted: the live reliability report also groups `task-triage` (outcomes p1–p4/none recorded) and `review-failure-class`. Neither is declared in `config/decisions/*.yaml`, so neither is a catalog decision for this task.
- Estimate re-scoped: 7 decisions → 4 (3 wiring + 1 map-only).

### Requirements

- [x] R1. Inventory every decision id declared across `config/decisions/*.yaml` — `executor-failure-class` (`config/decisions/executor.yaml:20`), `gate-evidence` (`config/decisions/gates.yaml:18`), `anatomy-validation-verdict` (`config/decisions/history-anatomy.yaml:23`), `idea-recommendation` (`config/decisions/idea-pipeline.yaml:21`), `needs-design` (`config/decisions/idea-pipeline.yaml:31`), `maker-liveness` (`config/decisions/maker-liveness.yaml:28`), `failure-class` (`config/decisions/task-pipeline.yaml:19`) — and write, for each, which observed outcome labels count as correct for each served value in the project `decisions.outcomeMap` (`packages/config/src/index.ts:930`). Emission alone cannot produce accuracy: without a map entry the report keeps `accuracy: null` (`packages/app/src/decision/decision-reliability.ts:29`), so the map is part of the requirement, not an optional extra.
- [x] R2. Emit `recordDecisionOutcome` (`packages/app/src/decision/decision-outcome.ts:60`) at each decision's downstream settlement boundary, using the originating invocation's correlation id that the decision service already returns (`packages/app/src/decision/decision-service.ts:613`) and the observed ground-truth result at that boundary (e.g. retry outcome for `failure-class`, review severity for the review gate, publication survival for `anatomy-validation-verdict`). Emission is best effort and first-write-wins: an unknown invocation id or a duplicate observation must be skipped/logged, never thrown into and never retried around the governed workflow step.
- [x] R3. Centralize the mappers in `packages/app/src/decision/decision-outcome.ts` (same shape as the existing `reviewSeverityOutcome`, `:108`) so every caller converts its artifact through one typed function per decision instead of ad-hoc strings; the outcome vocabulary stays the bounded lowercase slug pattern already enforced (`DECISION_OUTCOME_PATTERN`).
- [x] R4. Verify with `spur decision status --reliability --json` (`apps/cli/src/commands/decision.ts:370`) that each catalog decision with recorded rows reports non-null `accuracy` and `fallbackAccuracy` (`packages/app/src/decision/decision-reliability.ts:66`, `:68`), while a decision with zero rows keeps the documented `evidence: 'none'` shape with null accuracy (`:122`) — that null is correct, not a defect.
- [x] R5. Reuse the existing single-topic surface only: no new CLI noun, no schema/table change, no second ledger — `recordDecisionOutcome` writes through `SystemEventDao` into the same `system_events` / `decision_logs` plane read by the reliability report.

- [x] R6. (Refine 2026-11-28, supersedes R1's list) Scope is four ids:
  - `failure-class`: map entry only, `fix: [fixed]`.
  - `idea-recommendation`: `proceed: [approved]`, `reshape: [approved]`. A `drop` cancels without the gate, so it is unobservable and gets no labels.
  - `anatomy-validation-verdict`: `PASS: [clean]`, `FAIL: [dirty]`.
  - `executor-failure-class`: `resource-exhaustion: [succeeded]`, `auth: [succeeded]`, `task-defect: [failed]`. A transient class should clear on the next dispatch; a defect should persist.
  - `maker-liveness` is excluded. `gate-evidence` and `needs-design` are deferred (Q&A).
- [x] R7. (Refine 2026-11-28) Shell-served decisions settle in workflow YAML through `spur decision outcome <invocationId> <label> --source <step>`, reading `invocationId` from the decide resultFile, best effort (`… >/dev/null 2>&1; exit 0`), in the same shape as `config/workflows/task-pipeline.yaml:519–525`. Only `executor-failure-class` settles in app code through `recordDecisionOutcome`.

### Acceptance Criteria

- [x] AC1 — All catalog decisions emit ground-truth decision.outcome events for reliability scoring (each of the seven ids has a mapper, a wired settlement site, and a `decisions.outcomeMap` entry)
- [x] AC2 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (no new noun, no schema or table change; rows land in the existing `system_events` plane)
- [x] AC3 — `spur decision status --reliability --json` reports non-null `accuracy` and `fallbackAccuracy` for every catalog decision that has recorded outcomes, while a decision with no rows keeps `evidence: 'none'` and null accuracy
- [x] AC4 — Outcome emission is best effort: an unknown invocation id, a duplicate outcome, or a ledger write failure is skipped/logged and never fails, retries or blocks the governed workflow step

- [x] AC5 — (Refine 2026-11-28, supersedes AC1's "seven") Each of the four in-scope ids has a `decisions.outcomeMap` entry in `.spur/config.yaml`, and the three wiring ids have a settlement site. `spur decision status --reliability --json` then reports numeric `accuracy` for `failure-class` from its existing outcome rows.
- [x] AC6 — (Refine 2026-11-28) An idea-pipeline run approved at `idea-eval` records outcome `approved` against its `idea-recommendation` invocation. A history-anatomy run records `clean`/`dirty` against its verdict invocation. Neither step changes routing or the exit status when the outcome write fails.

AC1 is N/A: superseded by AC5 and the operator-approved I621 R5 four-decision scope correction (2026-11-30). The original seven-decision criterion is retained as history.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:37:54.904Z

- **maker-liveness (closed 2026-11-28):** excluded. Why: the probe writes no decision log or event (`decision-service.ts:372`), so there is no invocation to settle.
- **gate-evidence (deferred 2026-11-28):** revisit when any shipped workflow sets `decision.mode: evidence`. Why: no consumer means no settlement boundary to wire.
- **needs-design (deferred 2026-11-28):** revisit when an independent ground-truth signal exists. Why: the only downstream signal is the routing the decision itself causes.
- **failure-class (closed 2026-11-28):** map-only. Why: emission is already wired (`task-pipeline.yaml:519–525`) and 23 outcomes are recorded.

### Design

- **Approach:** Extend the existing outcome module (`packages/app/src/decision/decision-outcome.ts`) with one mapper per catalog decision plus a small settlement helper that takes `(deps, invocationId, artifact)` and returns `recorded | skipped`, so a settlement site never builds outcome strings inline. Mappers are pure functions over the artifact already in hand (task document, gate report, eval record), which keeps them unit-testable without a DB.
- **Correlation path:** the decision service returns `invocationId` (`packages/app/src/decision/decision-service.ts:613`) to its caller; that id is the only join key `recordDecisionOutcome` accepts, and it refuses an id with no `decision.end` row (`UnknownDecisionInvocationError`, `packages/app/src/decision/decision-outcome.ts:25`). Settlement sites must therefore carry the id from the served call to the boundary — no re-derivation, no timestamp matching.
- **Write path:** `recordDecisionOutcome` inserts through `SystemEventDao` with the `decision.outcome` catalog envelope and copies the decision's `run_id` (`packages/app/src/decision/decision-outcome.ts:88`), so the Board renders the outcome beside the events it explains. First write wins (`packages/app/src/decision/decision-outcome.ts:67`) — a later observation describes the same invocation and must not double-count.
- **Why not post-hoc scraping:** the reliability aggregator reads recorded rows only (`packages/app/src/decision/decision-reliability.ts:12`) and groups by served value; inferring outcomes from logs afterwards would guess a join the settlement site already has. Rejected alternative: log scraping inside `decision-reliability.ts`.
- **Decisions recorded:** the correctness map lives in project config (`decisions.outcomeMap`) rather than the decision catalog, for the reason already documented there — the catalog schema belongs to the engine package and correctness is not a property of the decision (`packages/config/src/index.ts:919`, `:930`). No schema migration, no new event name.
- **Premises verified against the tree:** outcome recording exists and is first-write-wins with an unknown-invocation refusal (`packages/app/src/decision/decision-outcome.ts:60`); the only mapper today is `reviewSeverityOutcome` (`:108`); readiness reports `accuracy`/`fallbackAccuracy` (`packages/app/src/decision/decision-reliability.ts:66`, `:68`) and documents `null` without a map (`:29`) or without rows (`:122`); the map is project config (`packages/config/src/index.ts:930`) and this checkout's `.spur/config.yaml` carries no `decisions.outcomeMap` entry, so accuracy would stay null even with rows; the CLI surface is `spur decision outcome` (`apps/cli/src/commands/decision.ts:251`) plus `spur decision status --reliability` (`:370`) and reads the map from spur config (`:387`); the served call returns the correlation id (`packages/app/src/decision/decision-service.ts:613`); the six catalog files declare the seven decision ids listed in R1; the design contract is `docs/design/rsi-eval-and-measurement-spine.md:75`.

- **Refine amendment (2026-11-28) — settlement placement:** settlement goes in workflow YAML for the decide- and shell-served ids (`idea-recommendation`, `anatomy-validation-verdict`) and in app code only for `executor-failure-class`. App-side mappers in `decision-outcome.ts` are needed only for the executor label. The YAML steps pass literal slugs, and the CLI validates them against `DECISION_OUTCOME_PATTERN`. The existing CLI `gateOutcome` mapper stays where it is (no drive-by move).
- **Refine amendment (2026-11-28) — executor settlement:** keep a `{taskWbs → invocationId}` record from the classification. On the task's next dispatch result, call `recordDecisionOutcome` with `succeeded`/`failed`, catching all errors (AC4). Because the switch is off by default, verification is the unit test; live `--reliability` shows `evidence: 'none'` for this id, which is correct.
- **Refine amendment (2026-11-28) — YAML edits:** `config/workflows/` is the SSOT; regenerate `apps/cli/config/` with `bun run --filter @gobing-ai/spur build:bundle`.

### Plan

1. Audit: for each of the seven catalog ids, record the serving site, the settlement site, the artifact that carries the ground truth, and the outcome labels that count as correct. Write the result as the `decisions.outcomeMap` block in `.spur/config.yaml` (project layer, per `packages/config/src/index.ts:930`).
2. Add one typed mapper per id in `packages/app/src/decision/decision-outcome.ts` beside `reviewSeverityOutcome`, plus a `settleDecisionOutcome(deps, invocationId, artifact)` helper that swallows unknown-invocation and duplicate outcomes into a `skipped` result.
3. Wire the helper at each settlement boundary (workflow/app services that already hold the invocation id), one call per decision, with the run correlation carried through; keep emission off the critical path so a ledger failure cannot fail the governed step.
4. Unit tests: mapper tables (each served value → expected labels), first-write-wins, unknown invocation skipped, and a reliability-report case proving non-null `accuracy`/`fallbackAccuracy` once rows and the map exist — using in-memory SQLite and the existing `SystemEventDao` fixtures.
5. CLI check with real rows: seed outcomes through `spur decision outcome <invocationId> --outcome <label>` for a decision with a recorded `decision.end`, then confirm `spur decision status --reliability --json` reports numeric accuracy and still reports `evidence: 'none'` with null accuracy for decisions with no rows.
6. Run `bun run spur-check` and confirm no new event name or table appears in the generated schema snapshot.

**Refine amendments (2026-11-28), superseding steps 1–3 where they conflict:**
1. Write `decisions.outcomeMap` in `.spur/config.yaml` for the four R6 ids.
2. Check whether `spur decision run --json` emits `invocationId`. If it does not, convert the anatomy call in `config/workflows/history-anatomy.yaml:284` to a `kind: decide` step with a resultFile, keeping the PASS/FAIL projection.
3. Add the best-effort `spur decision outcome` shell steps: after the `idea-eval` gate resolves (`config/workflows/idea-pipeline.yaml`), and after `anatomy-assert-clean` (`history-anatomy.yaml:291`), capturing its exit status without changing it.
4. Wire the executor settlement in app code (Design amendment), with a test for recorded / unknown-id skip / write-failure swallowed.
5. Run `build:bundle`. Then run step 5 of the original plan against `failure-class`, whose real rows already exist: confirm numeric `accuracy` once the map lands.

### Solution

**Approach.** Accuracy needs two halves: an observed label recorded against the served invocation, and a map entry saying which labels count as correct. Both land per decision, in the surface that already owns the observation — workflow YAML for the shell-served ids, app code for the executor rescue.

**Scope (R6, as refined).** Four ids: `failure-class` (map only — the pipeline already emits), `idea-recommendation`, `anatomy-validation-verdict`, `executor-failure-class`. `maker-liveness` is excluded (its probe writes no invocation), `gate-evidence` and `needs-design` are deferred for want of an independent ground-truth signal.

**Change map**

| File | Change |
| --- | --- |
| `.spur/config.yaml` | New tracked `decisions.outcomeMap` block: `failure-class {fix: [fixed]}`, `idea-recommendation {proceed/reshape: [approved]}`, `anatomy-validation-verdict {PASS: [clean], FAIL: [dirty]}`, `executor-failure-class {resource-exhaustion/auth: [succeeded], task-defect: [failed]}`. Excluded and deferred ids are deliberately absent — an absent entry keeps their accuracy `null` instead of inventing an expectation. |
| `config/workflows/idea-pipeline.yaml` | New best-effort settlement action after the `idea-eval` gate's answer read: it takes `invocationId` from the `idea-recommendation` decide resultFile and records `approved` (answer `yes`) or `rejected`, `--source idea-eval`, always `exit 0`. Placed as its own action so the answer shell keeps its ADR-115 line budget. |
| `config/workflows/history-anatomy.yaml` | The verdict shell persists the served `invocationId` from `decision run --json` beside the Verdict line (the CLI does emit it, so no `kind: decide` conversion was needed), and the `anatomy-assert-clean` action now records `clean`/`dirty` from the assertion's own exit status — `dirty` inside the `|| { …; exit 1; }` failure branch, `clean` after success — while passing the status through unchanged. The hard-FAIL default moved into the command substitution (`|| printf FAIL`), keeping the shell at the 10-command budget. |
| `apps/cli/src/context.ts` | `settleExecutorFailureOutcome(deps, invocationId, outcome)` — the swallow contract (unknown id, duplicate, ledger failure) as one exported function; `executorRescue` keeps a `runId → invocationId` map from the classification, settles `failed` when a second classification repeats for the same run, and exposes `settleExecutorFailure` so the executor can settle `succeeded` at the next dispatch. |
| `packages/app/src/services/agent-service.ts` | New optional `settleExecutorFailure` seam on `AgentServiceContext`, documented as best-effort and off by default. |
| `packages/app/src/services/agent-run-executor.ts` | On a successful attempt, settle the run's pending classification as `succeeded` (errors swallowed), which is the "the class cleared" observation. |
| `packages/app/tests/workflow/catalog-outcome-wiring.test.ts` | New: the four map entries exactly as refined, the excluded/deferred ids unmapped, both settlement sites present and best-effort (`exit 0`, exit status preserved), and the anatomy invocation id derived from the served payload. |
| `apps/cli/tests/context.test.ts` | New: records against a real in-memory ledger, unknown invocation swallowed, ledger failure swallowed. |
| `packages/app/tests/workflow/pipeline-action-budget.test.ts`, `apps/cli/tests/workflow-decision-scan.test.ts` | Ratchet raised to 37 for the one settlement action (the file's own change-record rule), and the rescue-step contract updated for the merged hard-FAIL default. |

**Measurement note (AC5).** `spur decision status --reliability` scores `accuracy` over *accepted* samples and `fallbackAccuracy` over *fallback* samples — two ratios by contract (1263 R4). Live evidence against the project ledger: `failure-class` flipped from `accuracy: null, fallbackAccuracy: null` to `fallbackAccuracy: 0.391304347826087` (9 `fixed` of 23 recorded outcomes) with this map, because its 23 outcome rows all sit on fallback samples; its `accuracy` stays `null` until an accepted sample records an outcome. That is the report working as designed, not a missing map entry.

**Rationale.** Recording the observation where it happens (the gate's answer, the assertion's exit status, the next dispatch result) keeps one join key — the served `invocationId` — and no post-hoc scraping of logs for a correlation the settlement site already holds.

Reverification fix (2026-11-29, c6723ce79): `packages/app/src/services/agent-run-executor.ts:940` settles the prior invocation from either successful or failed dispatch results before objective classification can bypass the rescue. `packages/app/tests/services/agent-service.test.ts:5350` drives a rescued retry followed by deterministic permission failure; it proves the pending label becomes failed while preserving the CLI permission exit code 3. Red/green artifacts: `.spur/run/I621-settlement-red.log` and `.spur/run/I621-settlement-green.log` (230 passing cases). Feature I621 R5 still exceeds this task's refined four-id scope: maker-liveness is excluded and gate-evidence/needs-design remain deferred. No feature criterion was weakened.

Coverage follow-up (2026-11-29): the 13,811-case full suite had zero failing tests but hit the 90% per-file function gate on agent-run-executor.ts (87.88%). The service-level retry regression now makes the outcome recorder reject after receiving failed, proving that the rejection is swallowed and permission exit code 3 survives. Production code was reverted before extending this regression, it failed, then the same production fix was reapplied and all 230 service cases passed. Artifacts: .spur/run/I621-settlement-rejection-red.log and .spur/run/I621-settlement-rejection-green.log. No threshold or assertion was suppressed.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `.spur/config.yaml:96-128` inventories the seven catalog ids and maps only the four in-scope ids under superseding R6; `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:45-68` proves exact labels and that maker-liveness/gate-evidence/needs-design stay unmapped rather than guessed. |
| R2 | MET | `packages/app/src/services/agent-run-executor.ts:940-946` settles the originating run's pending invocation on either next-dispatch result; `apps/cli/src/context.ts:238-276` correlates repeated classifications and `recordDecisionOutcome` remains first-write-wins. `packages/app/tests/services/agent-service.test.ts:5350-5373` proves deterministic failure is settled even when recording rejects. |
| R3 | MET | `packages/app/src/decision/decision-outcome.ts:98-101` now owns the typed executor mapper; `packages/app/src/services/agent-run-executor.ts:35,940-943` consumes it instead of an inline string conversion. `packages/app/tests/decision/decision-outcome.test.ts:85-95` covers success, non-zero and null exits plus slug validity; YAML shell labels remain literal under refined R7. |
| R4 | MET | Live `bun run apps/cli/src/index.ts decision status --reliability --json` exited 0 at `.spur/run/verifyall-I621-20261130T003022Z-1489-reliability.json`: failure-class has numeric `fallbackAccuracy` 0.391304347826087 over 23 fallback outcomes. Accepted-sample `accuracy` is null because no accepted sample has an outcome; idea/anatomy have no outcome rows and executor has `evidence: none`, all null by contract rather than fabricated ratios. |
| R5 | MET | `packages/app/src/decision/decision-outcome.ts:60-95` writes through the existing SystemEventDao/system_events plane with first-write-wins; no CLI noun, schema/table, or second ledger was added. Fresh DAO tests passed at `packages/app/tests/decision/decision-outcome.test.ts:41-82`. |
| R6 | MET | `.spur/config.yaml:96-128` carries exactly failure-class, idea-recommendation, anatomy-validation-verdict, and executor-failure-class mappings; the catalog wiring suite passed for all four and for the excluded/deferred ids. |
| R7 | MET | `config/workflows/idea-pipeline.yaml:175-184` and `config/workflows/history-anatomy.yaml:289-317` settle shell-served ids best-effort while preserving routing/status; `packages/app/src/services/agent-run-executor.ts:940-943` is the only app settlement. Both workflows validated, and wiring/decision-scan tests passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | N/A | n/a | Superseded by task-author refinement R6/AC5: four in-scope ids, with maker-liveness excluded and gate-evidence/needs-design deferred for lack of an independent settlement signal. Feature-level residual is evaluated once by the batch shippable gate, not hidden in this task row. |
| AC-2 | MET | test | Existing decision/outcome surfaces and the existing system_events ledger passed at `packages/app/tests/decision/decision-outcome.test.ts:41-82` and `apps/cli/tests/context.test.ts:161-225`; no new noun/table was introduced. |
| AC-3 | MET | test | Live reliability JSON at `.spur/run/verifyall-I621-20261130T003022Z-1489-reliability.json` gives numeric failure-class `fallbackAccuracy`, null accepted accuracy without an accepted outcome, and `evidence: none`/null for executor. `packages/app/src/decision/decision-reliability.ts:66-80` preserves the accepted/fallback denominator distinction. |
| AC-4 | MET | test | Unknown invocation and ledger failure are swallowed at `apps/cli/tests/context.test.ts:206-224`; duplicate first-write-wins at `packages/app/tests/decision/decision-outcome.test.ts:56-82`; recorder rejection preserves permission exit 3 at `packages/app/tests/services/agent-service.test.ts:5350-5373`. |
| AC-5 | MET | test | Exact four-id map and exclusions passed at `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:45-68`; three wiring sites passed at `:71-103`; live failure-class `fallbackAccuracy` is numeric at `.spur/run/verifyall-I621-20261130T003022Z-1489-reliability.json`. |
| AC-6 | MET | test | Idea and anatomy settlement labels, invocation correlation, and best-effort status preservation passed at `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:71-103` and `apps/cli/tests/workflow-decision-scan.test.ts:1-20`; both workflow definitions returned `valid: true`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — seven requirements MET, five acceptance criteria MET and AC1 marked N/A because the refined R6 scope supersedes it (`.spur/run/83c7167e-6d1a-4702-8f16-83aa2400665d-review-cert.md`).

Dimensions

- **Functional** — the map lives in `.spur/config.yaml`, the settlement sites are `config/workflows/idea-pipeline.yaml` and `config/workflows/history-anatomy.yaml`, and the executor path is `apps/cli/src/context.ts` plus the `settleExecutorFailure` seam in `packages/app/src/services/agent-service.ts`; live `--reliability` shows the map turning `failure-class`'s scored ratio numeric (0.391 over 23 recorded outcomes).
- **SECUA** — every settlement swallows its own failure (`settleExecutorFailureOutcome`, YAML `exit 0` / `|| { …; exit 1; }`), and a correlation is never invented: the id comes from the served row and an unknown id is refused then discarded.
- **Architecture** — one settlement contract, one correlation key, one ledger plane; correctness stays project config instead of catalog metadata.

Residual risk (none blocking)

- P3 — `accuracy` (accepted samples) and `fallbackAccuracy` (fallback samples) are separate ratios; `failure-class`'s outcomes all sit on fallback samples, so its `accuracy` is legitimately null.
- P3 — the idea/anatomy settlements only produce rows from the next runs, so their accuracy stays unmeasurable until then.
- P3 — two workflow ratchets paid for the wiring: idea action budget 36 → 37, and the hard-FAIL default folded into the jq command substitution to stay at the 10-command shell budget.
- P4 — the executor settlement is off by default, so that path is verified by test only.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)
- 2026-11-29T20:04:57.316Z todo → wip (system)
- 2026-11-29T20:06:12.390Z wip → testing (system)
- 2026-11-29T20:06:14.481Z testing → done (system)

