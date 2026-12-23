---
kind: design
title: "Observability and HTTP read contracts"
status: implemented
created_at: 2026-09-09
updated_at: 2026-12-21
related: ["0853", "0855", "0857", "0860", "0869", "0937", "1158", "1159"]
tags: [contract, observability, server]
---

# Observability and HTTP read contracts

Detailed non-UI contracts, indexed by [04 Design](../04_DESIGN.md).
Original section numbers remain stable; unqualified section references resolve through the 04 index.

<a id="78a-process-inventory-observability--processes"></a>

### 7.8a Process inventory (Observability → Processes)

Task **0243**. The Processes tab is a **read-only** serve-rooted runtime inventory — not the
team control plane (`/api/processes/* + /api/agents/*`).

| Surface                            | Contract                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/observability/processes` | Snapshot of the serve PID tree + supervisor overlay                                                                                                                                        |
| Success body                       | `{ processes: ProcessInventoryRow[], rootPid: number, capturedAt: string }`                                                                                                                |
| Row fields                         | `pid`, `ppid`, `depth`, `source` (`serve` \| `supervisor` \| `descendant`), `label`, optional `agentId`, `command` (may be truncated), `status`, `rssBytes`, `elapsedSeconds`, `startedAt` |
| Unsupported OS                     | `501` + `{ error, code: "UNSUPPORTED_PLATFORM" }` (macOS + Linux only in v1)                                                                                                               |
| Team APIs                          | Unchanged — `GET /api/processes` remains supervised-agents-only for control clients                                                                                                   |

**Mechanism:** `ProcessInventoryService` (`packages/app`) walks OS processes via a
`ProcessInspector` port (default: `ps -axo pid=,ppid=,rss=,etime=,command=`), filters to
descendants of `process.pid`, and overlays `SupervisorService.list()` by pid for agent labels.
Board UI polls every ~3s. Threads/%CPU, host-wide shell `spur` CLIs, and ProcessExecutor live
registry enrichment are deferred.

<a id="78b-tool-use-ledger-observability--tool-using"></a>

### 7.8b Tool-use ledger (Observability → Tool Using)

Tasks **0245** / **0246** / **0247** / **0248** originally built a read-only Tool Using tab over the
project token ledger written by indexed-context hooks (task 0232). J92 removed that tab from the
Observability navigation; the API and legacy component remain, but the History Tool Using view is
the Board's current user-facing surface. This ledger endpoint is not a second event store or a
control plane.

> Historical UI contract below describes the removed Observability tab. The current History view
> (feature E81, `design/history-board-tool-using-tab.md`) reads the imported forensic corpus over
> `POST /history/tool-sequence`; E7 does not need to migrate or duplicate it.

| Surface                                          | Contract                                                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/observability/tool-use?limit=&before=` | Newest-first page; `before` = exclusive ISO cursor for older pages                                                                                                                                                       |
| Query                                            | `limit` default **200** max **1000**; optional `before`                                                                                                                                                                  |
| Success body                                     | `{ events, count, limit, truncated, path, capturedAt, sparseToolActivity, nextBefore }`                                                                                                                                  |
| `nextBefore`                                     | Oldest `ts` in page when more older events exist; else `null` (load-more cursor)                                                                                                                                         |
| Event fields                                     | `seq` (0=newest in page), `ts`, `session`, `type`, optional `file`, `summary`, `tokens`, `action`, `totals`, `sessionId`, `agent`, `model`                                                                               |
| Types                                            | `session_start` / `session_end` / `read` / `write` / `bash` / `grep` / `glob` (Edit → `write` + `action=edit`)                                                                                                           |
| Token semantics                                  | Present only when estimated; **omit** when unknown (UI shows `—`). Cascade: response → Write input → Edit strings → Read stat; Bash/Grep/Glob from **capped** response size only                                         |
| Capture tools                                    | PostToolUse matcher `Bash\|Grep\|Glob\|Read\|Write\|Edit` — no `*` / MCP without allowlist                                                                                                                               |
| Redaction                                        | Summary only (command / pattern / glob, ≤~200 chars); never full stdout; cap estimate input **4 KiB**; strip secret-like patterns; a quoted/shell-escaped JSON credential field is redacted whole (task 1158)            |
| `GET /api/observability/tool-use/stream`         | SSE: `connected` then `tool-use` frames when the JSONL grows (`fs.watch` + byte poll)                                                                                                                                    |
| Missing file                                     | `200` + empty `events` (calm empty UI — not an error)                                                                                                                                                                    |
| Hard I/O failure                                 | `500` + `{ error }`                                                                                                                                                                                                      |
| Write path                                       | Hooks append JSONL only; Board never writes; no HTTP from hooks                                                                                                                                                          |
| UI                                               | Live prefers **SSE** (poll fallback if `EventSource` missing); **Load older** uses `before=nextBefore`; columns Time \| Type \| **Target** (file basename or summary) \| Action \| Tokens \| Session \| Agent? \| Model? |

**Mechanism:** `TokenLedgerService` reverse-tails with optional `before` filter; `TokenLedgerWatcher`
fans out appends to SSE subscribers. The Node-only watcher loads only when a local SSE request has a
`ServerContext`; Worker bootstrap does not import its `node:fs` graph. The `connected` frame follows
watcher subscription, so an immediate append cannot race initialization. Hooks stay file-append only
with privacy default **summary over body**.

