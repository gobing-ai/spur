---
kind: design
title: Decision observability and staged workflow adoption
status: accepted
created_at: 2026-10-06
updated_at: 2026-12-20
related: [ADR-134, ADR-125, feature D961, feature D9611, decision-catalog.md]
tags: [decision, events, workflow, observability]
---

# Decision observability and staged workflow adoption

## 1. Issue and scope

`spur decision` (feature D961, [decision-catalog.md](decision-catalog.md)) serves catalog decisions,
but nothing records them. `DecisionService.decide`
(`packages/app/src/decision/decision-service.ts:182`) returns a `ServedDecision` and emits no
event. Feature D9611 cannot start adopting decisions in workflows until reliability evidence exists
(ADR-134), and today there is no evidence to collect.

Feature D9611 owns two things:

1. **Observability.** The decision lifecycle is published on the system event bus and stored in
   `system_events`. A reliability report is built from those events.
2. **Adoption.** Every shipped workflow step is audited (§4), and decision points move one slice
   at a time (§5). Each slice must cite reliability evidence before it starts.

**Out of scope:**
- Replacing deterministic PASS/FAIL checks with model calls.
- Changing bundled operator gates away from `mode: never`.
- Upstream hooks in `@gobing-ai/ts-ai-decision`. `DecisionHub` has none, and the Spur wrapper
  already holds every field the events need.

## 2. Context and constraints

- **One seam.** Every decision passes through `DecisionService.decide`: CLI `spur decision run`
  today, and the workflow `decide` action after slice S4. Emitting events there covers both
  callers. The workflow `decide` action's current inline-question path (`runDecide`) emits through
  the same payload module until S4 routes catalog-backed decides through the service; the
  inline-question form never reaches the service, so nothing is emitted twice.
- **Event catalog contract.** Every name is registered in `BASE_CATALOG`, has a presenter in
  `SYSTEM_EVENT_PRESENTERS`, and belongs to a `SystemEventSource` that has a `SOURCE_PROFILES`
  row (`packages/app/src/services/event-names.ts:14`, `:76`). The model for decision events is
  `agent.invoke.start`/`exit` (`event-names.ts:281`).
- **Persistence.** The CLI stores events through `attachSystemEventLedger`. It is wired today for
  `task`/`agent` commands (`apps/cli/src/commands/agent/shared.ts`) and workflow run/continue.
  `spur decision run` is not wired.
- **Payload privacy.** Decision inputs can contain task text, and evidence can contain diffs.
  Payloads therefore carry only metadata, and maker errors are redacted and bounded the same way
  as agent stderr.

## 3. Event contract

### 3.1 Names and ordering

| Event | When | Severity |
| --- | --- | --- |
| `decision.rejected` | A caller mistake throws (`UnknownDecisionError`, `UnknownDecisionMakerError`, `DecisionCatalogError`, and — since task 1113 — `DecisionInputError` from pre-validation). It fires before any maker call, and no `start` follows. | error |
| `decision.start` | The decision id, input and maker are resolved (input is validated by `resolveDecisionInput` before this fires), and the maker is about to be called. | info |
| `decision.success` | `source: model`, `reason: accepted` | info |
| `decision.failure` | `source: default`, and the reason is one of `low-confidence`, `no-backend`, `timeout`, `error` | warning (`error` reason → error) |
| `decision.end` | Always fires after `start`, after `success`/`failure`. | info |

The order is fixed: `start → (success | failure) → end`, or `rejected` alone. All events from one
call share an `invocationId`, a uuid minted at `start`. `decision.failure` means a fallback was
served. It does not mean a crash: the caller still receives a value. The `inferSeverity` suffix
rule does not match `failure`, so the producer stamps `severity` in the payload (event-tracking §8).
Since task 1113, a caller-input mistake is caught before `start`: `DecisionService.decide`
pre-validates with the same upstream `resolveDecisionInput` the hub runs, so a bad parameter emits
`rejected` with `errorKind: 'input'` and never opens a lifecycle (no maker call, no `start`). An
unexpected post-start throw is a backstop: the service emits `failure` (`reason: 'error'`) before
`end`, keeping the fixed order.

