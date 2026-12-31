---
kind: design
title: "History CLI and refresh contracts"
status: implemented
created_at: 2026-09-09
updated_at: 2026-12-31
related: ["1326"]
tags: [contract, history, cli]
---

# History CLI and refresh contracts

Detailed non-UI contracts, indexed by [04 Design](../04_DESIGN.md).
Original section numbers remain stable; unqualified section references resolve through the 04 index.

<a id="spur-history-import---source-source---file-path--root-path---mode-mode---dry-run---source-timeout-msnone---json"></a>

#### `spur history import --source <source> [--file <path>|--root <path>] [--mode <mode>] [--dry-run] [--source-timeout <ms|none>] [--json]`

Import agent conversation JSONL. `--source` ∈ {pi, claude, codex, gemini, opencode, antigravity,
openclaw, omp, grok, agy, **all**} (default `all`). `--mode` ∈ {full, incremental, force-file}
(defaults: `incremental` for root scans, `force-file` when `--file` is given). Reports scanned files,
processed lines, imported/duplicate records, parse/validation errors. Backed by
`ts-llm-jsonl-importer`.

**Provenance header (task 0504 R4):** every invocation prints a `binary:` line (the actually
invoked entry path — source-local `bun run apps/cli/src/index.ts` / built `spur.js`, or the stale
global `spur` that the header exposes) plus the resolved `@gobing-ai/ts-llm-jsonl-importer@<version>`
before the fan-out result; `--json` embeds the same `provenance` field (`{ binary, importer }`) in
the payload. Real-data history validation must run a source-local binary — never a bare global
`spur` — and record the header before each dry-run/write.

**Importer provenance guard (task 0726 R1):** importer releases below `0.4.49` (before ts-libs
commit 96762d5) silently collapse `history_tool_call.args_raw` on pi imports to the todo-tool
argument's first line, destroying bash-command evidence. `HistoryService` therefore asserts
provenance (0726 R1) before any database access on **non-dry-run full imports that include the
`pi` source**: the CLI resolves the installed importer version via `resolveImportProvenance` and
passes it into `HistoryServiceContext.importerVersion` at construction; `assertPiImporterSafe`
(in `history-service.ts`, shared by `import` and `importAll`) rejects versions that fail a strict
`MAJOR.MINOR.PATCH` parse — unknown, malformed, and prerelease values are unsafe by definition —
or that compare below `MIN_SAFE_PI_BASH_IMPORTER_VERSION` (`0.4.49`). Rejection throws
`UnsafeHistoryImporterError` (`code: 'unsafe-history-importer'`, carrying installed and minimum
safe versions plus the upgrade/relink remedy naming commit 96762d5) before the database opens or
the importer runs; the CLI renders it as a structured `--json` error (`details.cliCode`) with
exit 1. Dry-run previews and append-scoped modes (`incremental`, `force-file`) are unaffected.

**Fan-out (task 0470):** `--source all` iterates every known source in `SOURCES` order, each in its
own `try` with its own transaction — a throwing or timing-out source is caught, recorded
`status: 'failed'` with its error, and the loop continues; one source can never abort another. A
source that discovers zero files is `status: 'empty'`, never `ok`; a source with checkpoint rows but
zero files now emits a `source-was-nonempty` warning. `--source-timeout <ms|none>` bounds each source
(default **600000** = 10 min; `none` removes the deadline and the source runs to completion); a
source exceeding it is abandoned at its deadline and recorded
`failed`. A single `--source <x>` is the n=1 case of the same contract — there is never a second
import path.

**Degraded status (task 0504 R2):** a source that imported records while skipping malformed or
schema-invalid ones is `status: 'degraded'`, never clean `ok` — parse/validation error counts are
no longer the only signal. The degraded entry carries a `source-degraded` warning with counts, and
bounded file-and-line samples stay in the artifact (overflow to the `.errors.jsonl` sidecar).