**Redaction is a pre-storage boundary (task 1158).** `scrubSecrets` runs on the full summary text
before the 200-char summary cap and the 4 KiB input cap, so no truncation can expose a value the
scrubber removed. A JSON credential field whose **key** is quoted — `{"password":"…"}`, the
single-quoted `'token':` spelling, the shell-escaped `\"api_key\"` of `curl -d "{\"password\":…}"`, or
an unquoted scalar — is replaced whole, because the bare `key=value` pass needs the separator
directly after the key and a closing quote sits there instead. Escape-aware: `\"` and `\\` inside a
value are content, never a terminator, and an unterminated value (including a trailing lone
backslash) is redacted through end-of-input, so a truncated command cannot leak a suffix. The key
must end on a sensitive word, keeping `token_count`, `tokens`, `tokenizer`,
`authorization_header` and filenames readable. This is one pass in the shared core — every caller
(`redactText`, `cappedByteLength`, `truncateSummary`, and the Pi extension's tool-result recorder)
inherits it, and no host adapter re-implements redaction (ADR-129).

**Session teardown ownership (task 1159):** the private `.session.json` pointer records the creating
host's `{host, sessionId}` owner, and only that owner's `SessionEnd` / `session_shutdown` may append
the `session_end` rollup and remove the pointer. A nested run reuses the parent's ledger for tool
recording but its shutdown is a no-op, so the parent's later events keep the same session id.
Ownerless legacy pointers are never finalized (existing idle-start expiry retires them), and a
repeated owning end never emits a second `session_end`.

<a id="78c-observability-summary-aggregations"></a>

### 7.8c Observability Summary aggregations

`GET /api/observability/summary` — Summary tab KPI, volume-bucket, and hotspot aggregations
(including per-type `avgDurationMs` and `failureCount`). The same response may include optional
`outcomes`: verified task counts, measured USD, unknown cost, gate duration, and evidence links.
Contract: [`observability-module-refactor.md`](observability-module-refactor.md) §3.1.

<a id="78d-operational-mcp-metrics"></a>

### 7.8d Operational MCP metrics

Task **1666** (J95 R1/R2/R3). `GET /api/observability/mcp` — windowed operational MCP
counts for the Observabilities Summary card and the dedicated MCP tab.

| Surface                            | Contract                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/observability/mcp`       | Query: optional `since`, `until` (ISO), `bucket` (ms). Window is half-open `[since, until)`; `until` defaults to now; an omitted `since` resolves to the earliest retained MCP event ("all" reflects retained rows).        |
| Success body                       | `{ window: { since, until, bucketMs }, totals, buckets, tools, recordedSince, unattributedFailures, retention }` — dense zero-filled ≤240 buckets, each with a `byTool` count map, per-tool outcome rows (`success` \| `failed` \| `refused`) with measured-only `avgDurationMs`/`p95DurationMs` (`null` when unmeasured, never 0), and truthful retention notes. |
| Error responses                    | Malformed `since`/`until` → `400 { error, code: "MALFORMED_TIMESTAMP" }`; `until < since` → `400 { error, code: "MALFORMED_RANGE" }`; ledger/query failure → `500 { error }` (distinct from an empty `200`).                |
| Event source                       | Retained `system_events` rows named `mcp.tool.called` / `mcp.tool.failed`; outcome from payload `data.outcome` (`ok`/`success` → success, `refused` → refused, `error`/`failed` → failed) with event-name fallback.       |
| Producing telemetry                | One row per completed MCP tool attempt: success → `mcp.tool.called` (`outcome: ok`); failure → `mcp.tool.failed` (`outcome: error`); scope refusal → `mcp.tool.failed` (`outcome: refused`, `errorCode: forbidden_scope`). |
| Consumers                          | Observabilities Summary `MCP Volume Over Time` card and the **MCP** tab (shared shell time range); Histories Tool Using deep-links to `/board/observability?tab=mcp` while keeping imported agent usage separate.     |

Contract design: [`operational-execution-observability.md`](operational-execution-observability.md)
(J95). The additive `packages/contracts/src/observability.ts` schemas (`operationalMcpSummarySchema`)
are the wire contract; the existing `protocolUsageSummary` fold and its consumers are unchanged.

The MCP tab's Tool Detail joins `integrations.status.mcp.tools` with the operational summary by
tool name. Advertised tools remain present with zero outcomes and unmeasured latency even in an
empty window. Each advertised row exposes origin, access class and input schema. Called tools missing
from a successfully loaded catalog are marked unadvertised. A catalog read failure leaves the
operational rows visible with a diagnostic. Exposure findings show the file, reason and remedy.
The collapsed Diagnostics section reads status, `integrations.usage` and MCP event history on first
open, with the shell's lower time bound for usage and events. It displays resource templates and
reads, repeated failures, recent calls and per-actor counts.

All three operational endpoints round positive fractional bucket widths up to whole milliseconds
before enforcing the 240-bucket cap, including empty windows.

<a id="78e-operational-a2a-metrics"></a>

### 7.8e Operational A2A metrics

Task **1667** (J95 R1/R2/R3/R4). `GET /api/observability/a2a` — windowed directional A2A
request counts for the Observabilities Summary `A2A Volume Over Time` card and the dedicated A2A tab.

| Surface             | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/observability/a2a` | Query: optional `since`, `until` (ISO), `bucket` (ms). Window is half-open `[since, until)`; `until` defaults to now; an omitted `since` resolves to the earliest retained `a2a.request.completed` row ("all" reflects retained rows).                                                                                                                                                                                                                                                               |
| Success body        | `{ window: { since, until, bucketMs }, totals: { inbound, outbound }, buckets, rows, legacy, inbox, recordedSince, coverage, retention }` — dense zero-filled ≤240 buckets split by direction, each with a `byOperation` count map keyed `direction/operation`; each direction total is `{ success, failed, refused, cancelled, unknown, total, avgDurationMs, p95DurationMs, durationUnmeasured }` (measured latency only, `null` when unmeasured, never 0); detail rows grouped by `(direction, operation, outcome, member, reason)`, where `reason` is the recorded code or `http_<status>`, sorted total desc then deterministic tie-break; `legacy: { messageReceived, taskCancelled }`; honest coverage and retention notes. |
| Error responses     | Same shared vocabulary as 7.8d: malformed `since`/`until` → `400 { error, code: "MALFORMED_TIMESTAMP" }`; `until < since` → `400 { error, code: "MALFORMED_RANGE" }`; ledger/query failure → `500 { error }` (distinct from an empty `200`).                                                                                                                                                                                                                                                         |
| Event source        | Retained `system_events` rows named `a2a.request.completed` (metadata-only: `direction`, `operation`, `outcome`, `durationMs`, optional `member`, optional `statusCode`). Outcome mapping: `2xx` → `success`; `401`/`403` → `refused`; other non-2xx → `failed`; aborted/closed request or aborted fetch → `cancelled`; unrecognized → `unknown`. Operation `card`/`send`/`get`/`cancel`/`subscribe`; anything else → `other`. A row without a recognized direction is not guessed into a denominator. |
| Producing telemetry | Inbound: one row per supported listener route completion, including authorization refusals (spur pull-lane worker extension routes excluded). Outbound: one row per logical native client public call (`card`/`send`/`get`/`cancel`) and per subscription connection establishment; internal credential refresh and subscription frames emit nothing.                                                                                                                                                    |
| Legacy coverage     | Existing `a2a.message.received` and `a2a.task.cancelled` rows stay unchanged and are counted only under `legacy`; they are partial legacy coverage and never request counts. The existing `protocolUsageSummary` fold is untouched.                                                                                                                                                                                                                                                                        |
| Consumers           | Observabilities Summary `A2A Volume Over Time` card and the **A2A** tab (shared shell time range); both consume the same aggregation semantics.                                                                                                                                                                                                                                                                                                                                                          |

Contract design: [`operational-execution-observability.md`](operational-execution-observability.md)
(J95). The additive `packages/contracts/src/observability.ts` schemas
(`operationalA2aSummarySchema`, `operationalA2aOutcomeCountsSchema`,
`operationalA2aDirectionTotalsSchema`, `operationalA2aVolumeBucketSchema`, `operationalA2aRowSchema`,
`operationalA2aLegacySchema`, `operationalA2aCoverageSchema`, `operationalA2aRetentionSchema`) are the
wire contract.

The A2A tab's Cooperation sequence uses `integrations.status` for members and `a2a.timeline` for
messages. The shell range supplies a stable ISO lower bound; the sequence's explicit `a2a.since`
filter takes precedence. The section warns when the listener is enabled without an inbound member.
The collapsed Diagnostics section reads `integrations.usage`, A2A and auth event history, and A2A
request receipts on first open. Bounded receipt lists are matched against request messages in the
selected timeline range, since receipts carry no timestamp. Intake, auth refusals, tasks with trace
and inbox links, and recent events remain available. Sequence and diagnostics own their loading
and error states independently of the operational summary and of one another.

<a id="78f-operational-workflow-metrics"></a>

### 7.8f Operational workflow metrics

Task **1668** (J95 R1/R2/R3/R4). `GET /api/observability/workflow` — unique durable workflow run
outcomes and measured terminal latency for the Observabilities Summary `Workflow Volume Over Time`
card and the dedicated Workflow tab.

| Surface | Contract |
| --- | --- |
| `GET /api/observability/workflow` | Query: optional `since`, `until` (ISO), `bucket` (ms). Window is half-open `[since, until)` over `runs.started_at`; `until` defaults to now; an omitted `since` resolves to the earliest retained non-dry run start ("all" reflects retained runs). |
| Success body | `{ window: { since, until, bucketMs }, totals, buckets, workflows, recentRuns, recordedSince, coverage, retention }` — dense zero-filled ≤240 buckets `{ timestamp, done, failed, cancelled, nonterminal, total, byWorkflow }`, where `byWorkflow` counts per workflow name and adds up to `total`; `totals: { done, failed, cancelled, nonterminal, total, nonterminalStates: { running, paused, interrupted, pending, unknown }, avgDurationMs, p95DurationMs, durationUnmeasured }` (measured latency only, `null` when unmeasured, never 0); per-`workflowName` rows (`'unknown'` when absent/empty) with outcomes, measured latency and `lastStartedAt`, sorted total desc then name asc; bounded `recentRuns` (≤50, newest-first by `started_at DESC, id DESC`) `{ id, workflowName, status, outcome: 'success' \| 'failed' \| 'cancelled' \| 'nonterminal' \| 'unknown', startedAt, completedAt, durationMs, relatedTo }`; honest coverage and retention notes. |
| Error responses | Same shared vocabulary as 7.8d: malformed `since`/`until` → `400 { error, code: "MALFORMED_TIMESTAMP" }`; `until < since` → `400 { error, code: "MALFORMED_RANGE" }`; run-store/query failure → `500 { error }` (distinct from an empty `200`). |
| Run source | Durable `runs` table only, one row per run id (primary key), placed by `started_at` in the window and counted once under its current status: `done` → done/success, `failed` → failed, `cancelled` → cancelled, `running`/`paused`/`interrupted`/`pending` → nonterminal, any other status → nonterminal with `nonterminalStates.unknown`. Dry runs (`metadata_json.dryRun` true/1, `json_valid`-guarded) are excluded like `eventSummary`'s `dry_runs` CTE. Duplicate `workflow.run.started` / `workflow.run.finalized` events are retained for diagnostics and never counted as run volume. |
| Duration | `completed_at - started_at` only for terminal rows (`done`/`failed`/`cancelled`) with a parseable `completed_at >= started_at`; every other row is `durationUnmeasured`, excluded from average/p95 latency. |
| Related object | `relatedTo` is `task:<wbs>` or `feature:<id>`, from the first source that has one: `runs.external_key`, the newest `task_run_links` row, the `featureId` a feature-verification pass records in `runs.metadata_json`, then the `wbs`, `feature`/`featureId` or `tasks` variable in the run's first `workflow_states` snapshot. `null` when none was recorded. |
| Workflow name | Generated fleet-member names (`spur-member-<runId>`) count as one `spur-member` workflow. |
| Trace navigation | Each recent run's `id` is a durable run id: the Workflow tab opens it in a run drawer, whose Open in Trace action emits `{ tab: 'trace', runId }`, and the Trace tab opens that exact run lineage the same way `?runId=` does. |
| Consumers | Observabilities Summary `Workflow Volume Over Time` card and the **Workflow** tab (shared shell time range); both consume the same aggregation semantics. |

Contract design: [`operational-execution-observability.md`](operational-execution-observability.md)
(J95). The additive `packages/contracts/src/observability.ts` schemas
(`operationalWorkflowSummarySchema`, `operationalWorkflowNonterminalStatesSchema`,
`operationalWorkflowTotalsSchema`, `operationalWorkflowVolumeBucketSchema`,
`operationalWorkflowRowSchema`, `operationalWorkflowRunOutcomeSchema`,
`operationalWorkflowRecentRunSchema`, `operationalWorkflowCoverageSchema`,
`operationalWorkflowRetentionSchema`) are the wire contract.

### 7.8g Coverage facts

Task **1681**. What each number covers is data, not copy.

- **`recordedSince`** (MCP, A2A, Workflow): ISO time of the first row ever kept, independent of the
  window; `null` when nothing is recorded.
- **`unattributedFailures`** (MCP): `{ source, tool, reason, total, lastAt }[]` from the machine-wide
  gateway log; never added to project totals. An unreadable log logs a warning and returns `[]`.
- **`inbox`** (A2A): local inbox messages created in the window by current status; never requests.
- **`GET /api/observability/retention`**: `{ trimmed: [{ source: 'events' | 'decisions', name, limit,
  oldestAt }] }`, only the sources that have reached their row limit. A view is partial when its range
  starts before `oldestAt`.
- **Limits:** `mcp` and `a2a` events are unlimited by default; other event types and decisions keep the
  newest 10,000 rows. An explicit `events.retention` prefix still applies.
- **Workflow start times** stored in seconds are read as seconds.

<a id="79-system-event-catalog"></a>

### 7.9 System Event catalog

The `System Events` tab on the observability board subscribes to events on the
canonical server `EventBus<ServerEventMap>` exposed by `ServerContext.eventBus()`.
Only events registered in `SYSTEM_EVENT_CATALOG` (`packages/app/src/services/event-names.ts`)
are persisted to `system_events` and pushed over `/api/events/planning`. The catalog
is the single source of truth — both the tap (`registerSystemEventTap`) and the SSE
module derive their subscriptions from it.

**Quota events (0799; ADR-111).** `agent.quota.exhausted` / `agent.quota.recovered` ride the
app/CLI run bus and feed the durable executor-update pipeline — they are **not**
`SYSTEM_EVENT_CATALOG` entries (bus-consumed, no board persistence until ADR-110 catalog-open
ingestion ships). Trusted-shape schemas ship on `@gobing-ai/spur-config/agent-quota-events`
(Workers-safe subpath, like `./loader`); payload fields and contracts live in
[`executor-availability.md`](executor-availability.md) §4.

**Tier rules (task 0221 R5).**

| Tier             | Meaning                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| `default`        | Persisted and streamed on the SSE channel without extra runtime config.                                  |
| `diagnostic`     | Persisted and streamed only when `bootstrap.options.diagnosticEvents: true` is set in `.spur/config.yaml` (was the `SPUR_DIAGNOSTIC_EVENTS` env flag). |
| (out of catalog) | Emit is not part of the board contract — CLI-local buses, browser store notifications, raw Node signals. |

The `diagnosticEvents` option ships through `serverBootstrapConfig(env, spurConfig).events.diagnostic`
(`apps/server/src/bootstrap.ts`) and is consulted in two places: the system-event tap
(`registerSystemEventTap(bus, dao, logger, { diagnosticEnabled })`) and the SSE module when
building the stream name list. Diagnostic entries remain in the catalog so the UI can
filter them by `tier` once the toggle is enabled — no CLI restart required.

**Envelope v2 and payload projection (task 0526).** Fresh persistence and SSE use the same
`buildSystemEventEnvelope(entry, payload, project, secretValues?)` boundary. The payload becomes
`{ schemaVersion: 2, data, context, presentation }`; catalog metadata supplies the concrete producer
package/subsystem, last-resort default severity, description, retained presentation fields, and
remediation kind. Fresh envelopes prefer a producer-stamped payload `severity` (ts-libs 0.4.30+)
over that catalog default.
`metadata-only` is a real allow-list with recursive depth/array/object/node/string bounds. Content
bodies, prompts, commands/environment, arbitrary business payloads, complete rule finding arrays,
and stdout/stderr are excluded; credential patterns and configured secrets are redacted before those
bounds. Server and CLI composition roots inject both project name/root and configured secret values.

The current `projectStoredSystemEventEnvelope` preserves canonical v2 rows and wraps legacy raw rows at the
history response only. ADR-067's accepted J9 replacement is indexed below; neither path rewrites stored history. Correlation accepts direct and nested
run/execution/action/entity/job identifiers, with indexed ledger columns remaining query authority.
Unknown names and malformed optional payloads degrade to a bounded generic envelope without failing
the product operation. Canonical shape, projection paths, and pending consumer contracts live in
[`actionable-observability-context.md`](actionable-observability-context.md).

**J9 semantic presentation (built — tasks 0601/0602).** Event-specific presenter shapes, outcome support,
producer enrichment, exact planning/workflow/queue summaries, and the two-sided per-event matrix live in
[`event-tracking.md`](event-tracking.md). History reprojection and generic tooltip identity live in
[`actionable-observability-context.md`](actionable-observability-context.md); visual tooltip placement lives
in root `DESIGN.md`. Envelope v2 and the ledger schema do not change.

**J91 human table projection (built — task 0605; ADR-073/074).** Table cells are
human-only; optional `presentation.correlators` / `actionLabel` / `agent` and the Agent column live in
[`system-events-human-table.md`](system-events-human-table.md). `context` stays closed. No new CLI
noun. Tooltip remediation and raw ids stay out of the table.

**J31 Observabilities polish (proposed; ADR-110).** Header/sidebar naming alignment, shell-level
time-range selector for all tabs (Routing wires `since` into `routing-summary`), and catalog-open
event ingestion with a generic-entry catch-all live in
[`observabilities-module-polish.md`](observabilities-module-polish.md).

**Routing decision attribution (task 0545).** Agent-run lifecycle rows carry the routing decision as
envelope metadata — no new table or column. `agent.invoke.start` / `agent.invoke.exit` payloads gain
a `routing` block (`role?`, `tier`, `executor`, `source`) merged at the per-run invoke bridge in
`AgentService.executeRun` from the resolution funnel's result (`resolveExecutorSelector` and
siblings — the only place that knows role, tier, executor, and source together). The selection
source distinguishes a declared role resolution (`role`) from an explicit pin (`explicit`) from an
`agent.default` selection (`default`); stage/phase/priority resolutions record their own source.
Runs join to the history plane over the indexed `run_id` column (task 0557 threads the correlation;
0547 consumes the join). An escalation is its **own** default-tier record
(`agent.invoke.escalated`, emitted by the Spur agent-service bridge, producer-attributed to
`spur`): originating tier, resulting tier, and the objective trigger (`gate-fail`, `timeout`,
`insufficient-evidence`, `retry-exhausted`, plus the class-level `resource-exhaustion`/`auth`
members of the registry vocabulary). A run that never escalates emits no such row — absence and
not-recorded are distinguishable (R2). Attribution carries identifiers, tiers, and counts only:
prompt text, command lines, and configured secrets are excluded by the J5 bounds and recursive
redaction before persistence (R4).