Correlation sources (task 1113). The engine injects a `__workflowName` run var next to `__runId`
on the run-var seam (`workflow-service.ts`); the shell action additionally exports `__nodeId` to
child env. The workflow `decide` action and the gate build correlation via
`decisionCorrelationFromVars` / `loadRunCorrelation` (read from the run row + effective-vars
snapshot), so `workflowName` and `wbs` are present when the run has them. `wbs` is included only
when it matches `^\d{4}$` and is not `0000` (the placeholder default counts as absent).
Rescue shell steps that call `spur decision run` adopt the run from env: a non-empty `__runId`
makes every command event carry `caller: 'workflow'` plus the full correlation (`__workflowName`,
`__nodeId`, `wbs`); without `__runId` behavior is unchanged (`caller: 'cli'`, no correlation).
Correlation values pass through the standard ledger redaction, so a name containing an
`sk-…`-shaped substring (for example `task-pipeline`) is masked in persisted rows; `runId`,
`nodeId` and `wbs` survive and remain the join keys.

### 3.2 Payloads (metadata-only)

Common fields on every event:

- `invocationId`, `decisionId`, `caller` (`cli` | `workflow` | `gate` | `executor` | `mcp`)
- `correlation`: `{ runId?, workflowName?, nodeId?, wbs? }`. These come from the caller and are
  never inferred.

Per event:

| Event | Extra fields |
| --- | --- |
| `start` | `type` (`choice` / `noul` / …), `maker`, `makerSource` (`flag` / `config-decision` / `config-default` / `catalog-decision` / `catalog-default`; `inline` for the workflow inline-question path), `catalogLayer`, `inputKeys[]`, `evidenceDigest?` (sha256 of the bounded evidence), `minConfidence` |
| `success` | `value`, `confidence`, `maker` |
| `failure` | `reason`, `fallbackValue`, `confidence \| null`, `maker`, `error?` (redacted, ≤ 512 chars) |
| `end` | `durationMs`, `value`, `source`, `reason`, `maker`, `confidence` |
| `rejected` | `errorKind`, `message` (redacted), `maker?` |

`value` is allowed in payloads because it is always a member of the catalog's closed vocabulary.
Input values and evidence text are never included.

### 3.3 Emission seam

`DecisionService.decide` accepts a per-call `bus` and `context` (`{ caller, correlation }`) on
`DecideOptions`. They are not passed to the constructor, because `getDecisionService` caches one
instance per process. Payloads are built in one module, `packages/app/src/decision/decision-events.ts`.
Until S4, the workflow inline-question `decide` runner emits through the same module (caller
`workflow`, makerSource `inline`; reason `disabled` emits nothing). The flow is:

1. Resolution and input errors emit `rejected` (input mistakes carry `errorKind: 'input'`), then
   rethrow. Input validation runs before `start`.
2. `start` fires around `hub.decide`.
3. The result maps to `success` or `failure` (`failure` also covers an unexpected post-start
   throw: the service emits it with `reason: 'error'` before rethrowing).
4. `end` always fires.

The per-call digest source is `instructions` when it is a non-empty string, else a string
`evidence` input (the gate path), so gate events carry `evidenceDigest`.

Emission is best-effort. A bus listener error never changes the decision result. The new source
`decision` gets a `SOURCE_PROFILES` row with producer `spur` and subsystem `decision`.

`spur decision run` and the workflow `decide` action attach `attachSystemEventLedger` (CLI) or
use the run's existing bus (workflow). This makes the events visible to the Board SSE stream and
to `workflow trace <runId>`.

### 3.4 Reliability report

`spur decision status` gains a reliability view. The CLI surface is chosen in the slice that
implements it, under the existing `decision` noun; any new public verb needs operator consent.
The view reads `system_events` where source = `decision` and groups by `decisionId × maker`. For
each group it reports:

- `samples`
- `acceptedRate`
- `fallbacks{reason: count}`
- `medianConfidence`
- `p50/p95 durationMs`
- `firstSeen`/`lastSeen`

It never calls a maker. A decision with zero rows reports `evidence: none`. This report is the
evidence each adoption slice cites.