**Reconciliation pass-through (task 0505 R1):** on `--mode full` with importer 0.4.25+, each JSON
entry carries the importer's optional `reconciliation` summary (`{ staleTargetRows,
staleLedgerRows, staleCheckpointRows }`) — additive, absent on incremental runs — so a dry-run
preview and its write can be compared count-for-count without manual SQL.

**Pre-start scope line and budget remedy (task 1144 R1/R2).** The budget is a per-source timeout,
not a scope limit, and the abort check only fires after the time is spent — a whole-corpus replay
selected when one session was needed can therefore burn the full 600 s and produce no evidence. So
`HistoryService.import` resolves the scope of the inputs it is about to import (`--file`, `--root`,
or the discovered roots; for `opencode`, the source database's file size), and writes one line to
**stderr** before the importer starts:

`history import: <source> scope ≈ <n> files, <MB> MB (mode <mode>, budget <ms|none>)`

`n` counts `**/*.jsonl` under the resolved inputs and the size is their summed byte size — labelled
`≈` because the importer applies its own discovery filters on top of the O(stat) walk. The line is a
diagnostic: in `--json` mode the same data is added to that source's coverage entry as
`scope: { files, bytes }` — the payload gains a field and **stdout stays pure JSON**. A missing root
reports a zero scope, never an error. `--dry-run` is not the scope preview: it parses the whole
corpus (measured ≈ 41 s) and answers a different question.

When a source does exceed its budget, both timeout texts — the per-source `source-timeout` warning
detail and the fan-out abort that reuses it — append the proportionate forms:
`; for one session use --source <source> --file <path>; narrow with --root <dir>; for a deliberate
full replay pass --source-timeout none`. The abort stays a failure with the same exit code, and the
warning keeps the `source-timeout` code; only the message grows.

**Capability replay (E93 task 1030):** capability-extraction and rollup upgrades (E93 1028/1029)
reprocess history through this command, never through manual SQL: dry-run the full replay first
(`--mode full --dry-run` previews the reconciliation stale set and mutates nothing), then write
it over the source complete population (full mode is source-scoped — a partial one-file full run
would retire rows for files outside the input set), then run `spur history analyze` so the rollup
definition bump rebuilds derived tables once. The full procedure, its invariants, and the
verification oracle live in `history-data-processing.md` §7; the pinned exercise is
`packages/app/tests/services/history-capability-replay.test.ts`.

**Single-file full-write guard (task 0506 R2):** `--file <path> --mode full` **without** `--dry-run`
is rejected at the CLI boundary (exit 1) before any database access — full mode treats the file as
the authoritative input for a reconciliation of the real repository DB, which is only safe for an
all-source/source-root full write. The error names both alternatives: add `--dry-run` to preview,
or use `--mode force-file` to import one file. `--file --mode full --dry-run`, `--file --mode
force-file`, and all-source/source-root full writes are unchanged.

**Tool-call timestamps (E21, importer 0.9.4).** Claude, Codex, AGY, pi, omp, and DeepSeek tool calls
inherit the issuing message's timestamp when it exists. Native pi bounds take precedence. A native
wall-time result without an end timestamp keeps `completed_at` NULL and preserves `started_at`.
Migration `0065_spur_cli_backfill_tool_call_started_at` fills existing calls with neither time bound
from the parent message timestamp. Calls without a parent timestamp or with an existing bound retain
their stored values.

**Exit-code contract (R3, amended 0504 R2) — replaced the old "exit 1 if any errors":** `0` every
source ok/empty, `2` at least one failed **and** at least one not (or any source `degraded`), `1`
every source failed. A source is `failed` only if it threw or hit its timeout. Before 0504, parse
and validation errors were counts only (deliberate loss of "parse errors ⇒ exit 1", which under
fan-out cannot distinguish one noisy source from six dead ones); 0504 restores the loud signal for
skipped records at the source level — `degraded` status + non-zero exit — while keeping per-source
isolation intact. The compensating signals remain the artifact's error counts and the `history.*`
events.

<a id="assistant-step-duration-provenance--duration_source-task-0702-r2-t3"></a>

##### Assistant-step duration provenance — `duration_source` (task 0702 R2, T3)

Four of six sources (`claude`, `pi`, `codex`, `agy`) write no per-step `duration_ms`, so
bottleneck ranking and per-model latency were unusable for the two busiest of them and roughly
73% of the measured span could not be attributed to llm/tool/idle. The provider-side fix lives
upstream in `@gobing-ai/ts-llm-jsonl-importer` and costs a lockstep family bump plus a publish;
the transcripts already carry a per-record `ts`, so the ETL derives the value instead.

**Frozen name.** `history_message.duration_source` (migration
`0026_spur_cli_history_message_duration_source`), a nullable `TEXT`:

| Value | Meaning |
| --- | --- |
| `NULL` | `duration_ms` is the provider's own measurement, or the step has none |
| `'derived'` | `duration_ms` is an ETL timestamp delta — includes queue and network time |

**Derivation.** `deriveMissingAssistantDurations()` (`packages/domain/src/analytics/derived-assistant-duration.ts`,
a set-based replacement for the upstream per-row `deriveAssistantDurations` loop) runs once per
non-dry-run `history import`, after `alignMessageProvenance()`. For each `assistant`
row with a valid `ts` and no `duration_ms`, it takes the delta to the preceding record in the same
`(source, session_id)` by `seq`, at exact millisecond resolution
(`unixepoch(ts, 'subsec')` — the `julianday` form loses ~1ms to double-precision rounding).

Three rules keep the number honest, each pinned by a test in
`packages/domain/tests/analytics/derived-assistant-duration.test.ts`:

- **A provider value always wins.** The `UPDATE` re-asserts `duration_ms IS NULL`, so the pass is
  additive and idempotent; re-running after a later import only fills rows it could not reach.
- **A session gap is never billed as work.** Deltas above `DERIVED_DURATION_CEILING_MS` (30 min)
  stay unmeasured — attributing an overnight gap to a step would corrupt the ranking this exists
  to make usable.
- **Absent is not zero (0680 R6).** A non-positive delta (shared timestamp, out-of-order records)
  leaves the row unmeasured rather than writing `0`.

**Reporting contract.** `stepSupport` carries `stepsWithDerivedDuration` alongside
`stepsWithDuration`, and the forensics **Section Support** table's Time column reads `yes`
(provider), `derived` (ETL only), `yes (mixed)`, or `no`. A derived value is not a weaker `yes` —
it measures something different, and a reader comparing latency across sources must be able to see
which is which. Nothing may present the two as the same measurement.

**Not a backfill of history.** Rows imported before the migration gain their derived value on the
next `history import`, not through a one-time migration pass; until then they render as unmeasured
(never as zero).

<a id="spur-history-daily---since-iso---until-iso---root-path---source-timeout-msnone---mode-name---json"></a>

#### `spur history daily [--since <iso>] [--until <iso>] [--root <path>] [--source-timeout <ms|none>] [--mode <name>] [--json]`

Run-once daily pipeline (task 0470 R6): **import-all → analyze → write artifact → prune** reports
older than 90 days (`REPORT_RETENTION_DAYS`), in a single process that exits when done — never stays
resident (a resident schedule belongs to 0471's launchd agent, not Spur's embedded scheduler). The
**import** step takes no date window and runs `--mode incremental` on every source, relying on
checkpoint resume (R7): a missed night self-heals on the next run with no gap and no double-count.
Only the **analyze** step scopes the report via `--since`/`--until`. `--root <path>` overrides the
per-source history roots (test seam; default is each source's platform dir). `--json` emits the
structured `DailyResult` (`{ fanOut, artifact, pruned, coverage }`). Exit code follows the fan-out import
outcome (0/1/2), so `history.daily.failed` and the exit agree. `coverage` (task 0550, R3/R4) is the honest
coverage report `{ refreshed, skipped, window }`: `refreshed` names the full-fidelity sources this refresh
imported (claude, codex, pi, omp, agy, grok, deepseek — dsh joined in task 1471, feature E11), `skipped` names the unsupported sources deferred by the
2026-08-06 operator ruling (gemini, opencode, antigravity-ide, openclaw, hermes), and `window` carries the
MIN/MAX message `ts` the analyze covered (`{ since, until }`) so a reader can tell current data from stale
without inspecting the database. A failed full-fidelity source drops out of `refreshed` (surfaced via
`fanOut`/exit code) rather than being silently counted as refreshed.

**Bounded `SQLITE_BUSY` tolerance (task 0803 R3).** The `importAll` fan-out classifies each
per-source failure against `/database is locked|SQLITE_BUSY/i`; **two consecutive** busy-classified
failures abort the remaining sources with `history import aborted: sustained SQLITE_BUSY contention
(<n> consecutive sources)`, because a shared WAL write lock that busy-times out repeatedly will not
recover mid-fan-out and every later source would only burn its own timeout. Any non-busy outcome —
success, empty, or a different failure — resets the counter, and a lone busy failure still degrades
to that source's `source-failed` warning under the usual per-source isolation.

**Passive WAL checkpoint (task 0803 R2).** The retention pass inside `daily` checkpoints the WAL
with `PRAGMA wal_checkpoint(PASSIVE)` after compaction — never `TRUNCATE`, which takes an exclusive
lock and would block every other writer for the checkpoint's duration. Full WAL truncation stays on
the manual `spur self maintain` path, where the operator explicitly accepts the exclusive-lock cost.

**Bounded retention batches (task 1258).** Each existing retention store (rule evaluations, terminal
queue jobs, the import ledger) deletes at most **1000** eligible rows per `runRetention` invocation,
through a bounded key-selection DELETE (`rowid IN (SELECT rowid … WHERE <age predicate> LIMIT 1000)` with no ordering (no index backs the age columns, and every eligible row is equally purgeable)) that
keeps the store's age predicate, cutoff inclusivity (`<`) and terminal-queue status predicate
unchanged. The key is `rowid`, not the declared primary key: SQLite allows a NULL TEXT primary key,
so an inserted row without one would make `id IN (…)` silently match nothing. No cursor, marker or
config key is added — committed deletions are the progress, and the next daily pass continues until
the backlog drains; an interrupted pass leaves only committed work. `RetentionResult` keeps its shape
and reports rows actually removed per store (`changes()`), a store error stays best-effort and never
skips the other stores, and backup pruning plus the compaction/checkpoint semantics above are
untouched. This is an execution bound, not a byte bound: total database size and eventual expiry are
not guaranteed by one pass.

**`--mode <name>` (task 0555 R4) is a pure pass-through:** when set, `daily` additionally writes a
`.md` sidecar next to the artifact rendered in that report mode (`reportPath` in `DailyResult`,
`report:` line in the human output). The mode is validated up front — an unknown name fails before
the import fan-out runs. Daily's composition (per-source isolation, checkpoint self-heal, 90-day
pruning) is untouched; without `--mode`, behavior is unchanged.

**Operation-triggered refresh (feature E3, tasks 0549–0550).** Completing a task (`spur task update <wbs> done`) or a non-dry workflow run (`status: done`) enqueues a `history.refresh` job on the embedded job queue when `history.refresh.on_completion` is `true` in `.spur/config.yaml`. The key is **opt-in and defaults off**. Completions inside `history.refresh.debounce_ms` (default **600000**) join one pending job and stretch its covered window — a burst produces one refresh, not N. The server queue handler does not call `HistoryService.daily` in-process: E31 (0717) executes `<invocation> --no-logo history daily` in an isolated child via `ProcessExecutor`, passing the validated payload through `SPUR_HISTORY_REFRESH_CONTEXT`; 0716's single-flight writer extends exclusion through `processing`. See [`history-refresh-process-isolation.md`](history-refresh-process-isolation.md).

**Periodic refresh (task 0750, replacing 0696).** There is no history-specific scheduling key. Recurring refresh is declared like any other periodic execution, as a `bootstrap.scheduler.jobs` entry running `history daily` (see *Scheduled jobs*, task 0734); `registerSchedulerEntries` no longer reads project config and registers only the prune and smoke built-ins plus the configured jobs. The retired `history.refresh.schedule_minutes` key is dropped from `HistoryRefreshConfigSchema`, and `HistoryRefreshTriggerConfig` no longer carries `scheduleMinutes`. `'schedule'` remains a valid `history.refresh` payload trigger value so rows persisted by the old path still validate, but nothing enqueues with it.

**Trade-off recorded at migration.** A configured job is a plain non-coalesced `scheduler.custom` enqueue, so a periodic refresh no longer shares the `enqueueHistoryRefresh` single-flight row with the completion trigger, and no longer inherits its `DATABASE_URL`/`resolveSpurBin` plumbing — the command's own `cwd` (project root) resolves the database. Coalescing and per-job env for configured jobs are open enhancements against the shared scheduler surface, not a reason to keep a second scheduling mechanism.

`DailyResult.coverage` is `{ refreshed, skipped, window: { since, until } }`. Analyze stamps `bySession[].sessionState` (`in-progress` | `complete`): a session whose last stored message is not an assistant turn is in progress, and derived aggregates clip to the last complete turn so a partial turn cannot fabricate totals. Re-analyzing a growing session replaces the previous `bySession` row (one record per session, not one per refresh). Events: `history.refresh.enqueued`, `history.refresh.completed`, `history.refresh.skipped` (disabled). No new CLI noun.

<a id="spur-history-analyze---since-iso---until-iso---source-sall---session-id---run-runid---task-wbs---top-n---out-path---json"></a>

#### `spur history analyze [--since <iso>] [--until <iso>] [--source <s|all>] [--session <id>] [--run <runId>] [--task <wbs>] [--top <n>] [--out <path>] [--json]`

Aggregate imported history into forensic analytics and write a **versioned JSON artifact** (task 0474).
Aggregation is done in **SQL** over `history_message` / `history_tool_call` (the Q1–Q10 forensic query
set — per-step time/token cost, tool-call counts, repeated-call loop detection, unknown-disposition
drift) — never by loading the corpus into memory.

`timeDecomposition.bySource` reports unmeasured assistant and tool counts across session rows,
excluded session counts and unattributed milliseconds from valid spans. The last two sum to
their corresponding global values. A residual belongs to the session source and does not
estimate individual call durations. Reads the contract tables populated by the six
converted sources (claude, codex, pi, omp, grok, agy) plus the generic ETL sources.

Six composable `AND` selectors, each resolving against an indexed column: `--since`/`--until`
(`history_message.ts`; **1326: both bounds are compared as parsed instants** —
`julianday(<column>) >= julianday(?)` — because stored values mix millisecond and seconds-only `Z`
forms while a daily selector carries a local UTC offset, and TEXT order then shifts the window by
that offset. The same instant semantics apply to `system_events.occurred_at` (pairings/escalations)
and to `runs.started_at` on the verified-outcome path; selector text and `selectorDigest` are
unchanged, and `daily` bucket labels stay UTC), `--source <s>` / `all` (`source`; `all` = no source predicate), `--session`,
`--run`, `--task` (task-only selection resolves through the mapping authorities — the
`task_run_links` → `history_run_session` run chain plus the direct `history_task_session`
attribution recovered at import (task 0722) — never through `run_id`/`task_wbs` message columns,
which are reserved for boundary promotion; task+run selection intersects through the run chain), and `--top <n>` (default 20; bounds `bySession`/`byTool` only — never
`totals`/`bySource`/`byModel`/`daily`).

**Sargable time windows.** The parsed predicate alone is not sargable, so the instant grain also
emits a TEXT range on the raw column — a UTC-normalized bound widened by one second on each side —
ahead of the exact comparison. It restores the covering-index range plan and never changes the
selected rows; a bound that is not a parseable instant falls back to the exact predicate alone, so
correctness never depends on the widening.

**Unmatched `--session`.** The flag is an exact `history_message.session_id` predicate
(`sessionMatchLookup` counts `session_id = ?`). When `--session` is set and that count is zero,
analyze still writes the artifact and adds a `warnings[]` entry `session-not-found` whose `detail`
is `no history_message rows match session '<id>'`. Up to three stored ids that contain the value
(`LIKE '%' || ? || '%'`, `LIMIT 3`; `%` and `_` are not escaped) are appended as
` Did you mean: <id>, …?`. The CLI exits 2 only when that warning is present. An exact match, and
every other zero-data selector (`--task`, `--run`, a date window, an empty database), stays exit 0.
A source imported with a source-file context — pi included — stores `session_id` as the transcript
basename without `.jsonl`, so a bare uuid misses and the suggestion is the file stem.

**Tool-call digest and pi duration (importer 0.5.19).** The root catalog pin for
`@gobing-ai/ts-llm-jsonl-importer` lives in `package.json` `workspaces.catalog`. `args_digest` is the sha256 of key-sorted stable
JSON after `DEFAULT_REDACTION_RULES` substring replacement on string leaves only: no length
collapse and no whole-value token-class collapse. Q4 loops (`GROUP BY` source, session, tool, and
`args_digest`, count ≥ 3) therefore group calls that still match after that redaction. A secret
that matches no rule stays inside the hashed input, and object keys are not a digest redaction
trigger. Pi tool-result timing uses the omp path: `duration_ms` is `details.wallTimeMs`, else
`message.durationMs`, else `details.toolMetadata.durationMs`, and `started_at` / `completed_at`
are written from `toolMetadata` when that native figure is present. Pi `toolResult` rows are stored
as role `user`, so the result-line match accepts that role. The timestamp-delta fallback and its
guards are unchanged. Rows imported by an older importer keep the previous digest and a null pi
`duration_ms` until the file is re-imported (`--mode force-file`, or a source-complete
`--mode full`); analyze does not recompute those columns.

Artifact: `.spur/reports/history/<YYYY-MM-DD>/analyze-<selectorDigest>.json` where `selectorDigest` is
the first 8 hex of sha256 over the canonicalized selector (stable for the daily loop). `--out <path>`
overrides; `latest.json` symlinks the newest artifact. `schemaVersion: 1`; additive fields do not bump
it. `coverage[].parseErrors`/`validationErrors` are **counts** plus at most 20 samples per source, with
full detail streamed to `analyze-<digest>.errors.jsonl` (R6). `recordsWithUsage` /
`durationUnmeasured` carry the never-fabricate invariant — a consumer renders `n/a`, never a
fabricated `0`. No artifact flags ⇒ human stdout summary (rendered from the artifact); `--json` ⇒ the
artifact shape.

**Watermark policy (task 0550, R1/R2):** a session still being written is analyzed only up to its **last
complete turn** — an assistant (non-meta) message with no open tool call closes a turn, and everything
after it is a possibly-incomplete trailing turn excluded from derived values. Each `bySession[]` row
carries an additive `sessionState: 'in-progress' | 'complete'` (absent ⇒ unknown for artifacts written
before 0550) so a consumer can filter to finished sessions; the state is output, never a new column.
Where "complete" is ambiguous for a source (no tool-call rows to inspect), the rule degrades to "last
message is assistant-like" — including `role='unknown'`/role-less rows, so imported role-less messages are
analyzed rather than zeroed. Pre-0550 behavior for complete sessions is unchanged — no data is excluded.

**Assistant response duration (task 0507 R2):** totals (`assistantDurationMs`,
`assistantDurationUnmeasured`) and per-session stats (`bySession[].assistantDurationMs` /
`assistantDurationUnmeasured`) aggregate the **measured** `history_message.duration_ms` from OMP
assistant responses — role-filtered to `role = 'assistant'`, additive, and distinct from tool-call
`durationMs`/`durationUnmeasured` (which remain computed only from `history_tool_call`). Missing or
non-finite durations count as unmeasured, never as zero. `HISTORY_ARTIFACT_SCHEMA_VERSION` stays 1 —
the fields are additive.

**Derived variables (task 0554):** `analyze` additionally computes `derived` on the artifact via a
**MetricRegistry** (`packages/domain/src/analytics/derived.ts`) — an ordered list of `MetricFn`s run
after the SQL aggregation, each receiving `{ sessionSpans, sessionTools, todoCalls, results }` and
returning an additive key. Defaults: `phases` (todo-tool `args_raw` replay — per-session first
`in_progress` → first `completed` per todo name, `endedAt` falls back to the session's last todo-call
ts; sources without todo tools, or whose todo calls yield no phase at all, report
`phaseSupport: 'unsupported'`), `timeDecomposition` (per-session
`llmMs` + `toolMs` + `idleMs`, with `unattributedMs` holding the remainder whenever any duration in
the session is unmeasured — the never-fabricate invariant extends to decomposition), and
`bottlenecks` (time buckets ranked desc by `ms`, `share = ms / spanMs`). `derived` is optional on the
artifact: old artifacts remain valid (`schemaVersion` stays 1), and sessions with no measured time
surface `derivedWarnings[]` (`derived-unattributed-time`) instead of zeros. Metric inputs come from
three new forensic queries (`sessionSpans`, `sessionToolDurations`, `todoToolCalls` — the latter
reading the 0012 `args_raw` column) alongside the existing SQL set; registry metrics never load the
corpus into memory.

**Time accounting residuals (task 1660, additive):** `TimeDecomposition` gains optional
`excludedMeasuredMs` and `validSpanExcessMs` (zero on new artifacts, absent on old ones). Measured
`llm+tool` duration on invalid/non-positive spans survives as `excludedMeasuredMs`; a valid span whose
measured durations exceed it contributes `validSpanExcessMs` and keeps the legacy nonnegative
remainder in `idleMs`/`unattributedMs`. Identity: `(llmMs??0)+(toolMs??0)+idleMs+unattributedMs =
spanMs+excludedMeasuredMs+validSpanExcessMs`. These are accounting residuals (overlap, clipped
boundary, or imperfect measurement are hypotheses — no exact physical-overlap attribution).
`Bottleneck` adds optional `accountedShare = ms / sum(component durations)` (0 on an empty
denominator) while legacy `share` (`ms / spanMs`, clamped) stays unchanged for old JSON consumers.
The renderer labels wall span separately from accounted work; a legacy artifact whose components
exceed its span labels the legacy share as nonexclusive.

**Absent-argument loop sentinel (task 1660):** both loop query branches (session-scoped and
selector/watermark) share one missing-identity predicate: null/empty `args_digest`, and the
`SHA256("null")` sentinel (`74234e98…`) when `args_raw` is NULL or the serialized `null` literal, are
absent arguments; real `{}` arguments keep their distinct digest. Importer 0.9.7 `dist/mappers.js`
(around lines 940 and 1847) produces the sentinel for `null`/`undefined` args — the upstream mapper
must normalize absent args before hashing in ts-libs (separately scoped release). The safe
idempotent historical repair path is the existing `repairEmptyArgDigests`-style `UPDATE
history_tool_call SET args_digest = NULL` for sentinel-digest rows with no real `args_raw` payload;
it is not required before Spur's read-side loop interpretation is correct, and no destructive
reimport is needed.

**Message accounting (task 1660, additive):** `HistoryArtifact.messageAccounting` (absent on old
artifacts) carries per-source `{ raw, watermarkExcluded, requestDedupExcluded, folded }` computed in
one grouped query over the same selector and materialized watermark snapshot as the rollups.
Precedence: outside the complete-turn watermark first, request-ID dedup second, retained last.
Identity `raw = watermarkExcluded + requestDedupExcluded + folded` holds per source and in the table
total (`folded` total equals `totals.messages`); `sourceSummary` and the raw import coverage stay
import-faithful and unchanged. The forensics renderer adds a Message accounting table with explicit
labels. For the 2026-12-20 window this accounts for agy's 13 watermark-excluded trailing partial-turn
rows and Claude's 114 request-deduped rows (raw 36,377 → folded 36,250).

**Per-step rank dedup identity (task 1662):** Q11/Q12/Q13 apply the same request-id
`MESSAGE_DEDUP` predicate as the message rollups, so streamed same-step duplicate rows are excluded
consistently while distinct equal-token/time events without a shared `request_id` stay separate.
Rank-order expressions and top bounds remain unchanged; the index plan semantics remain
(filtered/unfiltered). Low-reuse Q13 counts still report raw aggregate input, not measured wasted
cost, and retain absent/unknown-predecessor cases; pi session/transcript alias pairs without shared
record/call identity remain suspected (not dropped). Cache TTL/prefix/compaction attribution and
external agent polling remain report-only deferred investigations (1662 receipt).

**Billed input.** Analysis, mapped run and role totals count Codex cache reads once because
`last_token_usage.input_tokens` includes them. Other sources retain additive cache accounting.
Stored token fields, prior artifacts and dollar estimates are unchanged.

**Tool output coverage.** `byTool[].resultBytes` sums measured bytes only. It is null when no
call supplied a size. Zero is a measured empty result. `resultBytesMeasured` counts measured
calls. Renderers show partial coverage as measured/calls. Older artifacts omit the count and
retain their recorded byte values, whose coverage cannot be reconstructed.

**Unknown model composition (task 1661, additive):** `HistoryArtifact.unknownModelRecordsBySource`
(absent on old artifacts) folds the same watermarked/deduplicated `messageRollup` rows where
`model='unknown'` by source; its sum equals `byModel.unknown.records` (2026-12-20: 1857 total —
agy 1826 plus DeepSeek 20, Claude 8, pi 3). `unknownModelReasonsBySource` splits unresolved records into
`missingWithUsage` (input or output token count present, including zero) and
`missingWithoutUsage` (both absent). Each pair sums to its source count. The forensics table shows the split when supplied and marks any missing pair `n/a`. Neither category
proves an importer defect or identifies a model. `stepSupport.assistantSteps` is the raw watermarked assistant count while bySource
duration/usage denominators use the request-deduped, poll-excluded rollup; the renderer labels both
denominators explicitly.

**Source timing capability matrix (task 1661, verified against pinned importer 0.9.7):**

| Source | Assistant duration | Tool duration | Unavailable / start-only | Tested decoder path |
| --- | --- | --- | --- | --- |
| claude | gap-derived by Spur (`duration_source='derived'`, ceiling) | native `toolUseResult.durationMs` / `durationSeconds` correlated by `tool_use_id` → `call_id` | missing result block stays NULL (no timestamp fallback) | `mappers.js` `claudeSplit` + `claudeToolResultTiming`; `importer.js` claude result attach |
| pi | native `message.duration` (provider), Spur derived gap only when absent | native `details.wallTimeMs` / `message.durationMs` / `details.toolMetadata.durationMs` via toolResult `toolCallId` | unmatched/absent toolResult stays NULL; no timestamp fallback without assistant bound | `mappers.js` `piSplit` + `ompToolResultTiming`; `importer.js` pi/omp attach |
| codex | Spur derived gap (`agent_message` assistant rows) | none in 0.9.7 — call identity/status only (`function_call` + `function_call_output`) | tool duration NULL (start-only); upstream attach needed | `codexSplit`; `skillResultSignal` only pairs skills, no duration UPDATE |
| agy | Spur derived gap | none — `PLANNER_RESPONSE.tool_calls[]` carries args/step only | tool duration NULL; upstream mapper timing needed | `agySplit` + `importer.js` claude/omp attach (no agy branch) |
| deepseek (`dshSplit`) | Spur derived gap | none — `tool-call` blocks carry args/status only | tool duration NULL; upstream timing needed | `dshSplit` |

Spur-owned enrichment remains `deriveMissingAssistantDurations` (`derived-assistant-duration.ts`, ceiling
`DERIVED_DURATION_CEILING_MS`, idempotent NULL guard, `duration_source='derived'`); repeated pass is a
no-op for native/derived rows. Upstream-only gaps (codex/agy/deepseek tool timing, native absent-arg
normalization) are recorded with reproducers in `packages/domain/tests/analytics/source-timing-capability.test.ts`
and need separately scoped ts-libs releases + operator authorization; no local fork, no live backfill.

**Remaining gap audit (task 1661 R4, handed to 1663 for report interpretation):** usage absence
(agy/DeepSeek) stays an explicit source-capability gap owned by importer/ETL; tool result bytes follow
importer `result_bytes` where present and stay absent otherwise (claude native, codex/agy/deepseek
NULL); protocol events are surfaced by the opt-in `protocolUsage` plane (empty window = not available,
no zero claim); failure clusters are bounded/truncated by design; phase reconstruction is
`phaseSupport: 'unsupported'` where no todo signal exists; invocation/executor provenance is covered
by report headings/ladder snapshot with absent fields named `not available`. Legacy `verifiedOutcome`
absence under ADR-140 and <30-day `surfaceUsage` zero-use non-comparability are documented limits,
not defects.

<a id="spur-history-reset---yes---json"></a>

#### `spur self maintain --reset-history --yes [--json]` (hidden alias `spur history reset --yes [--json]` since A372 1594)

Destructively wipe every `history_*` table in one atomic batch: normalized rows
(`history_message` / `history_tool_call` / `history_run_session` / `history_task_session`), the ten
importer-created `history_etl_*` tables, all derived analytics (`history_daily_stats`, the ten
`history_board_*` rollups), and importer bookkeeping (`history_import_checkpoint` /
`history_import_ledger`). Requires `--yes`; without it the command refuses with exit 1. Task corpus
and run provenance (`task_run_links`) are untouched, so run-chain attribution re-resolves after a
full re-import. Unlisted `history_*` tables are reported (never silently deleted) in the
`unknown` result field. The canonical table list lives in
`HISTORY_RESET_TABLES` (domain `history-reset.ts`) with a drift-guard test asserting it covers
every migrated history table; a full `spur history import` + `analyze` rebuilds everything after a
reset.

<a id="spur-history-report-path---mode-name---task-wbs---top-n---json"></a>

#### `spur history report [path] [--mode <name>] [--task <wbs>] [--top <n>] [--json]`

Pure renderer of a previously-generated analyze artifact — never opens the database. Reads the
artifact JSON, asserts `schemaVersion === HISTORY_ARTIFACT_SCHEMA_VERSION`, then renders a stdout
spend rollup (reusing `formatSummary` via `artifactToSummary`) plus forensic sections the spend
summary cannot express: per-tool time/calls/result-bytes, detected loops, session leaderboard, and
per-source coverage. Writes a `.md` sidecar next to the artifact (same basename) so the morning read
needs no CLI invocation.

- `[path]` — explicit artifact JSON path. When omitted, resolves `.spur/reports/history/latest.json`
  (a symlink to the newest artifact, written by `analyze`). An explicit path wins (R6).
- `--json` — emit the parsed artifact shape instead of the human report.
- **Render-time narrowing (task 0564 R3):** `--task <wbs>` and `--top <n>` mirror `analyze`'s
  flags exactly and narrow the already-loaded artifact JSON client-side — the renderer never gains
  database access. `--task` renders only when the artifact's selector carried that task dimension
  (the artifact WAS analyzed with `--task <wbs>`; its buckets are that task's rows); an artifact
  with no task dimension, or one analyzed for a different task, exits 1 with a message naming the
  artifact id and the missing/mismatched dimension — never a silent unfiltered render. `--top`
  re-slices the `byTool`/`bySession` leaderboards to depth `n`. A narrowed render prints one banner
  line naming the applied filter and the artifact id.
- **Staleness banner (R7):** when the artifact is resolved via the `latest.json` pointer and is older
  than 36 hours, a `⚠ STALE ARTIFACT` banner prints before the report body — the daily loop may have
  stopped. Suppressed for explicit paths (the operator already knows the file's age).
- **Version gate (R4):** an artifact whose `schemaVersion` is not the one this renderer understands is
  refused with a clear message naming the path, the actual version, and the expected version; nothing
  else is emitted. Re-run `spur history analyze` to regenerate.
- **Never-fabricate (R5):** when a tool bucket has calls but every `duration_ms` was NULL
  (`durationUnmeasured === calls`), timing renders `n/a`, never `0` — the same convention
  `formatRatio` uses for unavailable cache-hit ratios.
- Rendering is pure (`packages/domain/src/analytics/render-report.ts`); the FS seam lives in
  `packages/app/src/services/history-service.ts` (`runHistoryReport`).

**Report mode registry (task 0555 R1):** rendering resolves through
`REPORT_MODES` (`packages/domain/src/analytics/report-modes.ts`) — a `Readonly<Record<string,
ReportRenderer>>` of pure `HistoryArtifact → string` functions. The registry **subsumes** the former
direct `renderReport`/`renderMarkdown` call path: `default` maps to `renderReport` (byte-identical
legacy output), `forensics` to `renderForensics`. `--mode <name>` (default: `default`) resolves via
`resolveReportMode`; an unknown name fails with `UnknownReportModeError` naming the registered set —
before any import or render work. Built-in TS renderers only: no template engine, no
variable-binding contract, no config surface (operator ruling 2026-08-09). `renderMarkdown` moved
into `report-modes.ts` and is mode-aware (fenced sidecar of the selected mode's body).

**Forensics renderer (0555 R2–R5):** `renderForensics`
(`packages/domain/src/analytics/render-forensics.ts`) renders the 8 sections task 0491 identified
as derivable from the artifact alone — Session Data Summary (incl. Tool Breakdown + Token
Profile), Time Decomposition, Per-Phase Breakdown, Per-Tool Execution Time, Bottleneck Ranking,
Raw Data. Tokens only, never currency (R3): no `$`/USD value appears, `MODEL_PRICING` gains no
consumer; cache efficiency renders as `cacheRead / inputTokens` ("share of billed input served
from cache", `n/a` when usage or billed input is absent). The token profile shows each model’s cache-hit percentage to two decimal places. Missing derived inputs render honest
`not available` lines — artifact without a `derived` block (rerun `spur history analyze`) for the
three derived-dependent sections, `phaseSupport: 'unsupported'` for phases (R5). The 8 partial /
model-authored sections from 0491 are deliberately absent, not stubbed (task 0556).

**Per-step sections (task 0581, feature E5):** the analyze artifact gains three additive fields
(no schema bump, `schemaVersion` stays 1): `topStepsByTokens`, `topStepsByDuration`
(`StepStat[]` — raw `history_message` columns, nulls preserved), `cacheWaste`
(`{ steps, inputTokens, topSteps }`, whose steps also carry the optional `previousModel` and
`previousGapMs` of the session's previous assistant reply), and `stepSupport` (`StepSupportEntry[]` — per-source
support verdicts derived from assistant rows, never hard-coded). Queries Q11–Q14 are
`LIMIT ?`-bounded and watermarked like the Q1–Q10 set; Q13a is a single-row aggregate bounded
by `LIMIT 1`. `renderForensics` renders `## Per-Step Analysis` (between Per-Tool Execution Time
and Bottleneck Ranking) — `### Section Support`, `### Top Steps by Total Tokens`, `### Top Steps
by Duration`, `### Cache Re-Send Waste`. Tokens only (R3): `StepStat.costUsd` is unread. Cache
waste counts assistant steps with fresh input > 100,000 tokens and < 10 % cache reuse
(`CACHE_WASTE_MIN_INPUT_TOKENS` / `CACHE_WASTE_MAX_REUSE_FRACTION` in
`packages/domain/src/analytics/forensic-query.ts`); NULL cache reads never compare true, so
only measured low-reuse steps count. The first low-reuse assistant step after a known model
change is excluded as expected cold-cache behavior; the immediately preceding assistant row in
the same source/session determines the transition, and later same-model offenders still count.
Pre-0581 artifacts state `not available` for all four sections (R5), never zeros.

**True population + coverage rendering (HA-S1, ADR-080):** `analyze` records an additive
optional `population` block on `HistoryArtifact` (`SelectionPopulation` — sessions, tools,
loops, warnings, `appliedTop`; no schema bump) from unbounded `COUNT(DISTINCT …)` queries over
the active selector — never from the bounded leaderboard array lengths. `renderForensics`
renders the Sessions metric and the Raw Data Counts line through `fmtTopOf`: `top N of M` when
the applied depth is below the true population, the plain count when the whole population is
shown, and `not available` on a pre-HA-S1 artifact (never reconstructed from a bounded length).
The coverage table adds `Last imported` / `Parse err` / `Validation err`, marks sample overflow
`(truncated)` at the `MAX_ERROR_SAMPLES` cap, and warnings render one `code — detail` line per
warning instead of a code-only list. `narrowArtifact` re-slice (`report --top`) lowers
`appliedTop` to `min(requested, existing)` and leaves the population counts untouched.

**Verified-outcome projection (ADR-100, task 0712):** `HistoryArtifact.verifiedOutcome?`
(`VerifiedOutcomeStat`, additive, no schema bump; absent on pre-0712 artifacts and whenever no
task locator is configured — absence means unknown, never zero). The app derivation
(`packages/app/src/services/verified-outcome.ts`) gathers per-task evidence — `task_run_links`
⨝ `runs` (window-bounded population, hard row cap), the task-file corpus (frontmatter
`status`/`done_forced`, `## History` transitions via the shared `parseHistoryLine`, the
`## Testing` `Verdict:` line via the shared `parseVerdictLine`), and
the durable `.spur/memory/evidence/<wbs>-verdict.json` (legacy scratch fallback only
when durable evidence is absent) — and the pure domain fold
(`packages/domain/src/analytics/verified-outcome.ts`) applies the frozen R1/R2 definitions:
verified = current frontmatter status done (latest history status only when absent) ∧ valid,
nonempty PASS artifact with a recomputed PASS aggregate ∧ proof digest present ∧ certifying run completed;
correction = verified task with a reopen transition or a failed/cancelled run that started after
the certifying run completed. Missing timestamps cannot establish that ordering. Rates null on
a zero denominator; time-to-verified folds first-wip→done spans; measured cost per verified
result uses exact run→session mappings only (estimated mappings and dollar figures unread, per
run-cost R3) and is `null` plus an explicit `costCoverage {covered,total}` pair — absence is
never coalesced to zero (R4). Exclusions land in `excludedReasons` by frozen reason. The
default report mode renders a `Verified outcome` section with `n/a` for unmeasured values
(R5); duplicate wbs rows dedupe (R8); `history analyze --json` carries the block unchanged.
`HistoryServiceContext.taskLocator` (wired in `apps/cli/src/commands/history/shared.ts` (`makeHistoryService`) from
`TaskLocator.forDirs`) gates derivation; derivation failure never fails the analyze batch.

**Current completion reading (ADR-140, task 1339):** the proof-digest chain and `verifiedOutcome`
are retired for new completions; historical analytics may still read legacy rows. A zero
denominator therefore renders `not available`, never a history-anatomy defect or a proposal to
reconnect new completions. The structure gate rejects the retired finding key
`coverage:spur-task-check:verified-outcome-absent`; current completion evidence is the tree-hash
gate receipt plus the review verdict.

**Pairings renderer (task 0574, feature J8 R2/R3):** `renderPairings`
(`packages/domain/src/analytics/render-pairings.ts`) — a pure `HistoryArtifact → string` mode
consuming ONLY the additive `pairings` / `ladderSnapshot` fields (0573); never opens the
database, never reads `.spur/config.yaml` at render time (the ladder arrives embedded in the
artifact), and never compares schema versions. Two sections: `## Pairings` — one ranked table
per role ordered success rate desc → total escalations asc → cost asc — and `## Ladder diff` —
per tier, the snapshotted config order vs the measured order, with `suggest: promote <executor>
above <executor> (dispatches=N, success=X% vs Y%, cost=$a vs $b)` lines for each adjacent
inversion. A rung totalling fewer than `MIN_PAIRING_DISPATCHES = 5` dispatches is marked
`insufficient-evidence (N<5)` and never suggested. Absence degradation mirrors the
`SessionStat.sessionState` precedent: a pre-0573 artifact renders `section unavailable (artifact
predates the pairings field; re-run spur history analyze)` in place of the missing section —
never a throw, never a fabricated row. Registered in `REPORT_MODES` as `pairings`; unknown mode
names keep failing with `UnknownReportModeError` naming the registered set.

**Report-first surface (task 0556, superseded 0661):** `/sp:dev-find-issue` was the report-first
entry over the forensics renderer + `sp:issue-finding`. **As of HA-S1 (0661) it is a thin forwarder
to `sp:history-anatomy`** with the reduced surface `[<focus>] [--mode <daily|ad-hoc>] [--date
<YYYY-MM-DD>] [--since <RFC3339>] [--until <RFC3339>] [--recompute] [--agent <auto|name>]
[--output <path>]`; the fourteen legacy flags (`--full`, `--save`, `--source`, `--sessions`,
`--feature`, `--template`, `--priority`, `--severity`, `--category`, `--top`, `--min-cost`,
`--strict-topic`, `--create-task`, `--json`) are dropped, `/sp:dev-history-load` is deleted (its
independent import owners — `load-history` in `package.json` and the History UI Import & Analyze
path — are preserved), and the command never triggers an import. The legacy skill `sp:issue-finding`
remains packaged and directly invocable under the bounded coexistence and retirement gate in
`plugins/sp/README.md`; no logic is shared with the new skill.

**History-anatomy surfaces (HA-S1 0658/0660):** skill `plugins/sp/skills/history-anatomy/` owns
interpretation (mode contract, finding taxonomy, twelve-section report contract, `enrich`/`validate`
rubrics); workflow `config/workflows/history-anatomy.yaml` owns the cache branch, deterministic stage
ordering, a shared two-pass correction budget, and atomic publication — the cache-probe/structure/publish
determinism is `spur history anatomy-<op>` (ADR-079 digest-truth; the `history-anatomy-cache`
plugin script and its `.mjs` twin were absorbed by script-absorption PR-6). The semantic digest
itself has no CLI verb since task 1602: package callers use the retained `runCacheCli(['digest', …])`
seam. Publication is reachable only from a passing validation
state; a hit reuses model enrichment only and refreshes `validated_at` + the imported-snapshot banner
without claiming a later import.

**Active-session review (ADR-089):** `/sp:dev-review-session [<focus>]` invokes
`sp:session-review` directly in the active host session. Focus changes ordering, not evidence
collection. The current conversation is the primary evidence plane; read-only repository checks
may confirm material claims. The compact report contains Outcome, a non-overlapping Time breakdown,
Resolved issues, Open issues and risks, Process and environment improvements, and Next actions.
Timing comes only from visible session evidence, renders as `M:SS` or `H:MM:SS`, separates operator
waits from execution bottlenecks, and uses `n/a` rather than estimates. It launches no workflow or
agent, imports no history, performs no baseline/cache/publication step, and mutates nothing.
Historical, cross-agent, recurrence, trend, and quantitative questions stay on
`/sp:dev-find-issue`.

**Artifact-digest ownership boundary (task 0669).** The semantic artifact digest and its ranked-
versus-set canonicalization rules live in **`packages/domain/src/analytics/artifact-digest.ts`**,
beside the `HistoryArtifact` type they canonicalize. The classification
(`ARTIFACT_ARRAY_CLASSIFICATION`) is type-derived: a recursive array-key type over the artifact plus
an exhaustive `Record<ArtifactArrayKey, 'ranked' | 'set'>` makes an unclassified new array field a
`tsc` error naming the field — order-as-evidence must be declared, closing the drift class that hid
`topSteps`/`bottlenecks` for months. The application core in `packages/app/src/services/history-anatomy.ts`
imports the domain digest directly, and `spur history anatomy-*` reaches it in-process (the
generated `history-anatomy.generated.mjs` plugin bundle of task 1005 was retired by script-absorption
PR-6). No hand-maintained enumeration of
artifact array keys may
exist in `plugins/sp/scripts/`; the twin's bare-`node` fixture test (R2) backstops the twin-staleness
hole (script-contract-check regenerates each standard twin and compares it byte-for-byte — mtimes
are never consulted, task 0970); and
`REPORT_SECTIONS`/`FINDING_FIELDS` live in the application core with `skill-structure.test.ts` requiring
`report-contract.md` to name every entry of both — full single-owner treatment of the report
vocabulary was deferred as it has never drifted.

**Helper verb surface and stage order (0659/0660, corrected 2026-08-25; digest-only seam since 1602).** The
helper seam's CLI is `paths | probe | stamp | refresh | digest | check | publish` — every stage in the
workflow is one invocation of one of these (ADR-069 R1 glue length), and the CLI registers every op
except `digest`. Stage order is
`resolve-scope → resolve-paths → analyze → cache-probe → {hit: refresh-provenance | miss: render →
enrich → structure-gate → validate → stamp} → publish`. **`analyze` precedes `cache-probe`
deliberately:** ADR-079 makes validity a *derived* fact, so the semantic digest must come from the
fresh artifact, never from the cached report being judged. Publication is reachable only via `stamp`
(guarded on `Verdict: PASS`) or `refresh-provenance` (whose model half was itself published through
a passing validation).

**Frontmatter provenance block (0660 R7; final receipts 1326 R5/R6).** `stamp` writes, and `parseProvenance` reads back, the
full block: `identity` (contract version, mode, date, IANA timezone, normalized inclusive bounds,
sources), `windowState` (`provisional` until the local calendar day closes, then `closed`),
`generatedAt`/`validatedAt`, `artifactDigest` + `baselineArtifactDigest`, `contractDigest` /
`skillDigest` / `workflowDigest`, per-source `coverage` with `lastImportedAt`, `runId`,
`currentArtifactPath`/`baselineArtifactPath`, `spurVersion`, `schemaVersion`, `executor`, `model`,
`executorProfile`, `dispatches[]`, and `cacheDisposition`. Audit fields round-trip through
`parseProvenance` so a cache-hit republish never strips them. A logic path that cannot be resolved
digests to `not available` (which compares equal to itself, so an unresolvable path degrades to "no
invalidation signal", never a false match).

The banner renders the **earliest** per-source `lastImportedAt`, so the report never claims a source
was imported later than its own recorded timestamp.

**Final-receipt provenance (task 1326).** `generatedAt` is probe time — it means "artifact built",
which is true. `validatedAt` is NOT: it comes from the validation artifact whose last line is
exactly `Verdict: PASS`, read after verdict normalization/rescue, so a run that spent 48 minutes in
enrich/correct cannot claim it was validated at probe time. `stamp` therefore takes two additive
inputs, `--validation <v.txt>` and `--trace <trace.json>`, and the workflow writes the trace
with `spur workflow trace "$__runId" --json` immediately before stamping. `dispatches[]` carries
one row per successful `agent.run` action — `node`, `actionId`, canonical `agent`, executor profile,
`model`, and `timeoutMs` (a positive number or `unbounded`) — read from the run's own action
receipts. Top-level `executor`/`model` name the FINAL validation invocation and `executorProfile`
keeps its profile; an absent value renders a stated reason (`not available: invocation model
absent`), never a bare `not available`. A dispatch that escalated before answering carries an
optional `failover` scalar (`a→b, b→c`, task 1420). Probe-time identity is a pending token
(`pending: executor resolved at stamp` / `pending: model resolved at stamp`) that the stamp
substitutes in the model-authored body from the stamped values, and a cache-hit republish rewrites
a placeholder identity to `not-applicable: cache hit, no agent stage ran`. The `auto` selector is never provenance: `cache-probe` no
longer passes `--executor "$agent"`. A miss that did model work but cannot produce a passing
validation receipt fails closed at stamp. Omitting both flags preserves the pre-1326 stamp surface
for unit use.

<a id="history-nightly-loop--scheduling-surface-and-observability-task-0471"></a>

#### History nightly loop — scheduling surface and observability (task 0471)

The daily pipeline runs on an **external macOS launchd agent**, not Spur's embedded scheduler. The
embedded scheduler needs a daemon the run-once CLI is not, and drives nothing under the CLI
(`bootstrap.scheduler.enabled = false`). An external supervisor is the only correct fit.

> **Amendment (2026-09-02, task 0734):** the *cron* half of this rationale is obsolete —
> `NodeSchedulerAdapter` now accepts real five-field cron, so `0 2 * * *` is expressible and no
> longer degrades to a 60-second interval. The decision stands on the remaining premise: the daily
> pipeline must run whether or not `spur self serve` is up. An operator who *does* run the server can now
> express the same schedule as a `bootstrap.scheduler.jobs` entry instead (§5.2).

**Template:** `config/launchd/ai.gobing.spur.history.daily.plist` — `StartCalendarInterval` (daily
wall-clock), `WorkingDirectory` = project root, `StandardOutPath`/`StandardErrorPath` →
`.spur/logs/history-daily.out`/`.err`. Ship-as-template (not an installer verb): one plist + two
documented commands beat a Spur verb that must track macOS launchctl changes.

```bash
# Install (from the project root, after substituting SPUR_BIN and PROJECT_DIR in the template)
cp config/launchd/ai.gobing.spur.history.daily.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.gobing.spur.history.daily.plist

# Uninstall
launchctl bootout gui/$(id -u)/ai.gobing.spur.history.daily
```

**Rejected alternatives** (ADR recorded under task 0464 § R6): Spur's embedded scheduler (cannot
express daily cron, silent 60-s fallback); a `spur history install-schedule` verb (tracks launchctl
changes forever); a fifth detection layer or health-check verb (four already earn their place).

**System events (R1, R2).** Choosing an external scheduler makes the event ledger the only in-harness
evidence the loop ran. Three `history.*` events declared in `packages/app/src/services/event-names.ts`
emit from `apps/cli/src/commands/history/daily.ts` via the existing
`attachSystemEventLedger(bus, context)` bridge:

| Event                       | Renderer          | When                                                        |
| --------------------------- | ----------------- | ----------------------------------------------------------- |
| `history.import.completed`  | `history-import`  | fan-out import finished (regardless of per-source failures) |
| `history.analyze.completed` | `history-analyze` | analyze + artifact write finished                           |
| `history.daily.failed`      | `history-daily`   | the daily command exited non-zero or threw                  |

All three are `metadata-only`, `default` tier — history payloads may carry `cwd`, file paths, and error
text quoting source content; `raw-safe` would persist that. The canonical envelope builder retains
only catalog-declared history metadata, excludes content-bearing fields, and redacts configured
secrets before bounds. `await ledger.flush()` runs in a `finally` on **both** the success and failure
paths — without it, a run-once process exits before the async inserts land, reproducing the exact
"0 rows" symptom this task exists to end.

**Four-layer missed-run detection (R5, R6).** No single layer is the sole signal:

| Layer                   | Signal                                           | Detects                                        |
| ----------------------- | ------------------------------------------------ | ---------------------------------------------- |
| 1 — artifact freshness  | `latest.json` older than 36 h ⇒ staleness banner | the whole loop stopped                         |
| 2 — ledger events       | `history.*` rows present / absent                | started-and-failed vs never-started (R6)       |
| 3 — per-source coverage | `coverage[].status` per source                   | one source stopped while others kept working   |
| 4 — launchd error log   | `.spur/logs/history-daily.err`                   | failures before Spur's own logging initializes |

R6 is what layer 2 buys and layer 1 cannot: "no artifact" is ambiguous (launchd never fired vs the run
started and failed). A `history.daily.failed` row ⇒ it ran and failed; **no** `history.*` row in the
window ⇒ it never started. Both are checkable without reading the artifact, which by definition does
not exist in either case.

**Report reachability (R7).** The daily-summary surface (`spur history summary`; formerly `plugins/sp/scripts/daily-summary/`) resolves
the `.spur/reports/history/latest.json` pointer and emits a `## History Report` section carrying the
newest artifact path — so a completed nightly run reaches the operator through the summary they already
open, with no new notification channel.

**Cross-project view (1402).** `spur history summary --all-projects` adds a `## Projects` section in
the same file: every registered project rendered with exactly one state.

| State | Meaning |
| --- | --- |
| `ok` | running and answered: health plus today's event counts by name prefix and the five latest events |
| `stopped` | not running in the registry, so **never requested** — a gateway read would start it (`ensureUpstream`) and "stopped" could never be observed |
| `unreachable` | running, but its health or event read failed or timed out — with the cause |
| `gateway-down` | every running project, when the gateway itself is not answering (one probe decides it) |
| `remote-not-proxied` | a non-local registry entry; never requested (ADR-151) |

Reads use `GET <gateway>/<prefix>/api/health`, then
`GET <gateway>/<prefix>/api/events/history?since=<day start>&limit=5&counts=prefix` for ledger totals
and the latest event payloads. If an older server omits `prefixCounts`, the caller counts its history
pages. Health and the event reads each have a 3 s budget. The
event read is "since today", so `--all-projects` with a past `--date` is a usage error (exit 2) rather
than a summary that reports today's events under an older heading. Aggregation lives in the caller
(`packages/app/src/services/projects-summary.ts`); the gateway stays a path and gains no endpoint.
Known race: a project that stops between the registry read and the fetch can be woken by the gateway.

<a id="history-completion-triggered-refresh--coalesced-enqueue-on-work-completion-task-0549"></a>

#### History completion-triggered refresh — coalesced enqueue on work completion (task 0549)

`spur history daily` is bound to a clock; this trigger binds a refresh to **work completing** so the
history DB reflects the burst of session activity a task pipeline just produced, without waiting for
the 02:00 nightly loop.

**Trigger points (exhaustive).** Exactly two, both terminal — never "every CLI invocation":

1. `spur task update <wbs> done` (task completion) — `apps/cli/src/commands/task/update.ts`.
2. `spur workflow run` / `continue` reaching a terminal status (pipeline-run completion) —
   `apps/cli/src/commands/workflow/` (`run.ts`, `continue.ts`), at the sync completion path, the main sync run path, and the
   `continue` path. The `--async` launcher itself does **not** trigger — its worker does when the run
   completes.

**Config (`config/config.global.yaml`, `packages/config/src/index.ts`)** — explicit/opt-in, disable-able
with no code edits:

```yaml
history:
  refresh:
    on_completion: false   # default; set true to enable
    debounce_ms: 600000    # coalescing window, floor 1000 ms
```

Periodic (clock-driven) refresh is **not** configured here — it is a `bootstrap.scheduler.jobs`
entry like every other recurring command (task 0750):

```yaml
bootstrap:
  scheduler:
    enabled: true
    jobs:
      - name: history-refresh
        intervalMinutes: 10
        command: bun apps/cli/src/index.ts --no-logo history daily
```

The debounce default (600 000 ms = 10 min) follows task 0548's measured figures
(`docs/tasks4/0548-import-cost-measurement.md`: steady-state all-fanout import ≈ 20.6 s, recommended
coalescing window 10 min, floor 5 min) — the window must dwarf the import cost so a burst pays one
import, not N.

**Coalescing semantics (R2).** `enqueueCoalesced` (`packages/domain/src/db.ts`) joins the newest
**pending** job of the type instead of inserting a second: merged payload keeps the earliest
`windowStart` and extends `windowEnd` to the latest completion, and `nextRetryAt` slides to
`now + debounce_ms`. A burst of N completions inside the window therefore yields **exactly one**
refresh whose covered window spans all N. Once a job is claimed (`processing`), the next completion
starts a fresh job — a refresh already in flight is never starved by further joining.

E31/ADR-101 supersedes the final sentence: a processing refresh returns
`already-running`, and the database admits no simultaneous pending follow-up. Schedule and Board
manual producers also use the same writer. Exact merge and outcome shapes live in
[`history-refresh-process-isolation.md`](history-refresh-process-isolation.md).

**Never inline (R1).** The trigger (`apps/cli/src/history-refresh.ts`, `packages/app/src/services/history-refresh-service.ts`)
is two queue-table statements — one lookup, one insert/update — and returns; the firing operation's
elapsed time is unaffected. The refresh runs as queue job kind `history.refresh` in an isolated child process (`apps/server/src/serve.ts`
registers a handler that runs `<invocation> --no-logo history daily` via `ProcessExecutor`), so
the same import-all fan-out with **per-source isolation** (R5: one source failing never aborts the others),
analyze, and artifact write the nightly loop uses executes outside the server event loop.
Both launchers provide a PATH-independent invocation: `spur self serve` reuses its live CLI entry, while the
standalone server resolves the source-local CLI or its sibling compiled `dist/cli/spur`. All coalesced
refresh producers share `max_retries = 3`; this intentionally replaces the old scheduler-only value of 1.
The server queue visibility timeout is two hours because `history daily` can spend ten minutes on each
of six sequential sources before analysis; the generic 30-second default would duplicate a live child.
A native execution deadline additionally bounds each child (task 0813, ADR-112): the daemon resolves
the policy once at boot — `bootstrap.options.historyRefreshTimeoutMs` for `history.refresh`,
`SPUR_SCHEDULER_TIMEOUT_<NAME>_MS` per job / `bootstrap.options.schedulerCustomTimeoutMs` globally
(default 600,000 ms) for `scheduler.custom`, explicit `'none'` for unlimited — and forwards
`timeout`/`killGraceMs` to the
`ProcessExecutor`, which owns containment and reports a truthful timed-out outcome. A wedged child
can no longer hold the queue row, and the WAL write lock its imports take, for the full visibility
window; explicit-unlimited jobs impose no deadline and are exempt from age sweeping.

**Containment hardening (task 0806).** Four bounded knobs close the residual gaps:

- **Group kill (R1; task 0813).** Containment is native: Spur forwards the resolved deadline and
  `killGraceMs` (`bootstrap.options.schedulerKillGraceMs`, default 5,000 ms) to the `ProcessExecutor`, which
  runs each child in an isolated process group and escalates SIGTERM→SIGKILL so descendants that
  ignore SIGTERM cannot outlive the deadline — no caller-side watchdog races the executor. The
  per-source import deadline is enforced by the same native policy: the loser is abandoned
  mid-flight (checkpoint resume, R7) and the whole `history daily` run aborts when a source exceeds
  its budget — a timed-out writer may still hold the write lock, so later sources are not started
  and the queue run fails (distinct `source-timeout` warning code).
- **Per-job budgets (R3).** Configured scheduler jobs resolve an effective deadline via
  `SPUR_SCHEDULER_TIMEOUT_<NAME>_MS` (upper-snake of the configured name), falling back to the
  global `bootstrap.options.schedulerCustomTimeoutMs`; the `history.refresh`
  deadline is decoupled via `bootstrap.options.historyRefreshTimeoutMs` so raising the chain budget cannot
  lengthen the completion-triggered refresh.
- **Single history producer (R6).** The completion-triggered `history.refresh` job holds an
  in-process exclusive key (`history-daily`); a configured `scheduler.custom` job whose command
  runs `history daily`/`history import` is stamped with the same key at enqueue (word-boundary
  match), so an overlapping start fails its own attempt cleanly instead of racing the scheduled
  importer into `SQLITE_BUSY`. Same-process advisory scope: the daemon is the only handler host;
  manual CLI runs are bounded by per-source busy-abort + the native per-source deadline.
- **Maintenance ordering (R7).** Preserved chain semantics: success-path order is import → report →
  maintenance (prune/smoke last); a failed or timed-out import marks maintenance skipped in the run
  outcome (recorded, not silently dropped) rather than pruning under contention; manual deep
  maintenance semantics are unchanged. Bounded policy, not a new mechanism: the queue serializes
  attempts and the exclusive key prevents producer overlap.

**Job lifecycle observability (R4/R5).** The daemon emits `queue.job.started` (metadata-only:
`jobId`, `type`, optional `name`, `entityId`) when one of the two child-spawning handlers begins
(`history-refresh`, `scheduler-custom` — the only kinds serving.ts wires a started anchor for), so
ledger queries can correlate queued→started→terminal even though the domain queue projection
clears `processing_at` on completion; other job kinds keep a null started anchor. `GET /api/jobs` enriches terminal rows whose `durationMs` is null from persisted
terminal events (`queue.job.completed`/`queue.job.failed` carry the handler `durationMs`); the
started anchor supplies `startedAt`. Unknown values stay null — a legacy row is never assigned its
enqueue time as its start. Enrichment is one bounded event query per page and degrades silently to
the raw projection.

**Failure policy.** A degraded fan-out (per-source failures) emits `history.daily.failed` and does
**not** rethrow — the refresh is idempotent (checkpoint resume) and the next completion re-triggers
it. An exception from `daily` itself emits and rethrows so the queue records the job failed.

**Observability (R3).** Enqueue is observable through the ledger: the trigger emits
`history.refresh.enqueued` (renderer `history-refresh`, `default` tier) carrying
`trigger`/`jobId`/`windowStart`/`windowEnd`; the job body emits the existing
`history.import.completed` / `history.analyze.completed` / `history.daily.failed` catalog events in the
child, stamped with the coalesced `trigger`/window and resolved `importMode` from
`SPUR_HISTORY_REFRESH_CONTEXT` (+ `coverage` on import). The child inherits the server's resolved
`DATABASE_URL`, so `spur self serve --cwd` refreshes the same database; the parent emits no `history.*` events.
Enqueue failures degrade to a stderr warning and never change
the firing operation's exit code.