**Routing aggregate read path (task 0546).** `SystemEventDao.routingSummary({ since?, until? })`
answers "which executor served which role, how often, and how often did it escalate" in **one
indexed round trip** — the aggregate is computed in SQL (`GROUP BY` over `json_extract` of the
routing envelope), never by sifting a fixed row window client-side (the failure mode feature J3
fixed on this ledger). The `event_name` + window predicates ride the composite
`idx_system_events_name_occurred (event_name, occurred_at)` index and the escalation join rides
the indexed `run_id` column, so work is bounded to the attribution families (measured via
EXPLAIN QUERY PLAN: every family-filtered scan is served by the composite index).
Per pair it reports `{ role, executor, source, runs, escalations }`: `runs` counts
`agent.invoke.start` dispatches (start, not exit, is the dispatch moment; an escalated re-dispatch
is its own serve on the executor it landed on), and `escalations` counts
`agent.invoke.escalated` rows whose `fromExecutor` matches the pair — "this pairing started too
cheap", not "was escalated to". Selection sources stay separate (R4): a pinned (`source:
'explicit'`) run is not counted as evidence that role routing chose that executor. Pre-attribution
rows and malformed payloads are excluded rather than imputed as an unknown role (R5), and the
covered `window` is reported on the result; `since`/`until` default to a bounded recent 7-day
range. No new CLI noun or verb — this rides the observability read API (ADR-051 gates noun
additions). Task 0547 joins the same rows to the history plane over `run_id` for the token
dimension; task 0552 renders this aggregate.

**Role token aggregate (task 0547).** `roleTokenSummary({ since?, until? })`
(`packages/domain/src/analytics/role-tokens.ts`) attributes token consumption to the role each
attributed run served, over the same bounded window and source rows as `routingSummary`. The
join is attribution → run→session mapping → typed columns: `agent.invoke.start` rows carrying a
routing block join `history_run_session` by the indexed `run_id` (task 0557 boundary observation /
task 0558 retroactive correlation), and each mapped session's `history_message` typed token
columns (`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`) are folded
per role. Per role it reports `{ inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens }`
plus coverage (`totalRuns`, `matchedRuns` — matched of attributed, R5) and the never-fabricate
state (R3): a bucket is present only when its matched rows carried usage
(`recordsWithUsage > 0`), so a role with no matched rows — or rows without a provider `usage`
object — reports **unmeasured** with the matched-run count, never zero tokens as an observed
fact. Exact and estimated mappings are folded into separate buckets and never summed (R4,
mirroring `attributeActionCost`'s split). No dollar figure is computed, stored, or displayed
(R2): `history_message.cost_usd` and the pricing tables stay unread, and the result type carries
no currency field. Missing tables (unmigrated DB / dead history plane per feature E1) read as
empty — best-effort like the rest of the trace path. Task 0552 renders these totals.

**Board render — routing and token consumption (task 0552).** The observability module's Routing
tab (`apps/web/src/modules/observability/RoutingTab.tsx`, registered as the `routing` tab in
`OBSERVABILITY_TABS`) consumes the two J6 aggregates through
`GET /api/observability/routing-summary` (`apps/server/src/modules/observability`), which forwards
`since`/`until` to `routingSummary` + `roleTokenSummary` and returns `{ routing, tokens }` — the
route adds no query of its own, and the domain surfaces keep their bounded defaults. The tab is
render-only: it narrows the envelope once (`parseRoutingSummaryResponse`) and never re-derives a
count. Honest states render as themselves, per the J6 contract: the pair table keeps selection
sources distinct (`explicit` renders as *pinned*, `role` as *resolved*, `default` as *default*;
a `role: null` group renders as `—`), a role with no measured bucket renders **unmeasured** with
its matched-of-total coverage and no token figures (never zero-as-fact), exact and estimated
buckets render side by side as separate labelled rows (never summed), and an empty result states
that no attribution has been recorded rather than rendering zeroes. No currency symbol can appear:
the DTOs carry no currency field and the surface formats plain token counts only (R2, asserted by
test).

**Board projection (task 0527).** The web client narrows envelope v2 once in its history/SSE parser.
Desktop renders `Time | Severity | Event | Summary | Producer | Correlation | Outcome |
Action`; below 640 px it keeps `Time | Event` and stacks the semantic fields. The Producer
column title and value are package / subsystem only. Project name/root are omitted from the
table and tooltip (constant for a Board view) and remain in expanded detail. Severity always pairs
icon and text. The event-name tooltip uses the server-owned description, fields, producer, outcome,
and remediation, with equivalent hover/focus/pin interactions; raw redacted envelope JSON and
prefix/tier/actor stay in expanded detail. Canonical `data` is unwrapped for the existing Jobs/Tasks
consumers, while malformed or legacy client input receives explicit `unavailable` sentinels and no
fabricated action. The Board renders those sentinels as `-`.

**Source families (tasks 0221/0526).** `SystemEventSource` is the producer family
(`planning | queue | scheduler | message | process | workflow | rule | agent | team | history | bus |
api`). Each catalog entry additionally fixes its concrete producer package and subsystem. The catalog
declaration order is canonical; `SYSTEM_EVENT_PREFIXES` is derived and powers the UI prefix filter.

**Event-name alias policy (task 0221 R4; amended 0869).** One action boundary gets exactly
one start name and one finish name (ADR-117 §2.3). The verb-form pair
`workflow.action.started`/`.finished` — the names the live consumers (CLI progress reporter,
`trace-writer`, run-log sink) already read — is canonical; the engine-native
`workflow.action.start`/`.done` aliases are deleted, not aliased: they are filtered at the
engine bridge and removed from the catalog, so the boundary is never double-named.

**Producer invariant (R3).** Board-visible server work receives the canonical bus,
directly or through a typed adapter. Each app service has an optional `events?()`:

| Service                                             | Wiring                                                                                              |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `AgentService.run()` / `runCapture()` (0219 + 0221) | `AiRunner({ events: bridge(events), processEvents: bridge(events) })`                               |
| `RuleService.evaluate()` / `evaluateVerbose()`      | `RuleEngine({ events: bridge(events) })` plus a forwarding subscription over the verbose local bus. |
| `WorkflowAppService.run()`                          | `EngineWorkflowService.runFile({ events: bridgeEngineEvents(events) })` via `createEngineService`.  |
| `TaskActionJob` (server-side queued job)            | `new AgentService({ events: ctx.eventBus(), ... })` in `serve.ts:runTaskActionJob`.                 |
| `JobQueue` / `QueueConsumer` (0190)                 | Already wired via `createServerContext` (forwards `queue.*`).                                       |

**Server-context integration tests (0219 AC).** `apps/server/tests/context.test.ts`
proves that `task.*` events flow through the canonical bus into `system_events`;
analogous tests for `rule.run.start`, `agent.invoke.start`, and `workflow.run.started`
are added in 0221 by emitting the upstream event through a service constructed with
`events: ctx.eventBus()` and asserting `dao.query({ name })` returns a row.

<a id="710-system-event-correlation-columns-task-0369"></a>

### 7.9b Ledger relay — every foreign row reaches the live stream (task 1386)

The server writes `system_events` rows through its tap and catch-all, and any other process — a
child `spur workflow run`, a sibling CLI, the inbox — writes to the same table through its own
process-local bus. A `system_events` follower is therefore the only channel that sees every
process's events, and `startLedgerRelay` (`apps/server/src/modules/events/index.ts`) streams them
back onto the server bus.

| Rule | Mechanism | Why |
| --- | --- | --- |
| Own rows are never re-emitted | `ServerContext.ownLedgerIds()` — a process-local `Set<string>` filled by `trackOwnInserts` (the tap/catch-all DAO wrapper) and drained by the relay's `match` (`!ownIds.delete(row.id)`) | Origin is a fact about this process's writers, not about event families; an id set is exact and needs no migration |
| Relayed rows are never re-persisted | the relay marks each payload in `relayedRowColumns`; `isRelayedPayload` is passed as `skip` to `registerSystemEventTap` and `createSystemEventCatchAllSink` | the relay would otherwise feed its own output back into the ledger |
| The boot snapshot still holds | the follower starts at `latestSequence()` | pre-boot rows are the history endpoint's job, not live events |
| One bad row cannot stop the relay | per-row `try/catch` around parse + emit | the stream is a UI channel, not a delivery guarantee |

The family filter is gone: `message.*` was the original case (G11 R5), but `workflow.*` and
`rule.*` rows from child processes are exactly as foreign. SSE catalog filtering still decides what
the Board displays.

### 7.10 System event correlation columns (task 0369)

`system_events` carries four nullable correlation columns beside the original five,
so a run- or entity-scoped read is one indexed round trip instead of a client-side
scan of the newest-N window:

| Column        | Type      | Source                                              |
| ------------- | --------- | --------------------------------------------------- |
| `run_id`      | `TEXT`    | 0365 envelope `runId` (`workflow.*`, agent events)  |
| `sequence`    | `INTEGER` | 0365 envelope `sequence` — monotonic within one run |
| `entity_kind` | `TEXT`    | Planning event `entity.kind` (`task`, `feature`)    |
| `entity_id`   | `TEXT`    | Planning event `entity.id`                          |

Indexes: `idx_system_events_run_id` and the pair index `idx_system_events_entity
(entity_kind, entity_id)` — the pair, because entity ids are only unique within a kind.

**Derivation.** `extractSystemEventCorrelation` (`packages/app/src/services/system-event-tap.ts`)
is the single derivation, shared by both write paths — the server tap
(`registerSystemEventTap`) and the CLI planning emitter (`SystemEventEmitter`) — the
same one-canonical-derivation contract `extractSystemEventActor` holds for actor. Every
column is nullable: an event carrying neither run nor entity identity persists nulls.

**Migration.** `0008_spur_cli_system_events_correlation` adds the columns and indexes to
pre-0369 ledgers. It is columns-and-indexes only — no payload rewrite or backfill, so
pre-migration rows keep their `payload_json` and read back with nulls. Fresh databases
get the columns from the `0000` foundation DDL, so the migration carries
`addColumnIfMissing: { table: 'system_events', column: 'sequence' }` and journals itself
without executing the ALTERs (the `runs.external_key` precedent).

**Read surface.** `SystemEventDao.query` accepts `run_id`, `entity_kind`, and `entity_id`
filters, composed with `name`/`since` under AND. `GET /api/events/history` projects the
columns additively as `runId`, `entityKind`, `entityId`, `sequence`; no existing response
field is renamed, dropped, or re-typed.

**Server-side filters + keyset pagination (task 0372).** Filters run in SQL (never by
post-filtering a prefetched page). Order is `occurred_at DESC, id DESC` so a keyset
cursor is a total order under concurrent inserts.

| Surface                   | Contract                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /api/events/history` | Newest-first page over `system_events`                                                                 |
| `GET /api/events/history?counts=prefix` | Adds `prefixCounts: [{ prefix, count }]` over retained events at or after `since`, independent of the page, cursor and other filters. The aggregate reads no event payloads. |
| Query (v1, preserved)     | `name`, `since`, `limit` (default **100**, max **500**)                                                |
| Query (0372)              | `prefix`, `names` (comma or repeated), `runId`, `actor`, `cursor`                                      |
| Success body              | `{ events, count, catalog, nextCursor, hasMore }` — `nextCursor`/`hasMore` are additive                |
| `nextCursor`              | Opaque base64url keyset of the last returned row when `hasMore`; else `null`                           |
| `prefix`                  | Cataloged family only (`SYSTEM_EVENT_PREFIXES`); unknown → **400** `{ error, code: "UNKNOWN_PREFIX" }` |
| `cursor`                  | Malformed → **400** `{ error, code: "MALFORMED_CURSOR" }` — never falls back to unfiltered             |
| DAO filters               | `prefix` (`LIKE 'prefix.%'`), `names` (`IN`), `actor`, `before: { occurred_at, id }` exclusive keyset  |
| Stability                 | Newer concurrent inserts do not reappear on later pages; rows older than the cursor are not skipped    |