**Accuracy (task 1263, feature D9611).** Acceptance alone cannot say whether a maker is *right*:
`review-failure-class` was accepted 15/15 at confidence 1.0 and only ever answered its own
fallback. The report therefore also joins recorded outcomes by `invocationId` and adds, per group:
`outcomes` (recorded outcomes by label), `accuracy` (correct accepted answers ÷ accepted answers
with an outcome) and `fallbackAccuracy` (the same over fallback samples). Both ratios are null when
the decision has no `decisions.outcomeMap` entry or no sample recorded an outcome — an unknown
expectation is not a wrong answer.

The outcome side is a verb, not a model judgement: a decide step writes its invocation's ledger key
into the result row (`invocationId`, plus the real `evidenceDigest` instead of the hard-coded
null), and a later shell step or operator records what happened —
`spur decision outcome <invocation-id> <outcome>` with `--review-severity <wbs>` (worst Review
finding, resolved rows included) or `--gate-status <run-id>` (PASS → `fixed`, else `not-fixed`).
First write wins; every step ends in `exit 0`, so recording never changes routing. The
`task-pipeline` records `failure-class` on the recheck visit (it scores the previous visit's answer). What each value *should* have
produced is Spur config (`decisions.outcomeMap`), never a catalog field: the catalog schema belongs
to ts-libs (ADR-033) and this mapping is Spur's reading of Spur's own artifacts.

#### 3.4.1 Readiness view (the default `status` output, feature D96111; extended by 1560)

The default output answers a different question than §3.4: not "how well did this maker do" but
"is this maker registered, configured, and actually working". Four marks are reported separately,
because collapsing them hides the state that matters most — registered and configured with zero
recorded rows is *never used*, and recorded rows with zero accepted is *never once succeeded*.

| Mark | Source | Reads as |
| --- | --- | --- |
| `registered` | `DecisionService.status().registeredMakers` | the registry holds this name |
| `STATIC` (1560) | `DecisionMakerRegistry.configured()` | its static options/env are present — configuration only, never reachability |
| `configured` | `decisions.maker`, `decisions.makers.<id>` | a config key names it (`—` for the catalog floor) |
| `recorded` | the `decision.end` ledger, folded per maker and matched per `(decisionId, maker)` | it has served at least once |
| `proven` | `--probe` | it answered one live liveness decision just now |
| `ACCURACY` (1560) | `--reliability` aggregation with `decisions.outcomeMap` | `unknown` until labelled outcomes exist; `fb …` marks a fallback-only pair |

**Additive status contract (1560).** `status()` also reports `makerCapabilities` (per built-in:
`staticConfigured` from the registry plus `requirements` guidance — credential/option names or a
setup sentence, never a value), `effectiveDefaultMaker` (`config-default` or `implicit-default`;
`kev-local` is the floor since 1559), `workflowSwitches` (the three decision switches, normalised to
`false` on absence) and `staleOverrides` (configured ids no loaded catalog serves). Advisories never
enter `errors` and never flip `ok`. The readiness overlay adds `evidenceWindow`
(`{since, basis: 'retained-ledger'}`) and a per-pair `quality` block with the aggregation's own
figures; a pair with no recorded rows carries no `quality` block at all, so "never exercised" is
never mistaken for a zero score. `--reliability` keeps `{generatedAt, groups}` and carries the same
`evidenceWindow`.

**Layout contract.** One status line (`decision status — OK|FAILED (n errors)`, then the decision
count, maker count, configured default maker and recorded total), then errors when there are any,
then a `Makers` table, a `Decisions` table and a `Catalog` block. Both tables carry a header row
and pad every column to its widest cell; empty cells render `—` and failures render `✗`. `LAST SEEN`
preserves the full recorded timestamp. Values
never render as raw JSON: the layer counts, duplicates and overrides render as `name value` pairs.
`SERVES` is a count — the ids are the `MAKER` column of the Decisions table — while the full id
list stays on `makers[].serves` in `--json`. The renderer follows the readiness shape
`agent doctor` established (`packages/app/src/services/agent-doctor-report.ts:385`).

**Evidence.** The `recorded`/`accepted`/`lastSeen` columns come from the same recorded
`decision.end` rows as §3.4, folded per maker (`DecisionStatusReadiness` in
`packages/app/src/decision/decision-status-readiness.ts`). The default output therefore reads the
ledger — it already opened the project database — but still constructs no maker. Evidence matches
on `(decisionId, maker)`, never on the id alone: a decision whose configured maker changed has no
evidence for its new maker, which is the honest answer to "is this maker working for this
decision".

**Probe (`--probe`).** Opt-in, because it is the one `status` path that calls a maker:

- The liveness entry is validated even when no effective makers exist; a missing entry or duplicate
  liveness id fails before any maker call. Each distinct registered effective maker is asked once,
  sequentially, through the real resolution → validation → maker → fallback seam.
- The maker comes from a probe-only registry whose drivers carry the probe budget (`timeoutMs` for
  the hosted backend, `startupTimeoutMs` / `requestTimeoutMs` for the local ones), plus a
  wall-clock backstop for a driver with no budget of its own. A cold local model therefore gets its
  real load budget instead of a short race, and a dead backend reports `timeout` rather than
  blocking the report.
- `maker-liveness` declares `minConfidence: 0`: the probe asks whether the maker *answered*, so a
  working maker reporting low confidence is a pass. A fallback reason (`no-backend`, `timeout`,
  `error`) is a failure mark.
- The probe passes no event bus and no decision log, so it emits no `decision.*` event and writes
  no `decision_logs` row: the `recorded` column can never be satisfied by the probe that checks it.
- Backend fallback results never change the exit code; caller and catalog faults still fail the command.
  Per-maker results stream as `probing <maker>: <outcome>` to stderr, including with `--json`, while the
  report is built. The cell spells the reason for an operator (`no backend`, `timed out`, `errored`,
  `low confidence`); the raw taxonomy value stays on `probes[].reason`. `--probe` with `--reliability`
  is refused as a caller mistake before any maker call.

**JSON.** `--json` stays additive: `ok`, `layers`, `loadErrors`, `duplicateIds`, `registeredMakers`,
`configDefaultMaker`, `configDecisionMakers`, `perDecision` and `errors` keep their names and
meaning; `perDecision[]` gains `type`, `layer`, `minConfidence` and `evidence`, and the payload
gains `makers[]` and — only under `--probe` — `probes[]`.

### 3.5 Decision log (`decision_logs`)

The `decision.*` lifecycle events of §3.3 are stored in `system_events` with every other source.
They stay metadata-only and are capped together with the rest. `decision_logs` is a separate table
of **decision records, not events**: one row per invocation, holding the input the maker actually
saw, the answer it gave, and where the time went. Its primary key is the `invocationId`, so a record
joins its events. The table is owned by `packages/domain` (migration `0052`), and the DDL is
mirrored in `packages/domain/src/migrations.ts`.

| Column | Content |
| --- | --- |
| `id` | `invocationId` (PK) |
| `decision_id`, `decision_type` | Catalog id or inline-question id, and the decision type |
| `caller` | `cli`, `workflow`, `gate`, `executor` or `mcp` |
| `run_id`, `workflow_name`, `node_id`, `wbs` | Correlation. Null when the caller did not pass it. |
| `maker_name` | Name of the registered `DecisionMaker` that served the call: the registry key, the same as `ServedDecision.maker`. Not null for served calls; null for a `rejected` call that failed before a maker resolved. Used to compare makers and to select data for maker fine-tuning. |
| `maker_source`, `catalog_layer`, `catalog_source`, `min_confidence` | How the maker was chosen, and catalog resolution |
| `question` | Inline-question text, or null for catalog ids. Redacted, ≤ 2 KiB. |
| `input_json` | The decide input, redacted with the built-in pattern plus configured secrets, ≤ 16 KiB, with a `"truncated": true` marker when cut. Null when `decisions.log` is `metadata`. |
| `input_keys_json`, `evidence_digest` | Always stored, even when input capture is off |
| `outcome` | `accepted`, `fallback` or `rejected` |
| `value`, `fallback_value`, `source`, `reason`, `confidence` | Served result. `value` is null for `rejected`. |
| `error` | Maker error or rejection message, redacted, ≤ 2 KiB |
| `started_at`, `ended_at`, `duration_ms` | Wall clock |
| `phases_json` | `[{ phase, startedAt, durationMs }]` with phase ∈ `resolve`, `evidence`, `maker`, `serve`. Only phases the caller observed are listed; `maker` covers the one maker call (the outcome's `durationMs`). |
| `schema_version` | `1` |

Indexes: `(started_at)`, `(decision_id, started_at)`, `(maker_name, started_at)`, `(run_id)`.

**Derived confidence level.** Reads and decide receipts expose `confidenceLevel`: `HIGH` (≥ 0.8, the
catalog's strictest `minConfidence` bar — `review-failure-class`), `MEDIUM` (≥ 0.5), `LOW` below. The
derivation is computed at read/receipt time from `confidence` and never stored; absent, NaN or
out-of-[0,1] values fail conservative to `LOW`, so a broken maker value cannot present as HIGH.
Verified at the transport boundary by the `decisionLogRowSchema` enum; the Board's Decisions
Detail drawer renders the level beside the raw value (`HIGH · 0.9 (min 0.8)`, root `DESIGN.md`
§ Product UI — Decisions).

**Write seam.**
- The §3.3 emitter module builds the row and inserts it once, at `end` (or at `rejected`), through
  a `DecisionLogDao` that the caller passes in. That is the CLI context DB, the workflow service DB,
  the inline driver's `projectDb.adapter`, the gate evaluator's DB, or the MCP server's project DB.
- The write is best-effort, like emission: a failed insert is warned and swallowed, and it never
  changes the decision result.
- With no DAO passed, nothing is written.

**Retention.** After each insert, rows beyond the newest 10,000 are deleted by `started_at`.

**Config.** One key, `decisions.log`: `full` (default) | `metadata` | `off`.
- `full` writes every column.
- `metadata` writes the row but nulls `input_json` and `question`, for projects whose inputs are too sensitive to keep even after redaction.
- `off` writes no rows.
- Events are not affected by any of these values.

### 3.6 Board Decisions tab

The Observability module gains a `decisions` tab, placed after Routing. The default range is all
retained invocations, and an explicit shell range narrows the KPIs and rows. MCP
`sp_decision_run` uses the same lifecycle bus and log sink as other catalog callers, with
caller `mcp`. CLI and server-native dispatch both use the shared executor rescue. When there is
no run event bus, the rescue attaches a local ledger tap and flushes it before returning. It is
served by:

- `GET /api/observability/decisions`:
  - Query params: `since`, `decisionId`, `maker` (matches `maker_name`), `outcome`, `caller`, `runId`, `limit` ≤ 200, and `before` (cursor `started_at|id`).
  - Returns `{ rows, summary: { count, acceptedRate, fallbackRate, p95DurationMs }, facets: { decisionIds, makers }, nextCursor }`.
  - List rows omit `input_json`, `question` and `phases_json`.
- `GET /api/observability/decisions/:id`: the full row, or 404.

Both are Zod schemas in `packages/contracts/src/observability.ts`. The handlers in
`apps/server/src/modules/observability/index.ts` call a `packages/app` query service. UI rules live
in root `DESIGN.md` § Product UI — Decisions.

## 4. Workflow audit (`config/workflows/*.yaml`)

Classes:

- **adopt**: an inline AI decision moves to a catalog id.
- **rescue-only**: a deterministic parse stays first, and a catalog decision runs only on output
  the parse cannot classify.
- **keep-deterministic**: an exact check where a model would be a regression.
- **keep-human**: an operator taste gate.

| Workflow · step | Today | Class | Catalog id · choices · fallback |
| --- | --- | --- | --- |
| task-pipeline · `triage` (`task-pipeline.yaml:603`) | catalog `decide` — re-keyed by task 1262 to `task-semantic-risk` (noul, fallback `true`); `task-triage` retired as duplicated by the deterministic pre-guard | retired (2026-11-13): the lane is a deterministic diffstat rule — docs/tests-only → fast, sensitive or >400 lines → safety, else standard | — |
| task-pipeline · `test-fail-triage` (`task-pipeline.yaml:667`) | catalog `decide` — migrated (task 1115) | adopted | `failure-class` · fix/stop · fix |
| task-pipeline · `review-fail-triage` (`task-pipeline.yaml:758`) | retired by task 1262 R6 — the review status file plus the attempt cap is the whole signal (15/15 runs answered the decision's own fallback) | retired | — |
| executor · `agent-run-executor` unmatched dispatch failure (`agent-run-executor.ts:672`) | catalog `decide` behind `workflows.executorFailureDecisionMaker`, off by default (task 1264) | adopted (opt-in) | `executor-failure-class` · resource-exhaustion/auth/task-defect · task-defect, minConfidence 0.85 |
| idea-pipeline · recommendation (`idea-pipeline.yaml:154`) | awk over `## Recommendation` → `unknown` pauses | rescue-only | `idea-recommendation` · proceed/reshape/drop · *pause* (fallback writes `unknown`). Asked only when the parser says `unknown`, on the last 1,900 bytes of the report (task 1723) |
| idea-pipeline · `needs_design` (`:140`) | agent-written JSON. A missing or corrupt file means design. | keep-deterministic since task 1723: no maker answered it reliably | `needs-design` stays in the catalog for recorded history; no workflow calls it |
| history-anatomy · validation verdict (`history-anatomy.yaml:270`) | shell normalization of `Verdict:` lines; rescue shell step after it | rescue-only | `anatomy-validation-verdict` · PASS/FAIL · FAIL. Any exact `Verdict: FAIL` line short-circuits to FAIL without calling a maker. |
| 4 operator gates: idea-eval, design-approval (`idea-pipeline.yaml:156/299`), task-pipeline approve (`task-pipeline.yaml:706`), wrapup branch cleanup (`wrapup-pipeline.yaml:197`) | `hitl.confirm` `mode: never` | keep-human (bundled). In evidence-mode overrides, the decision is catalog-backed. | `gate-evidence` · yes/no · defer to operator |
| wrapup gates; history structure-gate; task-pipeline `command.gate`s | exact status files | keep-deterministic | — |
| feature-lifecycle, task-lifecycle | status transitions | keep-deterministic | — |

The bundled operator-gate count fell from 7 to 4 under feature D66 (2026-10-18): task 1250 folded
idea-pipeline's `feature-check` and `batch-create` gates into the typed entry gate and `decide`
routing, and task 1251 retired the wayfinder definition that carried the seventh.

The evidence-mode confirm path routes through `DecisionService` (`gate-evidence`, slice S7, task
1099; `decision-hitl-responder.ts:473`), so override gates get catalog entries and lifecycle events.
Select gates and callers without an injected service keep the legacy `defaultDecisionMaker().choice`
path (`decision-hitl-responder.ts:365,544`).

## 5. Staged roadmap

| Slice | Delivers | Starts when |
| --- | --- | --- |
| S1 | Event catalog entries, presenters, the `decision` source, and emission in `DecisionService` | now |
| S2 | Ledger wiring for `spur decision run` and the workflow bus, plus correlation passing | S1 |
| S3 | Reliability report over `system_events` | S2 |
| S3b | `decision_logs` table and Board Decisions tab (§3.5–§3.6, task 1100) | S2 |
| S4 | Task 1094: catalog-reference `decide` and the inline deprecation warning (framework; no shipped workflow change) | S2, task 1113 |
| S4a–c | Tasks 1114–1116: migrate `task-triage`, `failure-class`, `review-failure-class`, one per slice | 1094, plus S3 evidence for that id meeting the operator-recorded bar (reachable-maker samples only) |
| S5 | `idea-recommendation` + `needs-design` catalog entries and rescue paths in idea-pipeline | S3 evidence for both ids (gathered with `spur decision run`) |
| S6 | `anatomy-validation-verdict` rescue in history-anatomy | S3 evidence |
| S7 | Evidence-mode operator gates use `gate-evidence` through `DecisionService` | S3 evidence |
| S8 | Remove inline `decide` options, and make validation reject inline questions in shipped workflows (R2) | S4–S7 landed, plus one release of deprecation |

Each slice is reversible on its own. Rescue slices keep the current deterministic route, and the
decision fallback reproduces today's behavior.

## 6. Tradeoffs and risks

- **Seam vs. upstream hooks.** Emitting in the Spur wrapper avoids a library release. If a second
  consumer of `ts-ai-decision` needs events, move them upstream and keep these names.
- **`failure` naming.** The operator's requested name is kept. "Fallback served" is documented
  explicitly so that dashboards do not read it as a crash.
- **Rescue latency.** A maker is called only when the deterministic parse fails, so the happy
  path costs nothing.
- **Report surface (closed 2026-10-07, task 1096).** Chosen: `spur decision status --reliability
  [--since <iso>] [--json]` — `status` already owns readiness reporting, so a flag is the smaller
  surface change; operator consent for the new public flag was granted. A separate `decision
  report` verb was rejected.
- **Probe surface (2026-10-11, feature D96111).** Chosen: the readiness marks render in the default
  `status` output, and `--probe` is the one opt-in maker call. Readiness is what the operator asked
  `status` for, so a second verb would fragment the answer across two commands; `--probe` is a flag
  because it is a live, budgeted, potentially slow call that a readiness read must not cost by
  default. `--json` grows additively rather than reshape, so machine consumers and the Board are
  unaffected.
- **Probe writes nothing (feature D96111).** A probe result is deliberately not persisted — no event,
  no `decision_logs` row. Tradeoff: a probe run leaves no audit trail, and "was this maker working
  last Tuesday" is answerable only from real decision traffic. Accepted because a recorded probe
  would inflate the very evidence the report shows beside it. Upgrade path: record probes under
  their own `decisionId` (`maker-liveness` already isolates them) if an audit trail is ever needed.
- **Probe deadline (feature D96111).** The per-driver budget is authoritative and the wall-clock
  backstop only covers drivers without one. A local-model probe can therefore take its full load
  budget, and a timed-out call is abandoned rather than cancelled — the in-process ONNX runtime
  exposes no cancellation, so a wedged weight load can hold the process open after the report
  is printed. This is an upstream provider gap; the probe's own side effects are nil, so nothing is
  written after the deadline.
- **`laya-local` process lifetime (corrected 2026-10-12).** The ~1 h block observed while
  implementing D96111 was not a missing driver budget — `startupTimeoutMs` (120 s) and
  `requestTimeoutMs` (30 s) already bounded the call, and the answer came back in ~1.5 s. The cause
  was lifecycle: the then-current `createLayaDriver` kept a warm Python worker for the client's
  lifetime and exposed no disposal, and the worker's open pipes kept the calling process alive
  indefinitely (reproduced: result printed at 1.4 s, process still running at 150 s, and it exited
  the instant the worker was killed). `DecisionService` owned and released that client at the
  process boundary, so a one-shot command exits normally; the per-driver probe budget stays as the
  deadline for a call that does not answer.
- **Current state (2026-12-03, task 1529).** ts-libs 0.9.1 retires that worker: `laya-local` is an
  upstream built-in provider that loads its own ONNX agent from `LAYA_MODEL_DIR` through the
  optional `onnxruntime-node` peer, Spur builds no client, and the release path is the upstream
  seam — `DecisionService.dispose()` delegates to `DecisionMakerRegistry.dispose()`
  ([decision catalog](decision-catalog.md) §3.3).

## 7. D9612 status and improvement loop (2026-12-08)

Extend existing DecisionService, readiness overlay, CLI renderer and outcome/reliability aggregation.
Keep existing JSON keys, their meanings and exit semantics. `configuredBy` still means selected by
config; add separate prerequisite readiness rather than reinterpreting that field.

Catalog loading receives the composition root's embedded schema map through DecisionService,
including CLI, server MCP, workflow and self-status callers. The config loader owns schema
resolution; both JSON-schema and SDK semantic validation remain enabled in standalone binaries.
The service cache includes schema-map identity. The released `@gobing-ai/ts-ai-decision` 0.9.7
provides the catalog resolver passthrough directly, replacing the earlier local patch.

**§7.1 is implemented by task 1560** — the shipped behaviour is documented in §3.4.1. Task 1561
implements the bounded fixture evaluation in §7.2.

### 7.1 Actionable status

Show all eight makers, effective default/source, selection counts, missing prerequisites and next
actions without credential values. Separate catalog validity from backend availability and quality:
registration checkmarks do not establish live health. Report disabled `workflows.decideDecisionMaker`,
`workflows.hitlDecisionMaker` and `workflows.executorFailureDecisionMaker` switches and retired-id
overrides as advisories, preserving exit behavior for catalog/config faults.

Ordinary status constructs no maker, starts no process and makes no network call. Existing
`--probe` remains opt-in, bounded and limited to effective makers, with no production ledger/event
writes. Unprobed means unknown liveness. Keep acceptance, outcome coverage, accuracy, fallback
accuracy and latency distinct; reuse `--reliability`/`--since` and label the evidence window. Missing
outcomes/maps mean unknown quality. Do not invent a composite score. Human output prioritizes
degraded states and concrete next actions; JSON changes are additive.

### 7.2 Bounded improvement evidence

**Implemented by task 1561** as a rerunnable fixture-mode evaluation, not a product verb:
`apps/cli/tests/commands/decision-evaluation.e2e.test.ts` + `apps/cli/tests/fixtures/decision-evaluation.json`
run twelve authored labels through the real CLI/hub/persistence path with controlled wire answers, a
declared-fallback baseline on the same cases and an exported `schemaVersion: 1`
`report.{json,md}` (set `P2_DECISION_EVAL_DIR` to keep it).
The evidence report (pruned; `git show fb7aa4581b^:docs/reports/P2-decision-evaluation.md`) records the current run and the
unmeasured live candidates. Report fields: `provenance {libraryVersion, fixtureDigest, mode}`,
`cases[]` (`role`, served value/source/reason/confidence/duration, `primaryInvocationId` for primary
rows only, nullable attempt metadata and shadow-specific latency with unknown shadow model),
`summaries[]` (attempted/available/labeled, accepted and fallback correctness with
explicit denominators, p50/p95 of primary end-to-end calls, same-case fallback baselines, common
available-case comparisons, shadow calls, missing data) and `recommendations[]`
(`further-trial` \| `reject` \| `insufficient-evidence`, each citing cases). Zero denominators are
`null`; fixture or unavailable candidates can never support a live-superiority claim, and no run
edits config, thresholds, switches or rules.

Backend availability is independent of served fallback correctness: accepted and low-confidence
answers establish availability; backend errors do not. Unknown labels are excluded from accuracy
denominators. A missing shadow model or attempt list stays unknown instead of inheriting primary
metadata. A separate bounded wire comparison checks unchanged primary answers with a disagreeing
or failed shadow and records its additional calls outside the twelve-case report.

Start with existing decisions, redacted labeled replay cases and the declared-fallback baseline.
Use existing `decision run`, `decision outcome` and reliability seams to produce a repeatable report
with case identity, sample/outcome coverage, maker/model/library provenance where available,
attempts, served/fallback results, correctness, latency and unavailable candidates. Identify
evaluation runs separately so replay/shadow samples cannot inflate production reliability. Honor
redaction, log modes and retention; reuse D96112 provenance and mark missing metadata unknown.

Reuse upstream chain/shadow semantics where needed, with opt-in call/cost bounds. Chains advance
only on backend failures, never low confidence; no implicit hosted escalation is permitted. A
shadow preserves the primary served result, has separate attribution and redacted errors, and
cannot be scored as a primary invocation. Agreement is not accuracy. Report extra calls and the
slower-path latency. Compare candidates on common labeled cases and independently observed outcomes.

Recommendations name the candidate/decision, coverage, correctness against fallback and
latency/availability costs, with accept/reject/insufficient-evidence conclusions. Never mutate
config, thresholds, workflow switches or authority automatically. Broader adoption requires one
concrete gap with evidence of improvement; exact gates remain deterministic. No new public verb,
background optimizer, training system or storage plane is proposed.