<a id="workflow-run-store-read-api-0373"></a>

## Workflow run-store read API (0373)

The durable record of what a pipeline did lives in the workflow run store
(`runs`, `phase_runs`, `transition_runs`, `action_runs`, `task_run_links`) —
not in the `system_events` ledger. Task 0373 exposes a **raw Hono** read surface
over that store so the Board (J4 Tasks tabview) can show a task digest with
progress and action log. Query composition and `result_json` redaction live in
`RunStoreService` (`packages/app`); the server module is transport-only and does
not import `ts-db` (ADR-021).

| Surface                     | Contract                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/runs`             | Newest-first list over `runs`                                                                                                                                |
| Query                       | `status`, `limit` (default **50**, max **200**), `cursor` (opaque keyset)                                                                                    |
| Query filters               | `workflow` (exact `workflow_name`), `since` (ISO lower bound on `started_at`, inclusive, normalized with `toISOString()`)                                    |
| Malformed `since`           | **400** `{ error, code: "MALFORMED_SINCE" }` — rejected before the service is called                                                                         |
| Success body                | `{ runs, count, nextCursor, hasMore }`                                                                                                                       |
| List entry                  | `{ id, workflowName, status, mode, agent, startedAt, completedAt }`                                                                                          |
| `cursor`                    | Malformed → **400** `{ error, code: "MALFORMED_CURSOR" }`                                                                                                    |
| Order                       | `started_at DESC, id DESC` exclusive keyset (stable under concurrent inserts)                                                                                |
| `GET /api/runs/:runId`      | One run + ordered `phases`, `transitions`, `actions`                                                                                                         |
| Action fields               | `id, node, kind, status, durationMs, ok, resultSummary, startedAt, completedAt`                                                                              |
| `resultSummary`             | Redacted/bounded projection of `result_json`: sensitive-key blanking plus recursive credential-pattern and configured-secret replacement; never the raw blob |
| Unknown id                  | **404** `{ error, code: "RUN_NOT_FOUND", runId }` — no partial/fabricated object                                                                             |
| `GET /api/runs/by-wbs/:wbs` | Every `task_run_links` row for the WBS with link `kind` + run digest                                                                                         |
| Empty WBS                   | **200** `{ wbs, links: [], count: 0 }` — not an error                                                                                                        |
| Optional query              | `limit` (default **50**, max **200**) on the WBS lookup                                                                                                      |
| `GET /api/runs/:runId/progress` | The `projectWorkflowProgress` projection `spur workflow trace <run-id> --view progress` prints — one shared implementation; contract-only `runsContract.progress` (`packages/contracts/src/runs.ts`) |
| Progress unknown id         | **404** `{ error, code: "RUN_NOT_FOUND", runId }`; every other projection, including `definition-unavailable`, is **200**                                    |

**Layering.** Domain DAOs own SQL (`RunDao.traceRows` / `traceRowById` with `agent` +
keyset `before`; `PhaseRunDao` / `TransitionRunDao` / `ActionRunDao` /
`TaskRunLinkDao`). `RunStoreService({ getDb, secretValues? })` composes them and redacts.
`summarizeActionResult(resultJson, secretValues?)` owns the trace-safe projection. `runsModule`
maps HTTP ↔ service results only.

**Terminal reason (0937).** Migration `0049_spur_cli_runs_terminal_reason` adds a nullable
`runs.terminal_reason` column (the guarded-ALTER, table-absent-skip pattern of `runs.external_key`),
holding the closed enum from `packages/app/src/workflow/terminal-reason.ts`; `RunDao.traceRowById`
selects it. The HTTP DTOs above do not project it yet — exposing it is additive when a consumer
needs it. Taxonomy, classifier and write-path ownership:
[workflow catalogue refactor](workflow-catalogue-refactor.md) §3.

<a id="team--message-http-routes-0256"></a>

## Team + Message HTTP Routes (0256)

The board's team supervision and inter-agent messaging surface is **raw Hono handlers** (not oRPC).
oRPC stays the planning-CRUD convention; the live board/streaming surface is raw + SSE (which oRPC
can't express). Web consumes via `fetchWithTimeout` + `resolveApiUrl` and native `EventSource`.

<a id="team-routes-appsserversrcmodulesteamindexts"></a>

### Process routes (`apps/server/src/modules/processes/index.ts`)

| Method | Path                             | Body / Query            | Response                                                                     | Notes                                                         |
| ------ | -------------------------------- | ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| GET    | `/api/processes`            | —                       | `{ processes, count, executions, executionsCount }`        | Supervised process entries carry `agentId`, `pid`, `status`, `startedAt`, `exitCode`, compatibility `teamId: null`, and optional `session`; executions are listed separately. |
| POST   | `/api/agents/:id/start`     | —                       | `{ ok, pid, status }` (201) or `{ error }` (400)                             | Spawn a supervised agent.                                     |
| POST   | `/api/agents/:id/stop`      | —                       | `{ ok }` or `{ error }` (400)                                                | Stop a supervised agent.                                      |
| POST   | `/api/processes/:id/stdin`  | `{ line: string }`      | `{ ok }` or `{ error }` (400)                                                | Forward a line to the process stdin.                          |
| GET    | `/api/processes/:id/stream` | —                       | SSE stream of `{stream, ts, line, seq}` frames                               | Ring-buffer replay + live tail. Heartbeat every 15s.          |

<a id="message-routes-appsserversrcmodulesmessagesindexts"></a>

### Message routes — retired (G11)

The raw `/api/messages*` routes and `apps/server/src/modules/messages/` were deleted by G11 (task
1267 R4) and answer 404. The inbox is now the typed oRPC `inbox` namespace
(`packages/contracts/src/inbox.ts`, `/inbox/*` paths in `/openapi.json`), served over
`InboxService`; its contract lives in
[inter-agent-control-plane.md §13](inter-agent-control-plane.md#13-inbox-message-plane-g11-adr-143).

**Convention:** response envelopes use `{ data…, count }` for lists and `{ ok, ... }` for mutations,
matching the existing board routes. Error shape: `{ error: string }` with the appropriate HTTP status.
Process routes are Bun-gated (require `ServerContext`); they return 503 on the Cloudflare Workers path.
